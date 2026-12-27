# Channel Members Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** End channel access when someone leaves a team, and let coaches add and remove channel members and edit channels, on web and mobile.

**Architecture:** One migration makes the database the authority: a sync function run by a `team_members` trigger, service-role functions for coach edits, and read policies that need an active seat. A new web service wraps those functions for server actions and `/api/m/v1` routes. Mobile gets online-only screens, and its sync reads a newly gained channel in full.

**Tech Stack:** Postgres/pgTAP, Next.js 14, zod (`@baseball/shared`), Expo Router, react-query, WatermelonDB, Jest.

**Spec:** `docs/superpowers/specs/2026-12-27-channel-members-design.md`

## Global Constraints

- Managers: active `head_coach`, `assistant_coach`, `athletic_director` of the team who are in the channel, and platform admins. Checked on the server for every write.
- `head_coach` and `athletic_director` are in every announcement and topic channel and can't be removed.
- Direct channels: no member management, rows never deleted by the sync, unreadable without an active seat.
- Posting: `can_post = (channel_type = 'topic' or role is a coach role)`. No per-person switch.
- `/api/m/v1` responses only gain optional fields; requests only gain optional inputs.
- The live web must keep working once the migration is applied: **no trigger on `channels`** (the live `createTeamChannel` plain-inserts members, and a duplicate would make it delete the channel).
- No WatermelonDB schema change. No raw hex colors, no `dark:` variants. All mobile modals through `AppModal`.
- Database tests run in CI (no local Docker). Never apply the migration to production without asking the user first.
- New `team_members.role` values are compared as text.

## Review Focus

1. A coach edits only the description while another has just switched the channel to Chosen people: membership must not flip back and expose history. (Task 2: only changed fields are sent and written.)
2. Someone leaves the team while a coach is adding them to a channel: they must not end up in it. (Task 1: the add locks the seat row.)
3. A person removed from every channel opens the app: `ensureChannelMembership` must not put them back. (Task 1 and 2.)
4. The phone goes offline while reading a newly gained channel's history: the next sync must retry it, not keep an empty channel. (Task 5.)
5. A failed database read while opening a channel must not look like "removed from the channel", which closes the thread on the phone. (Task 2.)

---

### Task 1: Database

**Files:**
- Create: `supabase/migrations/20270101000000_channel_member_management.sql`
- Create: `supabase/tests/database/channel-member-management.test.sql`
- Modify: `packages/database/src/types/supabase.ts`

**Interfaces — produces** (all `security definer`, `search_path = ''`, executable by `service_role` only unless noted):
- `channels.membership text not null default 'everyone' check (membership in ('everyone','chosen'))`
- `channel_removed_members(channel_id, user_id, removed_by, removed_at)`, PK `(channel_id, user_id)`, cascades from channel and user, `removed_by` on delete set null; RLS on, no policies, no grants to `anon`/`authenticated`
- `public.sync_team_channel_membership(p_team_id uuid, p_user_id uuid) returns void`
- `public.create_team_channel(p_team_id uuid, p_channel_type text, p_name text, p_description text, p_membership text, p_member_ids uuid[], p_actor uuid) returns uuid`
- `public.add_channel_members(p_channel_id uuid, p_user_ids uuid[]) returns integer` (rows added)
- `public.remove_channel_member(p_channel_id uuid, p_user_id uuid, p_actor uuid) returns void`
- `public.update_channel_settings(p_channel_id uuid, p_changes jsonb) returns void` (keys `name`, `description`, `membership`; absent = unchanged)
- `public.readable_channel_ids() returns setof uuid` (executable by `authenticated`)
- P0001 HINTs: `channel_not_found`, `channel_is_direct`, `member_not_on_team`, `member_always_included`

- [ ] **Step 1: Write the pgTAP test**, fixtures in the style of `message-alerts.test.sql`: head coach, assistant, athletic director, player, parent, ex-member, platform admin without a seat, a second team's player. One assertion each:
  - deactivating, and separately deleting, a `team_members` row removes the announcement and topic rows, keeps the direct row, and as that user `select count(*)` from `channels`, `channel_members` and `messages` is 0 for all of them, the direct channel included
  - reactivating restores `everyone` channels and the direct channel's messages, not `chosen` ones
  - a person taken out of an `everyone` channel stays out after a role change (player to parent), a rejoin, and a direct `sync_team_channel_membership` call
  - promoting that person to `head_coach` puts them in every channel and clears their removals
  - assistant to parent sets `can_post = false` on announcements and leaves it true on topics
  - `chosen` to `everyone` adds every active seat and empties the channel's removals; `everyone` to `chosen` changes no members
  - `update_channel_settings(id, '{"description":"x"}')` leaves `membership` and `name` as they were
  - each HINT: another team's player (`member_not_on_team`), an inactive member (`member_not_on_team`), a direct channel (`channel_is_direct`), removing a head coach, athletic director and platform admin (`member_always_included`), an unknown channel (`channel_not_found`)
  - `create_team_channel` with `chosen` holds exactly the picks plus head coaches, athletic directors and the actor; a pick off the team refuses the call and leaves no channel
  - as an assistant coach, INSERT, UPDATE and DELETE on `channels` fail with 42501
  - a platform admin with a channel row and no seat reads the channel
  - `authenticated` can't execute the five write functions

- [ ] **Step 2: Write the migration.**
  - Sync rules: no active seat and not a platform admin: delete non-direct rows. No active seat and a platform admin: return. Otherwise insert into non-direct channels that are `everyone` and not in the person's removals, or into all of them for a leader (deleting the leader's removals); then correct `can_post` where it differs, bumping `channels.updated_at` for those channels so phones pull it.
  - Trigger `team_members_sync_channels`: after insert, delete, or update of `team_id, user_id, role, is_active`; on a changed `team_id` or `user_id`, sync the old pair too.
  - Lock order, to keep joins and settings changes consistent: the sync takes the team's non-direct `channels` rows `for share` ordered by id; the write functions take their channel `for update`, then read seats `for share`.
  - `add_channel_members` deletes matching removals, inserts `on conflict do nothing`, and sets `channels.updated_at = now()`. `remove_channel_member` records a removal only when the channel is `everyone`.
  - Read policies on `channels`, `channel_members` and `messages` become `… in (select public.readable_channel_ids())`: the caller's rows where they are a platform admin or hold an active seat on the channel's team. Keep the policy names. Drop `coaches_manage_channels`; `revoke insert, update, delete on public.channels from anon, authenticated`.
  - Last: delete non-direct rows with no active seat (platform admins aside), then run the sync for every active seat.
  - Set `lock_timeout = '5s'` around the DDL on `messages`, `channels` and `team_members`, as `20261231230000` does.

- [ ] **Step 3: Update the generated types** by hand: the column, the table and the functions.
- [ ] **Step 4: Check** `pnpm --filter @baseball/database type-check` passes. The pgTAP run happens in CI once the branch is pushed; expected: `database` job green.
- [ ] **Step 5: Commit** `feat(db): keep channel membership in step with the team`

### Task 2: Shared contracts and web services

**Files:**
- Modify: `packages/shared/src/validation/team-messaging.ts` (or the file exporting `createTeamChannelInputSchema`)
- Create: `apps/web/src/lib/services/messaging/channel-members.ts`
- Create: `apps/web/src/lib/services/messaging/__tests__/channel-members.test.ts`
- Modify: `apps/web/src/lib/services/messaging/team-messaging.ts` and its test
- Modify: `apps/web/src/lib/team-channels.ts`, `apps/web/src/app/(app)/messages/{seed.ts,get-channels.ts}`, `supabase/functions/invite-member/index.ts`

**Interfaces — produces:**
- `channelMembershipSchema = z.enum(['everyone','chosen'])`
- `createTeamChannelInputSchema` gains `membership` (default `'everyone'`) and `memberIds` (uuid array, max 200, default `[]`)
- `updateChannelInputSchema { channelId, name?, description?, membership? }`, at least one change; name 1–80, description ≤ 300 or null
- `addChannelMembersInputSchema { channelId, userIds }` (1–200 uuids), `removeChannelMemberInputSchema { channelId, userId }`
- `channelPersonSchema { userId, firstName, lastName, role: string | null }`
- `channelMembersResponseSchema { channelId, teamId, channelType: 'announcement'|'topic', name, description, membership, members: (channelPerson & { isPlatformAdmin, canRemove })[], candidates: channelPerson[] }`
- `channelCandidatesResponseSchema { teamId, people: channelPerson[] }`
- `channelDetailResponseSchema.canManageMembers: z.boolean().optional()`
- `authorizeChannelManager(db, actorUserId, channelId): Promise<ServiceResult<{ teamId: string; channelType: string }>>`
- `loadChannelMembers`, `addChannelMembers`, `removeChannelMember`, `updateChannel`, `listChannelCandidates`, each `(db, actorUserId, rawInput) => Promise<ServiceResult<…>>`; the writes return `{ channelId }`
- `addToTeamChannels(db, teamId, userId)` calls the sync function; `addPlatformAdminToTeamChannels(db, teamId, userId)` keeps the old upsert for the two platform admin calls in `get-channels.ts`

- [ ] **Step 1: Write failing service tests** with `fakeDb`:
  - each write and `loadChannelMembers`: allowed for head coach, assistant, athletic director in the channel and for a platform admin; `forbidden` for player, parent, scorekeeper in it; `not_found` for a coach not in the channel and for someone off the team
  - a direct channel answers `conflict` "Direct messages don't have a member list."
  - HINTs map to: `member_not_on_team` → `conflict` "Only active members of the team can be added."; `member_always_included` → `conflict` "Head coaches and athletic directors are always included."; `channel_not_found` → `not_found`; 40P01 → `concurrentWriteRefusal`
  - `updateChannel({ channelId, description: 'x' })` calls the RPC with `p_changes` exactly `{ description: 'x' }`
  - `canRemove` is false for head coach, athletic director and platform admin; candidates leave out current members and people with no profile, sorted by last then first name
  - `loadChannel`: a member row without a seat answers `not_found` and marks nothing read; a failed seat read answers `failed`, not `not_found`; `canManageMembers` is true for a coach on a topic channel, false on a direct one
  - `deleteChannel`: refused (`not_found`) for a coach not in the channel
  - `createTeamChannel` makes one `create_team_channel` call and no table writes
  - `addToTeamChannels` calls only the sync RPC
- [ ] **Step 2: Run** `pnpm --filter web test -- services/messaging team-channels`; expected: FAIL.
- [ ] **Step 3: Implement.** In `loadChannel`, check the seat before marking read, from the active-members query it already makes. `seedDefaultChannels` seeds active members only. Leave plan checks as they are.
- [ ] **Step 4: Run** the same tests plus `pnpm --filter web type-check`; expected: PASS.
- [ ] **Step 5: Commit** `feat(messaging): manage channel members and require a seat to read`

### Task 3: API routes

**Files:** under `apps/web/src/app/api/m/v1/`
- Modify: `channels/[channelId]/route.ts` (PATCH → `updateChannel`)
- Create: `channels/[channelId]/members/route.ts` (GET, POST), `channels/[channelId]/members/[userId]/route.ts` (DELETE), `teams/[teamId]/channel-candidates/route.ts` (GET)
- Create: `channels/[channelId]/members/__tests__/routes.test.ts`

- [ ] **Step 1: Failing tests:** 401 without a bearer token on each; ids come from the path and can't be overridden by the body; service codes map to 403, 404 and 409; POST answers 201.
- [ ] **Step 2: Implement** as thin wrappers like `teams/[teamId]/channels/route.ts`.
- [ ] **Step 3: Run** `pnpm --filter web test -- api/m/v1/channels`; expected: PASS. **Commit** `feat(api): channel member routes`

### Task 4: Web screens

**Files:** under `apps/web/src/app/(app)/messages/`
- Create: `[channelId]/members/page.tsx`, `[channelId]/members/ChannelMembersClient.tsx`, `[channelId]/members/EditChannelForm.tsx`, `[channelId]/members/member-actions.ts`, `[channelId]/members/__tests__/channel-members-client.test.tsx`
- Create: `MembershipFields.tsx` (Whole team / Chosen people and the people picker, shared by New and Edit)
- Modify: `[channelId]/page.tsx`, `new/page.tsx`, `new/CreateChannelForm.tsx`, `new/actions.ts`

**Copy:**
- "Whole team — people who join the team are added automatically" · "Chosen people — only people a coach adds"
- Add: "They'll be able to read this channel's earlier messages."
- Switch to Whole team: "Everyone on the team will be added and can read this channel's earlier messages. Anyone you removed will be added back."
- Remove: "Remove <name> from <channel>? They won't be able to read or post here."
- Fixed rows: "Always included"; "Platform admin"

- [ ] **Step 1: Failing component tests:** Remove absent on fixed rows; Remove asks first and calls the action once; Add submits every ticked person; editing only the description sends only the description; switching to Whole team asks first; an action error is shown in a `role="alert"`; the New form shows the picker only for Chosen people and says head coaches and athletic directors are always included.
- [ ] **Step 2: Implement.** The members page redirects to the channel when `loadChannelMembers` refuses. The channel page redirects to `/messages` when a non-admin has no active seat, before loading messages, and shows a **Members** link to managers of non-direct channels. New channel's subtitle no longer says everyone is added.
- [ ] **Step 3: Run** `pnpm --filter web test -- "app/\(app\)/messages" no-raw-colors` and `pnpm --filter web lint`; expected: PASS. **Commit** `feat(web): channel members screen`

### Task 5: Mobile sync

**Files:**
- Create: `apps/mobile/src/sync/channel-backfill.ts`, `apps/mobile/src/sync/__tests__/channel-backfill.test.ts`
- Modify: `apps/mobile/src/sync/team-backfill.ts`, `apps/mobile/src/sync/sync-engine.ts`, `sync-engine.test.ts`

**Interfaces — produces:**
- `missingChannelIds({ serverChannelIds, localChannelIds, backfilledChannelIds, isFirstPull }): string[]`
- `loadChannelBackfill(client, { channelIds, userId }): Promise<{ channels: Row[]; messages: Row[]; failedChannelIds: string[] }>`; never throws

- [ ] **Step 1: Failing tests:** a channel the server lists and the phone lacks is read with all its messages, past 1000; none on a first pull or for channels a team backfill just read; on failure the channel is left out of the pull even when the incremental query returned it, and the next cycle reads it again; a failure doesn't reject the pull.
- [ ] **Step 2: Implement** with `fetchAllByParentIds`, merging through `mergeRowsById`. Reading the server's id list each pull must also be best-effort. Change `KNOWN_TEAMS_KEY` to `sync.knownTeamIds.v3`, noting why: phones on earlier versions may hold a channel without its older messages.
- [ ] **Step 3: Run** `pnpm --filter mobile test -- src/sync`; expected: PASS. **Commit** `fix(sync): bring a newly joined channel's history to the phone`

### Task 6: Mobile screens

**Files:**
- Modify: `apps/mobile/src/features/messaging/messaging-api.ts`, `apps/mobile/app/(tabs)/messages/{_layout,new,[channelId]}.tsx`
- Create: `apps/mobile/src/features/messaging/PeoplePicker.tsx`, `apps/mobile/app/(tabs)/messages/manage/[channelId]/{members,add,edit}.tsx`, and tests in `messages/__tests__/`

**Interfaces — consumes:** Task 3 routes; Task 2 schemas. **Produces:** `useChannelMembers(channelId)`, `addChannelMembers`, `removeChannelMember`, `updateChannel`, `useChannelCandidates(teamId)`.

- [ ] **Step 1: Failing screen tests:** the thread header shows **Members** when `canManageMembers` is true and nothing otherwise (an older web without the field keeps **Delete**); fixed rows have no Remove; Remove, and switching to Whole team, ask first with Task 4's copy; add sends the ticked people and returns to the list; edit sends only changed fields; a refused load shows `ErrorState`; New channel offers the membership choice and picker.
- [ ] **Step 2: Implement.** Delete channel moves to the bottom of the edit screen, keeping its confirmation and `removeChannelLocally`. After each write, invalidate the members and channel detail queries and trigger a sync. Use scope colors and the keyboard hooks as `new.tsx` does.
- [ ] **Step 3: Run** `pnpm --filter mobile test -- messages messaging no-raw-colors` and `pnpm --filter mobile type-check`; expected: PASS. **Commit** `feat(mobile): channel members screens`

### Task 7: Documentation and full check

**Files:** Modify `CLAUDE.md`

- [ ] **Step 1:** Update **ChannelMembership** (sync function, membership setting, removals, seat needed to read, no direct writes to `channels`), **MobileNavigation**'s Messages part, **TeamBackfill (mobile)** (v3 register, channel backfill), and add the migration to the Database list: apply before deploying the web.
- [ ] **Step 2: Run** `pnpm test && pnpm type-check && pnpm lint`; expected: all pass. **Commit** `docs: channel member management`
- [ ] **Step 3:** Run the CodeRabbit review from memory (`coderabbit review --agent --committed --base main -c CLAUDE.md`), fix what holds up, push, and open the PR. State in it that the merge must wait for the migration.
- [ ] **Step 4: Production, only on the user's yes:** read production's `pg_policies` for `channels`, `channel_members` and `messages` first, since one hand-made policy was found there before; count the rows the cleanup will delete and report it; apply the migration; reconcile its version.
