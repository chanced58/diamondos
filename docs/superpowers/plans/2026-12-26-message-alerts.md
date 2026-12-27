# Message Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Push announcements and direct messages to phones, and show unread badges in the mobile app.

**Architecture:** An insert trigger on `messages` calls a new `message-notifications` edge function through `private.job_http`; it picks recipients and calls `push-notifications`. Unread counts come from a SQL function over `channel_members.last_read_at`, read with react-query and refreshed by Realtime.

**Tech Stack:** Postgres (pg_net, pgTAP), Deno edge functions, Expo / React Native, react-query, Next.js.

**Spec:** `docs/superpowers/specs/2026-12-26-message-alerts-design.md`

## Global Constraints

- A failed notification never blocks or delays saving a message.
- No WatermelonDB schema change and no new native module (`pnpm --filter mobile runtime:check` must pass).
- Push cutoff: 6 hours. Push text limit: 150 characters.
- `/api/m/v1` requests and responses only gain optional fields.
- No hex or unthemed colors in mobile components.
- Ask the user before applying the migration to production; apply it before merging, since merging deploys.

## Review Focus

- A person removed from the team but still in `channel_members` gets no push and no count (Tasks 1, 2).
- A phone reconnecting with day-old queued messages sends no burst of pushes (Task 2).
- A message arriving in the open conversation doesn't leave a badge behind (Task 4).
- A team with two announcement channels still gets its game alerts; `postEventAlert` uses `maybeSingle` and silently posts nothing today (Task 5).
- A new member doesn't open the app to the channel's whole history as unread (Task 1).

---

### Task 1: Trigger and unread functions

**Files:**
- Create: `supabase/migrations/20261231230000_message_alerts.sql`
- Create: `supabase/tests/database/message-alerts.test.sql`
- Modify: `packages/database/src/types/supabase.ts`

**Interfaces:**
- Produces: `unread_channel_counts() returns table (channel_id uuid, team_id uuid, channel_type text, unread int)`, only channels with unread > 0; `mark_channel_read(p_channel_id uuid) returns void`. Both `security definer`, `set search_path = ''`, keyed on `auth.uid()`, executable by `authenticated` only.
- Produces: trigger `messages_notify` calling job `message-notifications`, path `/message-notifications`, auth `internal`, body `{"messageId": "<uuid>"}`, timeout 10000.

- [ ] **Step 1: Write the pgTAP tests**, with fixtures as in `league-channel-membership.test.sql`, asserting:
  - two unread messages from another member count 2; the caller's own and a deleted message count 0
  - messages before `joined_at` don't count when `last_read_at` is null
  - no row for an inactive team member
  - `mark_channel_read` clears the caller's count and leaves another member's `last_read_at` alone
  - `anon` can't execute either function
  - inserting an announcement or direct message adds one `job_runs` row for `message-notifications`; a topic message adds none
  - with the Vault values missing, the message is still saved
- [ ] **Step 2: Run** `supabase test db` in CI's isolated project (`.github/workflows/ci.yml`, `database`). Expected: FAIL, function does not exist. Without local Docker, CI is where this runs.
- [ ] **Step 3: Write the migration.** Unread means `created_at > coalesce(last_read_at, joined_at)`, `deleted_at is null`, sender is not the caller, and an active `team_members` row on the channel's team. The trigger is `after insert for each row`, skips topic channels before calling `job_http`, and swallows errors after logging, as `private.notify_pitch_count` does. Set `last_read_at = now()` on every existing row. Recreate `admin_job_health()` from its newest definition with `message-notifications` added, `enabled` read from the trigger as for `pitch-count-calculator`.
- [ ] **Step 4: Run the tests.** Expected: PASS. Add both functions to the generated types.
- [ ] **Step 5: Commit** `feat(messaging): notify on new messages and count unread ones`

### Task 2: `message-notifications` edge function

**Files:**
- Create: `supabase/functions/message-notifications/index.ts`, `handler.ts`, `handler.test.ts`
- Modify: `supabase/functions/_shared/resolve-features.ts`, `supabase/config.toml` (only if the other internal functions are listed there)

**Interfaces:**
- Consumes: body `{ messageId }` from Task 1.
- Produces: `handleMessageCall(body: unknown, deps: { db; sendPush; reportError; nowMs: number }): Promise<{ status: number; body: unknown }>`, shaped like `handlePitchCountCall`; pushes `{ userIds, title, body, data: { kind: 'message', channelId } }`.

- [ ] **Step 1: Write Deno tests** asserting:
  - announcement: title `Huskies`, body `Sam Lee: Practice moved`, recipients exclude the sender and inactive team members
  - direct message: title `Sam Lee`, body is the text
  - a 200-character text is cut to 150 characters ending in `…`
  - no push for: a topic channel, a deleted message, a message 7 hours old, a team missing `push_notifications` or the channel's own feature, no recipients (all status 200)
  - missing `messageId` answers 400; a failed read answers 500 and calls `reportError`
- [ ] **Step 2: Run** `deno test --allow-env --allow-read supabase/functions/message-notifications`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** `index.ts` mirrors `pitch-count-calculator/index.ts` (`requireInternal`, `internalHeaders`, error area `edge.message`). Check both features with `teamHasFeature`.
- [ ] **Step 4: Run** `deno test --allow-env --allow-read supabase/functions`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(messaging): push announcements and direct messages`

### Task 3: Opening and showing notifications on the phone

**Files:**
- Modify: `apps/mobile/src/lib/notifications.ts`, `apps/mobile/app/(tabs)/messages/[channelId].tsx`
- Create: `apps/mobile/src/features/messaging/open-channel.ts`
- Test: the existing notifications test, or `apps/mobile/src/lib/__tests__/notifications.test.ts`

**Interfaces:**
- Produces: `setOpenChannel(channelId: string | null): void`, `getOpenChannel(): string | null`.

- [ ] **Step 1: Write tests**: a `message` notification for the open channel returns `shouldShowBanner: false` and `shouldPlaySound: false`; for another channel both are true; tapping one with the Messages tab never opened leaves the channel list beneath the conversation.
- [ ] **Step 2: Run** `npx jest src/lib` in `apps/mobile`. Expected: FAIL.
- [ ] **Step 3: Implement.** The thread sets the open channel on focus and clears it on blur. Route message taps with `initial: false`, using `channelScreen` and `tabNavigateArgs` from `open-in-tab.ts`; keep the cold-start path working when the tab navigator isn't mounted yet.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(mobile): open message notifications in their conversation`

### Task 4: Unread badges

**Files:**
- Create: `apps/mobile/src/features/messaging/unread.ts` (pure), `use-unread.ts`, and tests for both
- Modify: `apps/mobile/app/(tabs)/_layout.tsx`, `apps/mobile/app/(tabs)/messages/index.tsx`, `apps/mobile/app/(tabs)/messages/[channelId].tsx`, `apps/mobile/src/features/teams/TeamSwitcher.tsx`

**Interfaces:**
- Consumes: both SQL functions from Task 1.
- Produces: `UnreadRow = { channelId: string; teamId: string; channelType: string; unread: number }`; `summarizeUnread(rows: UnreadRow[], memberships): { badge: number; channelIds: Set<string>; teamIds: Set<string> }`; `useUnread()` returning that summary; `useUnreadRealtime()`, mounted once in the tab layout; `useMarkChannelRead(channelId: string)`.

- [ ] **Step 1: Write tests** asserting:
  - 2 announcements + 1 direct + 4 topic messages gives badge 3, with all three channels dotted
  - channels hidden by their team's plan are in none of the three results
  - the tab shows no badge at 0 and `99+` above 99
  - a Realtime message insert refetches the counts, and one in the open conversation marks it read first
  - a failed count request shows no badge and no error
  - a chip for a team with unread messages has the accessibility label `<team>, unread messages`
- [ ] **Step 2: Run** `npx jest src/features/messaging src/features/teams`. Expected: FAIL.
- [ ] **Step 3: Implement.** Refetch on `messages` inserts, on the user's own `channel_members` updates (`user_id=eq.<id>`), on return to the foreground and after marking read; group bursts within 1 second. Never poll. Clear the query on sign-out.
- [ ] **Step 4: Run** the full mobile suite, `npx tsc --noEmit` and lint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(mobile): show unread messages`

### Task 5: Notify the team when a game moves

**Files:**
- Modify: `packages/shared/src/validation/game-form.ts`, `apps/web/src/lib/services/games/update-game.ts`, `apps/web/src/app/(app)/messages/notify.ts`, `apps/web/src/app/(app)/games/[gameId]/EditGameForm.tsx` and `actions.ts`, `apps/mobile/src/features/games/GameForm.tsx`, `apps/mobile/app/(tabs)/schedule/games/[gameId]/edit.tsx`
- Test: `game-form-services.test.ts`, `EditGameForm.test.tsx`, a new `notify.test.ts`

**Interfaces:**
- Produces: `updateGameInputSchema.notifyTeam: boolean`, default `false`.

- [ ] **Step 1: Write tests** asserting:
  - a new time with `notifyTeam` posts `📅 Game vs. Eagles has changed: <date> at <time>, <venue>` (no venue part without one)
  - nothing is posted when only notes changed, when `notifyTeam` is false or absent, when the game isn't `scheduled`, or when the opponent is TBD
  - with two announcement channels, `postEventAlert` posts to the oldest
  - a failed post is reported and the edit still succeeds
- [ ] **Step 2: Run** the web and shared tests for those files. Expected: FAIL.
- [ ] **Step 3: Implement.** Compare start instants, venue name and address against the saved row. Both edit forms show the Notify team control with "Post a new time or place to the announcements channel."
- [ ] **Step 4: Run the tests and type-check.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(games): tell the team when a game's time or place changes`

### Task 6: Document, review and release

- [ ] **Step 1:** Update `CLAUDE.md`: the edge function deploy list, the migration note, and glossary entries for message alerts and unread badges.
- [ ] **Step 2:** Run `pnpm type-check`, `pnpm lint` and `pnpm test`, then CodeRabbit; fix real findings. Commit.
- [ ] **Step 3:** Open the PR and wait for CI, including the database tests.
- [ ] **Step 4:** With the user's OK: deploy `message-notifications` with `--no-verify-jwt`, then apply the migration, then merge. The function goes first so the trigger never calls a missing one.
- [ ] **Step 5:** Send a test announcement and direct message between two of the user's own accounts. Confirm the push, the badge, and that opening on the web clears it.
