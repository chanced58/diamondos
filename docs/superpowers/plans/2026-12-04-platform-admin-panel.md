# Platform Admin Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Platform admins land on the admin panel when they sign in. The panel
goes Organizations → Leagues → Teams, with a Players panel per organization,
on a data model where every league belongs to an organization and its
organization admin controls whether it schedules its own games.

**Architecture:** Two migrations do the database side:
- every league gets an organization at insert, through a trigger that makes
  an automatic one-league organization
- the "organization leagues must schedule games" guards are dropped
- platform admins can't hold seats
- an atomic `move_league_to_organization` function replaces attach and detach

Web services (`lib/services/platform-admin/`, `lib/services/organizations/`)
follow the existing `(db, actorUserId, input) → ServiceResult` pattern. The
admin pages are server components under `app/(app)/admin/**` that call
them. Sign-in routing is a small pure helper used by `/dashboard`, plus a
cookie reset at sign-in.

**Tech Stack:** Next.js 14 App Router, Supabase Postgres (plpgsql, pgTAP), TypeScript, zod (`@baseball/shared`), jest.

**Spec:** `docs/superpowers/specs/2026-12-04-platform-admin-panel-design.md`

## Global Constraints

- Every league belongs to an organization: `leagues.organization_id` NOT NULL.
- A league made without an organization gets a one-league organization
  named after the league, marked `organizations.auto_created = true`.
- The league's direct (not org-granted) league admins become that automatic
  organization's admins, never a platform admin.
- A platform admin is never given an `organization_staff` or `league_staff`
  seat (new writes refused). `team_members` keeps its existing guard and
  tournament exception.
- `schedules_games` is changed by organization admins of the league's
  organization and platform admins. League admins see it read-only, except
  the setup wizard, which may turn it on for an `adult` league while
  `setup_completed_at` is null.
- Every create form shows the switch, defaulting to **off**.
- Moving a league out of an `auto_created` organization where it is the only
  league: its fields go with it and the emptied organization is deleted.
  Otherwise fields stay with the organization, and the
  `league_has_games_on_organization_fields` guard applies.
- Players panel: real-team rosters of active member teams of the
  organization's leagues, plus non-guest `league_players` with no such team
  ("Unassigned"); one line per player per league; Pro = active or trial
  `subscriptions` with `entity_type = 'player'` for `players.user_id`.
  Page size 100.
- No raw hex or unthemed hues in new components (`no-raw-colors` tests).
  Light stays pixel-identical. Every new route is under `/admin`, which is
  already in `THEMED_PATH_PREFIXES`.
- Migrations are named `20261205000000_every_league_in_organization.sql` and
  `20261205000001_move_league_to_organization.sql`. Don't apply them to prod
  without the user's go-ahead (prod is the only environment). pgTAP runs in
  CI's `database` job, not locally (no Docker).
- Conventional Commits. Every commit ends with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A platform admin who entered a team in an earlier session, then signs
   in again.** The `active-team-id` cookie (30 days) is still set. They must
   still land on `/admin`, so sign-in clears the cookie for platform admins
   (Task 1 test).
2. **A platform admin signing in with a deep link**
   (`?next=/teams/<id>/schedule`). They go to that link, not `/admin`
   (Task 1 test).
3. **Moving a league out of its automatic organization while it has future
   games on its own fields.** The move is allowed, and the games keep their
   `field_id` (Task 3 pgTAP).
4. **A team that is a member of two leagues in one organization, and a
   player registered in two leagues.** Each league gets its own line with its
   own assignment (Task 6 test).
5. **A URL whose parts don't match**, such as a team that isn't in that
   league, or a league from another organization. The page answers 404 and
   never shows the data (Task 8 tests on the loader).

---

### Task 1: Sign-in sends platform admins to the panel

**Files:**
- Create: `apps/web/src/lib/auth/platform-admin-landing.ts`
- Create: `apps/web/src/lib/auth/__tests__/platform-admin-landing.test.ts`
- Modify: `apps/web/src/app/(app)/dashboard/page.tsx` (top of the page function)
- Modify: `apps/web/src/app/auth/callback/route.ts` (after a successful session exchange)
- Modify: `apps/web/src/app/api/auth/set-session/route.ts` (on its success response)

**Interfaces:**
- Produces:
  - `export const ACTIVE_TEAM_COOKIE = 'active-team-id'`
  - `export function platformAdminLanding(input: { isPlatformAdmin: boolean; activeTeamId: string | null | undefined }): '/admin' | null`
  - `export async function isPlatformAdmin(db: SupabaseClient, userId: string): Promise<boolean>` (reads `user_profiles.is_platform_admin`; on a read error it logs `[auth] platform admin check failed user=<id>` and returns false)

- [ ] **Step 1: Write the failing tests**

```ts
describe('platformAdminLanding', () => {
  it('sends a platform admin with no entered team to /admin', () => {
    expect(platformAdminLanding({ isPlatformAdmin: true, activeTeamId: null })).toBe('/admin');
    expect(platformAdminLanding({ isPlatformAdmin: true, activeTeamId: '' })).toBe('/admin');
  });
  it('leaves a platform admin who entered a team on the dashboard', () => {
    expect(platformAdminLanding({ isPlatformAdmin: true, activeTeamId: 'team-1' })).toBeNull();
  });
  it('never redirects anyone else', () => {
    expect(platformAdminLanding({ isPlatformAdmin: false, activeTeamId: null })).toBeNull();
  });
});
```

- [ ] **Step 2: Run** `pnpm --filter web test -- platform-admin-landing`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement both functions** in `platform-admin-landing.ts`.
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Wire it up.**
  - **Dashboard:** before any other loading, read the user, run
    `isPlatformAdmin` (service-role client), read `cookies().get(ACTIVE_TEAM_COOKIE)`,
    and `redirect()` when `platformAdminLanding` returns `/admin`.
  - **Callback route and set-session:** after the session is set, if the user
    is a platform admin, delete `ACTIVE_TEAM_COOKIE` on the response
    (`response.cookies.delete`).
  - **Deep links still work:** the callback still redirects to `next`. Only
    the default `/dashboard` then bounces, so any requested path is kept.
    Add a test case to
    `apps/web/src/app/auth/callback/__tests__/` (create the folder if it doesn't
    exist; mock as existing auth route tests do in
    `apps/web/src/lib/__tests__/invite-actions.test.ts`). Assert two things:
    the platform admin response carries a deletion `Set-Cookie` for
    `active-team-id`, and the `Location` header is `/teams/t1/schedule` when
    `next=/teams/t1/schedule`.
- [ ] **Step 6: Run** `pnpm --filter web test -- auth && pnpm --filter web type-check`. Expected: PASS.
- [ ] **Step 7: Commit** `feat(auth): send platform admins to the admin panel at sign-in`

---

### Task 2: Every league in an organization; scheduling rule dropped; no platform-admin seats

**Files:**
- Create: `supabase/migrations/20261205000000_every_league_in_organization.sql`
- Create: `supabase/tests/database/every-league-in-organization.test.sql`
- Modify: `supabase/tests/database/organizations.test.sql`. Delete or flip
  any assertion that an organization league must schedule games or can't
  have opponent members, and any test that inserts a league with no
  organization expecting null.
- Modify: `packages/database/src/types/supabase.ts` (`organizations.auto_created`)

**Interfaces:**
- Produces (database):
  - `organizations.auto_created boolean not null default false`
  - trigger `leagues_set_auto_organization` (BEFORE INSERT on `leagues`)
  - trigger function `public.assign_auto_organization()`
  - trigger `league_staff_seat_auto_organization_admin` (AFTER INSERT OR
    UPDATE OF role, is_active on `league_staff`)
  - guards `organization_staff_refuse_platform_admin` and
    `league_staff_refuse_platform_admin`, which raise P0001 with
    HINT `platform_admin_cannot_hold_seat`
  - a NOT NULL `leagues.organization_id`

Migration contents, in order:
1. Add `organizations.auto_created`.
2. Drop the `leagues_guard_organization_rules` and
   `league_members_guard_organization_rules` triggers and their functions
   (`guard_organization_league_rules`,
   `guard_organization_league_members`).
3. Add `assign_auto_organization()`. When `new.organization_id` is null, it
   inserts an `organizations` row: `name = new.name`,
   `created_by = new.created_by`, `auto_created = true`. The slug comes from
   the existing `set_organization_slug` trigger; if that trigger doesn't
   already make the slug unique, append `-2`, `-3`… The function then sets
   `new.organization_id`. The trigger name must sort after
   `leagues_guard_organization_change`, so that guard still sees a null
   organization on insert and lets it through. `leagues_set_auto_organization`
   sorts after it ('g' < 's').
4. Add the seat trigger. When a `league_staff` row is an active, direct
   (`org_granted = false`) `league_admin` seat on a league whose organization
   has `auto_created = true`, insert an `organization_staff` row for that
   user (`on conflict do nothing`). Skip it when `app.org_seat_sync = 'on'`
   (the seat sync is running), and skip platform admins.
5. Add the two platform-admin guards. They are BEFORE INSERT OR UPDATE and
   refuse when the row is active and `user_profiles.is_platform_admin` is
   true. Existing rows are left alone.
6. Backfill:
   - give each league with a null `organization_id` an automatic
     organization (same rules as step 3)
   - seat that league's active, direct `league_admin` users who aren't
     platform admins in its `organization_staff`
7. `alter table leagues alter column organization_id set not null`.
8. Revoke execute on new trigger functions from public, anon and
   authenticated, matching the existing migrations.

- [ ] **Step 1: Write the pgTAP test.** Follow the style of
  `organizations.test.sql` (BEGIN / plan / ROLLBACK, `71…`-style UUIDs).
  Use a new prefix `81…`. Assertions:
  - inserting a league with no organization gives it one, with
    `auto_created` true and the same name as the league
  - `organization_id` is NOT NULL (`col_not_null('public','leagues','organization_id')`)
  - a league in an organization can have `schedules_games = false`
    (`lives_ok` update)
  - an active `league_members` row with `opponent_team_id` in an
    organization league is allowed (`lives_ok`)
  - a direct `league_admin` seat on an automatic organization's league
    creates an `organization_staff` row for that user
  - the same seat on a non-automatic organization's league does **not**
    create one
  - inserting `organization_staff` for a platform admin throws with
    hint `platform_admin_cannot_hold_seat`
  - inserting `league_staff` for a platform admin throws with
    hint `platform_admin_cannot_hold_seat`
  - two leagues both named "Metro" get two organizations with different
    slugs
- [ ] **Step 2: Write the migration** as above.
- [ ] **Step 3: Update `organizations.test.sql`** for the dropped rules, and
  update `packages/database/src/types/supabase.ts`: add `auto_created` to
  `organizations` Row/Insert/Update, and make `leagues.organization_id`
  non-null in Row. Insert stays optional, since the trigger fills it.
- [ ] **Step 4: Verify.** Run `pnpm type-check`. Expected: PASS. If it
  breaks on `organization_id` now being non-null, fix those call sites in
  this task. pgTAP runs in CI (push the branch, check the `database` job).
- [ ] **Step 5: Commit** `feat(db): every league belongs to an organization`

---

### Task 3: `move_league_to_organization`

**Files:**
- Create: `supabase/migrations/20261205000001_move_league_to_organization.sql`
- Create: `supabase/tests/database/move-league-to-organization.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (Functions)

**Interfaces:**
- Produces (database):
  - `public.move_league_to_organization(p_league_id uuid, p_organization_id uuid) returns uuid`
    - returns the league's organization afterwards
    - null `p_organization_id` means "its own new automatic organization"
    - service role only
    - HINTs:
      - `league_not_found`
      - `organization_not_found`
      - the existing `league_has_games_on_organization_fields` and
        `last_league_admin`
  - replaced `public.sync_league_playing_fields()`: its future-games guard
    and its `field_id = null` clearing apply only to games on fields owned by
    `old.organization_id`

What the function does (one transaction, locks the league row `for update`):
1. Read the old organization. If the target equals it, return it unchanged.
2. If the target is null, insert an automatic organization named after the
   league. Seat the league's direct league admins (not platform admins) in it.
3. If the old organization is `auto_created` and has no other leagues: move
   its fields to the league (`organization_id = null, league_id = p_league_id`)
   before the update, so the sync trigger carries them to the new
   organization.
4. `update leagues set organization_id = target`. The existing triggers sync
   seats and fields.
5. If step 3 applied, delete the old organization. `guard_last_organization_admin`
   must allow this when the organization row itself is going. Either delete
   its `organization_staff` rows inside the function under a setting the
   guard honors, or extend the guard to skip when the parent organization no
   longer exists. Pick one, and say which in the migration comment.

- [ ] **Step 1: Write the pgTAP test** (prefix `82…`). Assertions:
  - moving a league from its automatic organization into organization B:
    the league's `organization_id` = B, its field now has
    `organization_id = B`, and the automatic organization no longer exists
  - that league's future scheduled game on its field keeps its `field_id`
    (Review Focus 3)
  - moving a league out of a two-league, non-automatic organization while it
    has a future game on that organization's field throws with hint
    `league_has_games_on_organization_fields`
  - moving to null creates a new automatic organization, and the league's
    direct admin holds a seat in it
  - after any move, the league's direct `league_admin` seat still exists and
    is active
  - an unknown league throws with hint `league_not_found`; an unknown target
    throws with hint `organization_not_found`
- [ ] **Step 2: Write the migration.**
- [ ] **Step 3: Add the function to `supabase.ts`.** Run `pnpm type-check`. Expected: PASS.
- [ ] **Step 4: Commit** `feat(db): move a league between organizations`

---

### Task 4: Move league service and UI (replaces attach and detach)

**Files:**
- Modify: `packages/shared/src/validation/organization.ts`: add `moveLeagueInputSchema`, remove `attachLeagueInputSchema` and `detachLeagueInputSchema` once nothing imports them
- Modify: `packages/shared/src/validation/__tests__/organization.test.ts`
- Modify: `apps/web/src/lib/services/organizations/platform-organizations.ts`: replace `attachLeague` and `detachLeague` with `moveLeague`
- Modify: `apps/web/src/lib/services/organizations/__tests__/platform-organizations.test.ts`
- Modify: `apps/web/src/app/(app)/admin/organizations/[organizationId]/league-controls.tsx`, plus its actions file (wherever `AttachLeagueForm` and `DetachLeagueForm` call actions)

**Interfaces:**
- Consumes: `move_league_to_organization` (Task 3)
- Produces:
  - `moveLeagueInputSchema = z.object({ leagueId: z.string().uuid(), organizationId: z.string().uuid().nullable() })`
  - `export async function moveLeague(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<{ leagueId: string; organizationId: string }>>`
  - `MoveLeagueForm` (client): props `{ leagueId: string; leagueName: string; currentOrganizationId: string; organizations: Array<{ id: string; name: string }> }`, with a select of the other organizations plus "Its own new organization"

`moveLeague` authorizes with `authorizePlatformAdmin`, calls the RPC, and
maps errors:
- `league_has_games_on_organization_fields` → conflict, with the existing
  detach message
- `last_league_admin` → conflict, "Give the league its own league admin
  before moving it."
- `league_not_found` / `organization_not_found` → not_found
- 40001 / 40P01 → `concurrentWriteRefusal`
- anything else → `failed`

- [ ] **Step 1: Write the failing service tests**, using `orgDb` from `__tests__/helpers.ts`:
  - not a platform admin → forbidden, and no rpc call
  - success: rpc is called with
    `('move_league_to_organization', { p_league_id: LEAGUE_ID, p_organization_id: ORG_ID })`
    and the result is `ok` with `{ leagueId, organizationId: <rpc data> }`
  - `organizationId: null` passes `p_organization_id: null`
  - rpc error hint `league_has_games_on_organization_fields` → `code: 'conflict'`
  - invalid input (`leagueId: 'x'`) → `code: 'invalid'`
- [ ] **Step 2: Run** `pnpm --filter web test -- platform-organizations`. Expected: FAIL.
- [ ] **Step 3: Implement** the schema, the service and the form. On the
  organization page, the "Add existing league" card lists leagues in
  **other** organizations and moves the chosen one here. Each league row
  gets "Move…" (`MoveLeagueForm`) instead of Detach.
- [ ] **Step 4: Run** `pnpm --filter web test -- platform-organizations && pnpm --filter @baseball/shared test -- organization && pnpm type-check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): move leagues between organizations`

---

### Task 5: The scheduling switch belongs to organization and platform admins

**Files:**
- Create: `apps/web/src/lib/services/league-admin/scheduling-control.ts`
- Create: `apps/web/src/lib/services/league-admin/__tests__/scheduling-control.test.ts`
- Modify: `apps/web/src/lib/services/league-admin/league-managed-teams.ts` (`setLeagueSchedulesGames`)
- Modify: `apps/web/src/lib/services/league-admin/__tests__/` (the existing `setLeagueSchedulesGames` tests)
- Modify: `apps/web/src/app/(app)/league/setup/actions.ts` (lines ~64-85)
- Modify: `apps/web/src/app/(app)/league/admin/LeagueAdminClient.tsx` (switch at ~430) and `apps/web/src/app/(app)/league/admin/page.tsx`
- Modify: `packages/shared/src/validation/organization.ts` (`createOrganizationLeagueInputSchema` gains `schedulesGames: z.boolean().default(false)`)
- Modify: `apps/web/src/lib/services/organizations/organizations.ts` (`createOrganizationLeague` writes `schedules_games: schedulesGames`; `loadOrganizationOverview` adds `schedulesGames` to each league)
- Modify: `apps/web/src/app/(app)/organization/[orgSlug]/OrganizationOverviewClient.tsx` and `actions.ts`: add a per-league switch, plus a switch on the create-league form

**Interfaces:**
- Produces:
  - `export async function canChangeLeagueScheduling(db: SupabaseClient, actorUserId: string, leagueId: string): Promise<ServiceResult<boolean>>`
    - `ok(true)` for a platform admin, or an active `organization_staff`
      seat in the league's organization
    - `ok(false)` for anyone else
    - `not_found` for an unknown league
  - `setLeagueSchedulesGames`: same signature. It refuses with `forbidden`
    and the message "Only the organization's admins can change who
    schedules games." when `canChangeLeagueScheduling` is false. It drops
    the `organization_league_requires_scheduled_games` mapping.
  - `LeagueAdminClient` gains the prop `canChangeScheduling: boolean`. When
    false, the checkbox is disabled, with a note: "Set by your
    organization's admins."
  - `setLeagueSchedulesGamesAction` is reused by the organization page for
    its per-league switch.

- [ ] **Step 1: Write the failing tests:**
  - **`canChangeLeagueScheduling`:**
    - platform admin → true
    - organization seat in the league's organization → true
    - a league admin with no organization seat → false
    - an unknown league → `not_found`
  - **`setLeagueSchedulesGames`:** a league admin without an organization
    seat → `forbidden`, with no `leagues` update
  - **`createOrganizationLeague`:**
    - with no `schedulesGames` input, it inserts `schedules_games: false`
    - with `schedulesGames: true`, it inserts `true`
- [ ] **Step 2: Run** `pnpm --filter web test -- scheduling-control league-managed-teams organizations`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **Setup wizard:** replace `isOrganizationLeague` with
    `const usesLeagueManagedTeams = isAdultLeague || league.schedules_games === true`
    (select `schedules_games` in the league read). Write
    `schedules_games: true` for adult leagues whatever their organization;
    setup isn't finished yet at that point.
  - **League admin page:** compute `canChangeScheduling` with
    `canChangeLeagueScheduling` and pass it to `LeagueAdminClient`.
- [ ] **Step 4: Run** the same tests plus `pnpm type-check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(league): organization admins control who schedules games`

---

### Task 6: Platform admin loaders and player assignment

**Files:**
- Create: `apps/web/src/lib/services/platform-admin/assignments.ts` (pure)
- Create: `apps/web/src/lib/services/platform-admin/__tests__/assignments.test.ts`
- Create: `apps/web/src/lib/services/platform-admin/platform-admin-tree.ts`
- Create: `apps/web/src/lib/services/platform-admin/__tests__/platform-admin-tree.test.ts`

**Interfaces:**
- Consumes: `authorizePlatformAdmin` (`lib/services/organizations/authorize.ts`), `fakeDb` (`lib/services/__tests__/fake-db.ts`)
- Produces:

```ts
// assignments.ts
export interface PlayerAssignmentInput {
  leagues: Array<{ id: string; name: string }>;
  memberTeams: Array<{ leagueId: string; teamId: string; teamName: string }>; // active league_members with team_id
  memberships: Array<{ playerId: string; teamId: string; jerseyNumber: string | null }>; // active player_team_memberships
  registrations: Array<{ playerId: string; leagueId: string }>; // league_players, not guest-only
  players: Array<{ id: string; firstName: string; lastName: string; userId: string | null }>;
  proUserIds: Set<string>;
}
export interface PlayerAssignmentRow {
  playerId: string; name: string; jerseyNumber: string | null;
  leagueId: string; leagueName: string;
  teamId: string | null; teamName: string | null; // null = Unassigned
  isPro: boolean;
}
export function buildPlayerAssignments(input: PlayerAssignmentInput): PlayerAssignmentRow[]; // sorted lastName, firstName, leagueName

// platform-admin-tree.ts — every function authorizes with authorizePlatformAdmin first
export async function loadOrganizationTree(db, actorUserId): Promise<ServiceResult<Array<{ id: string; name: string; slug: string; autoCreated: boolean; leagueCount: number; teamCount: number; playerCount: number }>>>;
export async function loadOrganizationDetail(db, actorUserId, organizationId: string): Promise<ServiceResult<{ organization: { id: string; name: string; stateCode: string | null; autoCreated: boolean }; leagues: Array<{ id: string; name: string; teamCount: number; schedulesGames: boolean; setupDone: boolean }>; admins: Array<{ userId: string; name: string }> }>>;
export async function loadLeagueInOrganization(db, actorUserId, organizationId: string, leagueId: string): Promise<ServiceResult<{ league: { id: string; name: string; schedulesGames: boolean }; teams: Array<{ kind: 'team' | 'league_roster'; id: string; name: string; playerCount: number }> }>>; // not_found unless league.organization_id = organizationId
export async function loadTeamDetail(db, actorUserId, teamId: string, scope: { organizationId: string; leagueId: string } | 'independent'): Promise<ServiceResult<{ team: { id: string; name: string }; roster: Array<{ playerId: string; name: string; jerseyNumber: string | null; isPro: boolean }>; staff: Array<{ userId: string; name: string; role: string }> }>>; // not_found unless the team is an active member of that league in that org, or (independent) in no active league
export async function loadLeagueRoster(db, actorUserId, organizationId: string, leagueId: string, opponentTeamId: string): Promise<ServiceResult<{ team: { id: string; name: string }; roster: Array<{ id: string; name: string; jerseyNumber: string | null }> }>>; // league-owned opponent team, from opponent_players
export async function listOrganizationPlayers(db, actorUserId, input: { organizationId: string; leagueId?: string; status?: 'assigned' | 'unassigned'; search?: string; page?: number }): Promise<ServiceResult<{ rows: PlayerAssignmentRow[]; total: number; page: number; pageSize: 100 }>>;
export async function listIndependentTeams(db, actorUserId): Promise<ServiceResult<Array<{ id: string; name: string; organization: string | null; memberCount: number }>>>;
```

Pure-function rules: for each registration or membership, the player's line
in league L shows the team T where T is an active member of L and the player
has an active membership on T; otherwise the line shows null (Unassigned). A
player appears once per league. If a player has active memberships on two
member teams of one league (rare), show the first by team name.

- [ ] **Step 1: Write the failing `assignments.test.ts`:**
  - **on a member team, not registered:** the player is on the Eagles (a
    member of North) and has no `league_players` row → one row with North
    and Eagles
  - **registered, no team:** the player is registered in North with no
    membership → one row, `teamId: null`, `teamName: null`
  - **team in two leagues:** Eagles is a member of both North and South,
    and the player is on Eagles → two rows, North › Eagles and
    South › Eagles (Review Focus 4)
  - **registered in two leagues:** the player is registered in North and
    South and is on Eagles in North only → North › Eagles and
    South › null
  - **team outside the organization:** a membership on a team that isn't a
    member of any of the leagues produces no row
  - **Pro badge:** `isPro` is true only when `userId` is in `proUserIds`
  - **sorting:** results sort by last name
- [ ] **Step 2: Write the failing `platform-admin-tree.test.ts`**:
  - **forbidden:** a non-platform admin gets `forbidden` from every loader
  - **league in another organization:** `loadLeagueInOrganization`
    returns `not_found` (Review Focus 5)
  - **team not in the league:** `loadTeamDetail` with a league scope
    returns `not_found` (Review Focus 5)
  - **team in a league:** `loadTeamDetail('independent')` returns
    `not_found` for a team that is in an active league
  - **paging:** `listOrganizationPlayers` with `page: 2` returns rows 101-200
    of the built list, with `total` set
- [ ] **Step 3: Run** `pnpm --filter web test -- platform-admin`. Expected: FAIL.
- [ ] **Step 4: Implement.** Loaders use the service-role client passed in.
  `listOrganizationPlayers` reads the organization's leagues, their active
  member teams, those teams' active memberships, non-guest `league_players`
  for those leagues, the players, and Pro subscriptions. It calls
  `buildPlayerAssignments`, then filters by league, status and search
  (case-insensitive on the name) and slices the page.
- [ ] **Step 5: Run** the same tests. Expected: PASS.
- [ ] **Step 6: Commit** `feat(admin): loaders for the organization tree and players`

---

### Task 7: Panel pages, breadcrumbs, sidebar and redirects

**Files:**
- Create: `apps/web/src/components/admin/AdminBreadcrumbs.tsx`. Props
  `{ items: Array<{ label: string; href?: string }> }`; the first item is
  always "Platform Admin" → `/admin`; the last item has no link.
- Create: `apps/web/src/components/admin/TeamRosterPanel.tsx`. A server
  component that renders `loadTeamDetail` data: roster (name, #, Pro badge),
  staff, and an "Enter team" link to `/teams/[id]/admin`.
- Create: `apps/web/src/app/(app)/admin/organizations/[organizationId]/players/page.tsx`
  and `PlayersFilters.tsx` (client, writes `?league=&status=&q=&page=`)
- Create: `apps/web/src/app/(app)/admin/organizations/[organizationId]/leagues/[leagueId]/page.tsx`
- Create: `apps/web/src/app/(app)/admin/organizations/[organizationId]/leagues/[leagueId]/teams/[teamId]/page.tsx`
- Create: `apps/web/src/app/(app)/admin/organizations/[organizationId]/leagues/[leagueId]/rosters/[opponentTeamId]/page.tsx`
- Create: `apps/web/src/app/(app)/admin/independent-teams/page.tsx` and `[teamId]/page.tsx`
- Modify: `apps/web/src/app/(app)/admin/organizations/page.tsx`. Use
  `loadOrganizationTree`, add the counts, mark automatic organizations
  "Single league", and host `InviteLeagueAdminForm` (moved here, Task 8).
  Add links to "Create organization" (`/admin/organizations/create`) and
  "Create league" (`/admin/leagues/create`).
- Modify: `apps/web/src/app/(app)/admin/organizations/[organizationId]/page.tsx`.
  Add tab links **Leagues** (this page) and **Players** (`/players`). Show
  each league with its team count, its scheduling switch (calling
  `setLeagueSchedulesGamesAction`), `MoveLeagueForm`, and a link into the
  nested league page. Keep the existing league-creation entry.
- Modify: `apps/web/src/app/(app)/admin/leagues/[leagueId]/page.tsx`. Turn
  it into a redirect to
  `/admin/organizations/<orgId>/leagues/<leagueId>`; the existing body moves
  to the nested league page. That nested page keeps `LeagueAdminClient`
  (teams, divisions, staff, add team) with `canChangeScheduling={true}`, and
  above it lists the league's teams, each linking to its team or roster page.
- Modify: `apps/web/src/app/(app)/admin/leagues/page.tsx` and
  `apps/web/src/app/(app)/admin/teams/page.tsx` → `redirect('/admin/organizations')`.
  Keep `RemoveTeamButton` reachable by rendering it on the independent and
  nested team pages.
- Modify: `apps/web/src/components/layout/Sidebar.tsx:136-145`. The
  platform admin nav becomes, in order: Overview `/admin`,
  Organizations `/admin/organizations`,
  Independent teams `/admin/independent-teams`, All Users `/admin/users`,
  Player Pro `/admin/players`, Import Data `/admin/imports`,
  Billing `/admin/billing`, Errors `/admin/errors`,
  Site Branding `/admin/branding`.
- Modify: `apps/web/src/app/(app)/admin/page.tsx`. Remove the "Select Team
  Environment" grid. In Quick Actions, replace All Teams and All Leagues
  with Organizations and Independent teams.
- Test: `apps/web/src/components/admin/__tests__/AdminBreadcrumbs.test.tsx`

**Interfaces:**
- Consumes: every loader in Task 6; `MoveLeagueForm` (Task 4); `setLeagueSchedulesGamesAction` (Task 5)

Every page checks the user and platform admin as the existing admin pages do
(`redirect('/login')`, `redirect('/admin')`). It maps the loader's
`not_found` to `notFound()`, and throws on `failed`.

Breadcrumbs per page:
- Organization: `Platform Admin › Organizations › <org>`
- League: `… › <org> › <league>`
- Team: `… › <org> › <league> › <team>`
- Independent: `Platform Admin › Independent teams › <team>`

- [ ] **Step 1: Write the failing `AdminBreadcrumbs` test.** Render with three
  items; expect "Platform Admin" linking to `/admin`, the middle item
  linking to its href, and the last as plain text with `aria-current="page"`.
- [ ] **Step 2: Run** `pnpm --filter web test -- AdminBreadcrumbs`. Expected: FAIL.
- [ ] **Step 3: Implement** the component, then the pages, sidebar, overview and redirects listed above.
- [ ] **Step 4: Run** `pnpm --filter web test -- no-raw-colors themed-paths AdminBreadcrumbs && pnpm type-check && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Check it in the browser** (`pnpm dev:web`). Memory notes
  that local sign-in is blocked, so if you can't sign in as a platform
  admin, say so in the handoff and rely on the loader tests.
- [ ] **Step 6: Commit** `feat(admin): organizations, leagues and teams as nested pages`

---

### Task 8: League creation paths

**Files:**
- Modify: `apps/web/src/app/(app)/admin/leagues/create/page.tsx` and
  `actions.ts`. The form gains an organization select ("New organization
  (same name as the league)" plus every organization) and a "League
  schedules games" checkbox (default unchecked). The action inserts
  `organization_id` (null when "new", so the trigger creates one) and
  `schedules_games`. When no admin email is given, it **writes no
  `league_staff` row** (delete the `leagueAdminUserId = user.id` default and
  its insert).
- Modify: `apps/web/src/app/(app)/admin/leagues/actions.ts`
  (`inviteLeagueAdminAction`). Keep its logic; on success, revalidate
  `/admin/organizations` instead of `/admin/leagues`.
- Move: `apps/web/src/app/(app)/admin/leagues/invite-league-admin-form.tsx` →
  `apps/web/src/app/(app)/admin/organizations/invite-league-admin-form.tsx`,
  re-titled "Create league and invite admin" (its league gets an automatic
  organization from the trigger; the admin gets that organization's seat
  from the Task 2 seat trigger)
- Delete: `supabase/functions/create-league/`, and remove it from any deploy
  list in docs or CI (`grep -rn "create-league" .github docs CLAUDE.md`)
- Test: `apps/web/src/app/(app)/admin/leagues/create/__tests__/actions.test.ts` (create)

**Interfaces:**
- Consumes: `leagues_set_auto_organization` (Task 2)

- [ ] **Step 1: Write the failing tests** for `createLeagueAction` (mock
  Supabase as `lib/__tests__/invite-actions.test.ts` does):
  - **no admin email:** the `leagues` insert happens and no
    `league_staff` insert does
  - **existing organization picked:** the insert payload has
    `organization_id` = the picked id and `schedules_games: false`
  - **checkbox on:** `schedules_games: true`
- [ ] **Step 2: Run** `pnpm --filter web test -- admin/leagues/create`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same tests plus `pnpm type-check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): create leagues inside an organization`

---

### Task 9: Docs and full verification

**Files:**
- Modify: `CLAUDE.md`
  - **Organization** glossary entry: every league has one, automatic
    one-league organizations, `move_league_to_organization`, no
    platform-admin seats, and the dropped rule. Remove the sentence
    "Every league in an organization schedules its own games…" and the
    HINT `organization_league_requires_scheduled_games`.
  - **SchedulesGames**: who changes it now.
  - **PlayingField**: moving out of an automatic organization takes the
    fields along.
  - New **PlatformAdminPanel** entry: sign-in landing, nested routes,
    Players panel rules.
  - **Database** section: a note to apply migrations `20261205000000`–`…01`
    before deploying the web code.
  - Edge function deploy list: remove `create-league` if it's listed.

- [ ] **Step 1: Update CLAUDE.md.**
- [ ] **Step 2: Run** `pnpm test && pnpm type-check && pnpm lint`. Expected: all PASS. Report any failure with its output.
- [ ] **Step 3: Run CodeRabbit:**
  `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`.
  Fix the real findings and commit them.
- [ ] **Step 4: Commit** `docs: platform admin panel and every league in an organization`
- [ ] **Step 5: Push the branch** and check that CI's `database` job
  (pgTAP for Tasks 2-3) passes. Don't apply the migrations to prod without
  asking the user.
