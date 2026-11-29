# Organizations Phase 1 (Foundation) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Organization owns leagues; its admins automatically administer every league in it, can add a league, and can reach each league on the web through a league switcher.

**Architecture:** New `organizations` / `organization_staff` tables and `leagues.organization_id`. Org admins get league authority through **materialized `league_staff` rows** kept by a database sync function and triggers, so every existing league check, `/me` `leagueRoles`, league channels and the mobile League admin list work unchanged. Web league pages stop guessing "the" league and resolve it through one helper (query param → remembered league → active team's league → first seat in a stable order).

**Tech Stack:** Supabase Postgres (migrations, RLS, pgTAP), Next.js 14 App Router server actions, services in `apps/web/src/lib/services/`, zod schemas in `@baseball/shared`, Expo mobile (one link only).

**Spec:** `docs/superpowers/specs/2026-11-29-organizations-multi-league-design.md` — sections "1. Organization and its staff" and "2. Reaching the right league on the web". This is phase 1 of 6; phases 2-6 (organization pages and visibility, player registry, age eligibility, season rollover, billing) each get their own plan, written after the phase before lands.

## Global Constraints

- Leagues with `organization_id IS NULL` behave exactly as today. No existing test should need to change except where a task names it.
- No WatermelonDB schema change. No change to scoring, lineups or `game_events`.
- `/api/m/v1` responses only gain optional fields; requests only gain optional inputs.
- A league in an organization must have `schedules_games = true` and no league-owned `opponent_teams` members.
- One organization role in v1: organization admin.
- Services use `(db, actorUserId, input: unknown) → ServiceResult`, validate with a zod schema from `packages/shared/src/validation/`, and log failures with ids (`[organizations] <action> failed organization=<id> actor=<id>`).
- Migrations only; never hand-edit the schema. **Production is the only database: do not apply a migration without Chance's explicit confirmation** (Task 10). pgTAP cannot run locally (no Docker); it runs in the CI `database` job — push the branch and read that job where a step says "run pgTAP".
- No raw hex or unthemed hues in `components/` or `app/(app)/`; no `dark:` variants. A new top-level `(app)` route goes in `THEMED_PATH_PREFIXES`.
- Conventional Commits; commit after each task. Run CodeRabbit after the feature (`~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`).
- Not in this phase (do not add): `organizations.default_age_cutoff_*`, `league_visibility`, `/o/[slug]`, `organization_players`, organization subscriptions.

## Review Focus

1. **A league manager who becomes an org admin, then stops being one** → ends up a league manager again, not removed and not left an admin. (Task 2 pgTAP)
2. **An org admin with several leagues, one not set up, and no team** → can still use the app; is not bounced to the setup wizard on every page. (Task 5 test)
3. **A remembered league the user has since lost access to** (stale `active-league-id` cookie, or a `?leagueId=` for someone else's league) → falls through to the next rule or to the dashboard; never an error page or a redirect loop. (Task 5 test)
4. **Detaching a league whose only admins came from the organization** → refused with a message saying to give the league its own admin first; nothing changes. (Task 2 pgTAP, Task 4 test)
5. **Creating an organization when the first admin's invitation email fails** → no organization, no staff row left behind. (Task 4 test)

## File Structure

| File | Responsibility |
|---|---|
| `supabase/migrations/20261129000000_organizations.sql` | Tables, `is_organization_admin`, RLS, slug trigger, last-org-admin guard, organization-league rule |
| `supabase/migrations/20261129000001_organization_league_seats.sql` | `league_staff.org_granted` / `direct_role`, seat sync function, triggers, seat guard |
| `supabase/tests/database/organizations.test.sql`, `organization-league-seats.test.sql` | pgTAP |
| `packages/database/src/types/supabase.ts` | New tables and columns (hand-added; full regenerate in Task 10) |
| `packages/shared/src/validation/organization.ts` | Input and response schemas |
| `packages/database/src/queries/organizations.ts` | Read helpers |
| `apps/web/src/lib/services/organizations/{authorize,organizations,organization-staff,platform-organizations}.ts` | Services |
| `apps/web/src/lib/league-admin/resolve-admin-league.ts` | The one league resolver (moved from `lib/league-games/`) |
| `apps/web/src/lib/league-admin/active-league-cookie.ts` | Read/write the remembered league |
| `apps/web/src/lib/league-tier.ts` | A league's own plan |
| `apps/web/src/components/layout/LeagueSwitcher.tsx` | Sidebar switcher |
| `apps/web/src/app/(app)/organization/[orgSlug]/{page.tsx,OrganizationOverviewClient.tsx,actions.ts}` | Org admin Overview |
| `apps/web/src/app/(app)/admin/organizations/**` | Platform admin: create, attach, detach |

---

### Task 1: Organizations schema

**Files:**
- Create: `supabase/migrations/20261129000000_organizations.sql`
- Create: `supabase/tests/database/organizations.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (add `organizations`, `organization_staff`, `leagues.organization_id`)

**Interfaces:**
- Produces:
  - `public.organizations(id uuid pk, name text not null, slug text not null unique, logo_url text, state_code char(2), created_by uuid not null → auth.users, created_at, updated_at)`; slug check `^[a-z0-9]+(-[a-z0-9]+)*$`; BEFORE INSERT slug autogen like `trg_set_league_slug` (`20260531000004_league_slug_autogen_and_check.sql`).
  - `public.organization_staff(id uuid pk, organization_id → organizations on delete cascade, user_id → auth.users on delete cascade, is_active boolean not null default true, joined_at timestamptz not null default now(), unique(organization_id, user_id))`.
  - `leagues.organization_id uuid null → organizations on delete restrict`, indexed.
  - `public.is_organization_admin(p_organization_id uuid, p_user_id uuid) returns boolean` — SECURITY DEFINER, `search_path = ''`, active `organization_staff` row.
  - Trigger `organization_staff_guard_last_admin` → P0001, HINT `last_organization_admin`, message `An organization must keep at least one admin.` (copy the shape of `guard_last_league_admin`, including the lock on the parent row and the cascade exemption).
  - Trigger `leagues_guard_organization_rules` BEFORE INSERT OR UPDATE OF `organization_id`, `schedules_games` on `leagues`: when `NEW.organization_id IS NOT NULL` and (`NEW.schedules_games` is false, or the league has an active `league_members` row with `opponent_team_id IS NOT NULL`) → P0001, HINT `organization_league_requires_scheduled_games`, message `A league in an organization schedules its own games with real teams.`
  - Trigger on `league_members` BEFORE INSERT OR UPDATE: an `opponent_team_id` member in a league with `organization_id` → same HINT.
- RLS (enable on both tables):
  - `organizations` SELECT: `is_organization_admin(id, auth.uid())` OR `is_platform_admin()` OR exists a league in it where `is_league_member(l.id, auth.uid()) or is_league_staff(l.id, auth.uid())`. UPDATE: org admin or platform admin. INSERT / DELETE: platform admin.
  - `organization_staff` SELECT: `is_organization_admin(organization_id, auth.uid())` OR `user_id = auth.uid()` OR platform admin. No write policies (service role only).

- [ ] **Step 1: Write the failing pgTAP test** `organizations.test.sql`, following the fixture style of `league-channel-membership.test.sql` (fixed uuids, `auth.users` inserted with the email provider). Assertions:

```sql
SELECT plan(12);
-- slug autogen and format
SELECT is((SELECT slug FROM organizations WHERE id = :org), 'boise-little-league', 'slug is generated from the name');
SELECT throws_ok($$INSERT INTO organizations (name, slug, created_by) VALUES ('X', 'Bad Slug', :admin)$$, '23514');
-- helper
SELECT is(is_organization_admin(:org, :admin), true,  'active staff is an org admin');
SELECT is(is_organization_admin(:org, :coach), false, 'a coach is not');
-- last admin guard
SELECT throws_ok($$DELETE FROM organization_staff WHERE organization_id = :org AND user_id = :admin$$, 'P0001', 'An organization must keep at least one admin.');
SELECT lives_ok($$DELETE FROM organizations WHERE id = :empty_org$$, 'deleting an organization with no leagues removes its staff');
-- organization league rule
SELECT throws_ok($$UPDATE leagues SET organization_id = :org WHERE id = :team_game_league$$, 'P0001', 'A league in an organization schedules its own games with real teams.');
SELECT lives_ok($$UPDATE leagues SET organization_id = :org WHERE id = :scheduled_league$$);
SELECT throws_ok($$UPDATE leagues SET schedules_games = false WHERE id = :scheduled_league$$, 'P0001');
SELECT throws_ok($$INSERT INTO league_members (league_id, opponent_team_id) VALUES (:scheduled_league, :opp_team)$$, 'P0001');
-- RLS (set local role authenticated; set request.jwt.claims sub)
SELECT is((SELECT count(*)::int FROM organizations), 1, 'org admin sees their organization');   -- as :admin
SELECT is((SELECT count(*)::int FROM organizations), 0, 'an unrelated user sees none');          -- as :stranger
```

- [ ] **Step 2: Write the migration** to the Interfaces block above. Revoke `is_organization_admin` from `PUBLIC, anon`; grant execute to `authenticated` (RLS calls it).
- [ ] **Step 3: Add the new tables and column to `supabase.ts`** by hand, matching the file's existing Row/Insert/Update/Relationships shape.
- [ ] **Step 4: Run** `pnpm type-check` → passes. Push and run pgTAP (CI `database` job) → 12 pass.
- [ ] **Step 5: Commit** `feat(db): organizations, organization staff and the organization-league rule`

---

### Task 2: Org admins' league seats

**Files:**
- Create: `supabase/migrations/20261129000001_organization_league_seats.sql`
- Create: `supabase/tests/database/organization-league-seats.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (`league_staff.org_granted`, `direct_role`)

**Interfaces:**
- Consumes: Task 1 tables.
- Produces:
  - `league_staff.org_granted boolean not null default false`, `league_staff.direct_role league_role null`.
  - `public.sync_organization_league_staff(p_league_id uuid) returns void` — SECURITY DEFINER, `search_path = ''`, service role only. Sets `set_config('app.org_seat_sync', 'on', true)` then, **grants before revocations** (so the last-league-admin guard never trips mid-sync):
    1. For each active `organization_staff` user of the league's organization with no `league_staff` row: insert `(role 'league_admin', is_active true, org_granted true, direct_role null)`.
    2. For each such user with a row where `org_granted = false`: `direct_role = CASE WHEN is_active THEN role END`, `role = 'league_admin'`, `is_active = true`, `org_granted = true`.
    3. For each `org_granted` row whose user is no longer an active admin of the league's organization (or the league has none): if `direct_role IS NOT NULL` → `role = direct_role, org_granted = false, direct_role = null`; else delete.
  - Triggers: AFTER INSERT/UPDATE/DELETE on `organization_staff` → sync every league of that organization; AFTER INSERT OR UPDATE OF `organization_id` on `leagues` → sync that league.
  - Trigger `league_staff_guard_org_granted` BEFORE DELETE OR UPDATE OF `role, is_active, org_granted, direct_role` on `league_staff`: when `OLD.org_granted` and `current_setting('app.org_seat_sync', true) IS DISTINCT FROM 'on'` and the league row still exists → P0001, HINT `org_granted_seat`, message `This seat comes from the organization and is managed there.`
  - `guard_last_league_admin` is unchanged (org-granted rows are `league_admin` rows, so it already counts them). A detach that would leave the league with no admin therefore raises its existing error (HINT `last_league_admin`).

- [ ] **Step 1: Write the failing pgTAP test.** Fixture: org O with admins A1, A2; scheduled leagues L1 (in O, own direct admin D, manager M) and L2 (not in O, direct admin D2). Assertions:

```sql
SELECT plan(14);
SELECT is(pg_temp.seat(:L1, :A1), 'league_admin/granted',  'org admin gets an admin seat in the organization''s league');
SELECT is(pg_temp.seat(:L2, :A1), NULL,                    'and none in a league outside it');
-- attach L2
UPDATE leagues SET organization_id = :O WHERE id = :L2;
SELECT is(pg_temp.seat(:L2, :A2), 'league_admin/granted',  'attaching a league seats every org admin');
-- existing manager becomes org admin, then stops (Review Focus 1)
INSERT INTO organization_staff (organization_id, user_id) VALUES (:O, :M);
SELECT is(pg_temp.seat(:L1, :M),  'league_admin/granted',  'a manager who becomes org admin is an admin');
SELECT is((SELECT direct_role::text FROM league_staff WHERE league_id = :L1 AND user_id = :M), 'league_manager', 'their own role is remembered');
DELETE FROM organization_staff WHERE organization_id = :O AND user_id = :M;
SELECT is(pg_temp.seat(:L1, :M),  'league_manager/direct',  'and they are a manager again afterwards');
SELECT is(pg_temp.seat(:L2, :M),  NULL,                     'with no seat left where they had none of their own');
-- deactivating the org seat revokes like deleting
UPDATE organization_staff SET is_active = false WHERE organization_id = :O AND user_id = :A2;
SELECT is(pg_temp.seat(:L1, :A2), NULL, 'deactivated org admin loses the seats');
-- guard
SELECT throws_ok($$DELETE FROM league_staff WHERE league_id = :L1 AND user_id = :A1$$, 'P0001', 'This seat comes from the organization and is managed there.');
SELECT throws_ok($$UPDATE league_staff SET role = 'league_manager' WHERE league_id = :L1 AND user_id = :A1$$, 'P0001');
-- detach
UPDATE leagues SET organization_id = NULL WHERE id = :L1;
SELECT is(pg_temp.seat(:L1, :A1), NULL,                    'detaching removes org-granted seats');
SELECT is(pg_temp.seat(:L1, :D),  'league_admin/direct',   'and leaves the league''s own admin');
-- detach with no admin of its own (Review Focus 4): L3 in O has only org-granted admins
SELECT throws_ok($$UPDATE leagues SET organization_id = NULL WHERE id = :L3$$, 'P0001', 'A league must keep at least one league admin.');
SELECT is(pg_temp.seat(:L3, :A1), 'league_admin/granted',  'the refused detach changed nothing');
```
`pg_temp.seat(league, user)` returns `role || '/' || CASE WHEN org_granted THEN 'granted' ELSE 'direct' END` for the active row, else NULL.

- [ ] **Step 2: Write the migration.** End it with a one-time `SELECT sync_organization_league_staff(id) FROM leagues WHERE organization_id IS NOT NULL` (no rows today; keeps the file re-runnable).
- [ ] **Step 3: Add the two columns to `supabase.ts`.**
- [ ] **Step 4: Run** `pnpm type-check`; push and run pgTAP → 14 pass, and `league-channel-membership.test.sql` still passes (seat inserts fire the existing channel triggers).
- [ ] **Step 5: Commit** `feat(db): organization admins hold a derived admin seat in each of its leagues`

---

### Task 3: Shared schemas and read helpers

**Files:**
- Create: `packages/shared/src/validation/organization.ts`, `packages/shared/src/validation/__tests__/organization.test.ts`
- Modify: `packages/shared/src/validation/mobile-me.ts`, the shared validation barrel (wherever `league-admin.ts` is exported)
- Create: `packages/database/src/queries/organizations.ts`; export from the package index
- Modify: `packages/database/src/queries/leagues.ts`

**Interfaces — Produces:**
```ts
// @baseball/shared
organizationIdInputSchema            // { organizationId: uuid }
createOrganizationInputSchema        // { name: 2-80 chars, stateCode?: 2 letters, adminEmail: email (lowercased), adminFirstName?: string, adminLastName?: string }
updateOrganizationInputSchema        // { organizationId, name, stateCode?: string|null, logoUrl?: http(s) url|null }
createOrganizationLeagueInputSchema  // { organizationId, name: 2-80 chars }
addOrganizationAdminInputSchema      // { organizationId, email, firstName?, lastName? }
removeOrganizationAdminInputSchema   // { organizationId, staffId: uuid }
attachLeagueInputSchema              // { organizationId, leagueId }
detachLeagueInputSchema              // { leagueId }
meOrganizationRoleSchema             // { organizationId, organizationName, organizationSlug }
type OrganizationOverview = {
  organization: { id: string; name: string; slug: string; logoUrl: string | null; stateCode: string | null };
  leagues: Array<{ id: string; name: string; slug: string | null; leagueType: string | null; currentSeason: string | null; setupCompleted: boolean; teamCount: number }>;
  admins: Array<{ staffId: string; userId: string; name: string; email: string | null; isSelf: boolean }>;
};
// meResponseSchema gains: organizationRoles: z.array(meOrganizationRoleSchema).optional()
// LeagueStaffMember (validation/league-admin.ts) gains: orgGranted?: boolean

// @baseball/database
getOrganizationBySlug(client, slug): Promise<OrganizationRow | null>
getOrganizationsForUser(client, userId): Promise<Array<{ id; name; slug }>>          // active organization_staff, ordered by name
getLeaguesForOrganization(client, organizationId): Promise<LeagueSummary[]>           // ordered by name
getLeagueSeatsForUser(client, userId): Promise<Array<LeagueSummary & {
  role: 'league_admin' | 'league_manager'; organization_id: string | null; organization_name: string | null;
  league_type: string | null; level: string | null; current_season: string | null }>> // active seats, ordered by organization name (nulls last), league name, id
```
`getLeagueForStaff` stays (it has other callers) but is reimplemented as `(await getLeagueSeatsForUser(client, userId))[0] ?? null`, so "first seat" is now stable.

- [ ] **Step 1: Write failing tests** in `organization.test.ts`:
```ts
it('lowercases and trims the admin email', () =>
  expect(createOrganizationInputSchema.parse({ name: 'Boise Little League', adminEmail: ' Pat@Example.COM ' }).adminEmail).toBe('pat@example.com'));
it('rejects a one-letter name', () =>
  expect(createOrganizationLeagueInputSchema.safeParse({ organizationId: UUID, name: 'A' }).success).toBe(false));
it('rejects a javascript: logo url', () =>
  expect(updateOrganizationInputSchema.safeParse({ organizationId: UUID, name: 'Org', logoUrl: 'javascript:alert(1)' }).success).toBe(false));
it('parses a /me payload without organizationRoles (older web)', () =>
  expect(meResponseSchema.parse(ME_WITHOUT_ORG_ROLES).organizationRoles).toBeUndefined());
it('parses a /me payload with organizationRoles', () =>
  expect(meResponseSchema.parse({ ...ME_WITHOUT_ORG_ROLES, organizationRoles: [{ organizationId: UUID, organizationName: 'Boise LL', organizationSlug: 'boise-ll' }] }).organizationRoles).toHaveLength(1));
```
- [ ] **Step 2: Run** `cd packages/shared && npx jest src/validation/__tests__/organization.test.ts` → FAIL (module not found).
- [ ] **Step 3: Implement** the schemas and query helpers.
- [ ] **Step 4: Run** the same jest command → PASS; `pnpm type-check` → passes.
- [ ] **Step 5: Commit** `feat(shared): organization schemas and read helpers`

---

### Task 4: Organization services

**Files:**
- Create: `apps/web/src/lib/services/organizations/authorize.ts`, `organizations.ts`, `organization-staff.ts`, `platform-organizations.ts`
- Create: `apps/web/src/lib/services/organizations/__tests__/{organizations,organization-staff,platform-organizations}.test.ts` (mock the db as `league-admin/__tests__/league-staff.test.ts` does)
- Modify: `apps/web/src/lib/services/league-admin/league-staff.ts`, `league-managed-teams.ts` and their tests

**Interfaces:**
- Consumes: Task 3 schemas and helpers; `resolveAppOrigin` (`lib/auth/app-url.ts`); the invite steps in `app/(app)/admin/leagues/create/actions.ts:71-108` (existing profile by email, else `auth.admin.inviteUserByEmail` + `user_profiles` upsert).
- Produces:
```ts
// authorize.ts
authorizeOrganizationAdmin(db, actorUserId, organizationId): Promise<ServiceResult<{ organization: { id: string; name: string; slug: string } }>>
  // no active seat → not_found 'Organization not found.'
authorizePlatformAdmin(db, actorUserId): Promise<ServiceResult<true>>   // user_profiles.is_platform_admin, else forbidden 'Platform admin access required.'

// organizations.ts (org admins)
loadOrganizationOverview(db, actor, input): Promise<ServiceResult<OrganizationOverview>>      // input may be { organizationId } — the page resolves slug → id first
updateOrganization(db, actor, input): Promise<ServiceResult<{ organizationId: string }>>
createOrganizationLeague(db, actor, input): Promise<ServiceResult<{ leagueId: string }>>
  // inserts leagues { name, organization_id, schedules_games: true, state_code: organization's, created_by: actor },
  // then the 'League Announcements' announcement channel as createLeagueAction does; on channel failure deletes the league.
  // Seats come from the Task 2 trigger — do not insert league_staff.

// organization-staff.ts (org admins)
addOrganizationAdmin(db, actor, input): Promise<ServiceResult<{ staffId: string; invited: boolean }>>
  // existing account by email → seat (reactivate an inactive one); no account → invite, then seat; already active → conflict 'They are already an organization admin.'
removeOrganizationAdmin(db, actor, input): Promise<ServiceResult<{ staffId: string }>>
  // own seat → forbidden 'You can’t remove yourself.'; HINT last_organization_admin → conflict with the trigger's message

// platform-organizations.ts (platform admins)
createOrganization(db, actor, input): Promise<ServiceResult<{ organizationId: string; slug: string }>>
  // insert organization → resolve or invite first admin → insert organization_staff; any failure after the insert deletes the organization
listOrganizations(db, actor): Promise<ServiceResult<Array<{ id; name; slug; leagueCount: number; adminCount: number }>>>
attachLeague(db, actor, input): Promise<ServiceResult<{ leagueId: string }>>
  // HINT organization_league_requires_scheduled_games → conflict 'This league has to schedule its own games with real teams before it can join an organization.'
  // already in another organization → conflict 'This league is already in an organization.'
detachLeague(db, actor, input): Promise<ServiceResult<{ leagueId: string }>>
  // HINT last_league_admin → conflict 'Give the league its own league admin before removing it from the organization.'
```
- Changes to existing services:
  - `removeLeagueStaff`: a seat with `org_granted` → `conflict`, `'This person is an organization admin. Remove them from the organization instead.'` (check before deleting; also map HINT `org_granted_seat`). `loadLeagueStaff` returns `orgGranted` on each member.
  - `setLeagueSchedulesGames`: HINT `organization_league_requires_scheduled_games` → `conflict`, `'A league in an organization always schedules its own games.'`

- [ ] **Step 1: Write failing tests.** Names and assertions:
```ts
// platform-organizations.test.ts
it('refuses a non-platform-admin', …            expect(result).toMatchObject({ ok: false, code: 'forbidden' }))
it('creates the organization and seats an existing account without inviting', … expect(inviteUserByEmail).not.toHaveBeenCalled())
it('deletes the organization when the invitation fails', …   // Review Focus 5
   expect(result).toMatchObject({ ok: false, code: 'failed' }); expect(deletedFrom('organizations')).toEqual([ORG_ID]); expect(insertedInto('organization_staff')).toEqual([]))
it('answers conflict when the league does not schedule its own games', … error.hint = 'organization_league_requires_scheduled_games' → code 'conflict')
it('answers conflict when detaching would leave the league without an admin', … error.hint = 'last_league_admin' →   // Review Focus 4
   expect(result).toEqual({ ok: false, code: 'conflict', error: 'Give the league its own league admin before removing it from the organization.' }))
// organizations.test.ts
it('answers not_found to someone who is not an org admin', …)
it('creates a league that schedules games and inserts no league_staff row', … expect(inserted('leagues')[0]).toMatchObject({ organization_id: ORG_ID, schedules_games: true }); expect(insertedInto('league_staff')).toEqual([]))
it('removes the league when its announcement channel cannot be created', …)
// organization-staff.test.ts
it('reactivates an inactive seat instead of inserting a second', …)
it('refuses removing your own seat', … code 'forbidden')
it('maps the last-admin guard to conflict', … hint 'last_organization_admin' → code 'conflict')
// league-staff.test.ts (add)
it('refuses removing an organization-granted seat', … code 'conflict'; expect(deletedFrom('league_staff')).toEqual([]))
it('marks organization-granted members', … expect(data.staff[0].orgGranted).toBe(true))
// league-managed-teams.test.ts (add)
it('maps the organization rule to conflict when turning scheduled games off', …)
```
- [ ] **Step 2: Run** `cd apps/web && npx jest src/lib/services/organizations src/lib/services/league-admin` → new tests FAIL.
- [ ] **Step 3: Implement** the four service files and the two changes. Extract the "existing profile or invite" steps into one helper in `organization-staff.ts`, used by `createOrganization` too.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `feat(organizations): services for organization admins and platform admins`

---

### Task 5: One league resolver for the web

**Files:**
- Create: `apps/web/src/lib/league-admin/resolve-admin-league.ts` (move from `lib/league-games/resolve-admin-league.ts`; update its two importers), `active-league-cookie.ts`, `__tests__/resolve-admin-league.test.ts`
- Modify: `app/(app)/league/admin/page.tsx`, `players/page.tsx`, `players/[playerId]/page.tsx`, `import/page.tsx`, `opponent-teams/[opponentTeamId]/page.tsx`, `league/setup/page.tsx`, `league/setup/actions.ts`, `app/(app)/layout.tsx`

**Interfaces:**
- Consumes: `getLeagueSeatsForUser` (Task 3).
- Produces:
```ts
export const ACTIVE_LEAGUE_COOKIE = 'active-league-id';
readActiveLeagueId(): string | null                    // next/headers cookies()
setActiveLeagueAction(leagueId: string): Promise<void> // 'use server'; sets the cookie (httpOnly, sameSite lax, 1 year) only when the user holds a seat in that league

type LeagueSeat = Awaited<ReturnType<typeof getLeagueSeatsForUser>>[number];
export interface AdminLeague { id: string; name: string; isLeagueAdmin: boolean; seat: LeagueSeat }

/** Pure: which seat a page works on. */
pickLeagueSeat(seats: LeagueSeat[], hints: { requestedLeagueId?: string | null; rememberedLeagueId?: string | null; activeTeamLeagueId?: string | null }): LeagueSeat | null
  // order: requested → remembered → active team's league → seats[0]; a hint that matches no seat is skipped, not an error

/** Pure: whether the app layout sends the user to the setup wizard. */
shouldRedirectToSetup(input: { hasActiveTeam: boolean; seats: LeagueSeat[] }): string | null
  // returns '/league/setup?leagueId=<id>' only when !hasActiveTeam && seats.length === 1 && !seats[0].setup_completed_at; else null

resolveAdminLeague(supabase, db, userId, requestedLeagueId?): Promise<AdminLeague | null>  // same signature as today; now uses pickLeagueSeat
```
- Page changes: every page listed reads `searchParams.leagueId` and calls `resolveAdminLeague`; none calls `getLeagueForStaff` or `getActiveLeague` to choose the league any more. `/league/admin` redirects an un-set-up league to `/league/setup?leagueId=<id>`. `/league/setup` resolves with `?leagueId=` and renders the wizard for that league. `completeLeagueSetupAction` uses league-managed teams when `leagueType === 'adult'` **or** the league has `organization_id` (9 stat innings stays adult-only). `layout.tsx` uses `getLeagueSeatsForUser` + `shouldRedirectToSetup`, and takes the sidebar league from `pickLeagueSeat` when the active team has no league.

- [ ] **Step 1: Write failing tests** (`resolve-admin-league.test.ts`):
```ts
it('prefers the requested league over the remembered one', …)
it('skips a requested league the user has no seat in', …            // Review Focus 3
   expect(pickLeagueSeat([A, B], { requestedLeagueId: 'someone-elses' })).toBe(A))
it('skips a remembered league the user has lost', …                 // Review Focus 3
   expect(pickLeagueSeat([B], { rememberedLeagueId: A.id })).toBe(B))
it('uses the active team\'s league before the first seat', …)
it('returns null with no seats', …)
it('sends a sole un-set-up league to the wizard', …
   expect(shouldRedirectToSetup({ hasActiveTeam: false, seats: [UNSET] })).toBe(`/league/setup?leagueId=${UNSET.id}`))
it('does not redirect someone with several leagues, one not set up', …   // Review Focus 2
   expect(shouldRedirectToSetup({ hasActiveTeam: false, seats: [SET, UNSET] })).toBeNull())
it('does not redirect someone with a team', …)
```
- [ ] **Step 2: Run** `cd apps/web && npx jest src/lib/league-admin` → FAIL.
- [ ] **Step 3: Implement** the helpers, then change the pages, the wizard and the layout as described.
- [ ] **Step 4: Run** `cd apps/web && npx jest src/lib/league-admin src/lib/league-games` and `pnpm type-check` → PASS. `grep -rn "getLeagueForStaff" apps/web/src/app` → no matches.
- [ ] **Step 5: Commit** `feat(league-admin): resolve the league explicitly on every league page`

---

### Task 6: League switcher and league navigation from the league's plan

**Files:**
- Create: `apps/web/src/lib/league-tier.ts`, `apps/web/src/lib/__tests__/league-tier.test.ts`, `apps/web/src/components/layout/LeagueSwitcher.tsx`
- Modify: `apps/web/src/components/layout/Sidebar.tsx`, `apps/web/src/app/(app)/layout.tsx`

**Interfaces:**
- Consumes: `setActiveLeagueAction`, `pickLeagueSeat`, `getLeagueSeatsForUser`, `getOrganizationsForUser`.
- Produces:
```ts
resolveLeagueTier(db, leagueId): Promise<SubscriptionTier>   // the league's own subscription via getSubscriptionForLeague, else FREE (the organization's is added in the billing phase)
canShowLeagueNav(teamTier: SubscriptionTier | undefined, leagueTier: SubscriptionTier | undefined): boolean
  // true when either has Feature.LEAGUE_MANAGEMENT — a team on its own Pro plan keeps the links it has today
// Sidebar props gain: leagueTier?: SubscriptionTier; leagueOptions?: Array<{ id: string; name: string; organizationName: string | null }>;
//                     organizations?: Array<{ name: string; slug: string }>
```
- Sidebar: `canLeague = canShowLeagueNav(subscriptionTier, leagueTier)`. `LeagueSwitcher` renders above the league links when `leagueOptions.length > 1`: a `<select>` (label "League") with options grouped by `organizationName` (`<optgroup>`; standalone leagues under "Other leagues"); choosing one calls `setActiveLeagueAction(id)` then `router.refresh()`. One "Organization" link per entry in `organizations` → `/organization/<slug>`.

- [ ] **Step 1: Write failing tests** (`league-tier.test.ts`):
```ts
it('shows league links for league staff with no team when the league is on Pro', () => expect(canShowLeagueNav(undefined, SubscriptionTier.PRO)).toBe(true));
it('keeps league links for a Pro team in a league with no plan', () => expect(canShowLeagueNav(SubscriptionTier.PRO, SubscriptionTier.FREE)).toBe(true));
it('hides them when neither plan has league management', () => expect(canShowLeagueNav(SubscriptionTier.STARTER, SubscriptionTier.FREE)).toBe(false));
it('falls back to free when the subscription read throws', async () => expect(await resolveLeagueTier(throwingDb, LEAGUE_ID)).toBe(SubscriptionTier.FREE));
```
- [ ] **Step 2: Run** `cd apps/web && npx jest src/lib/__tests__/league-tier.test.ts` → FAIL.
- [ ] **Step 3: Implement** `league-tier.ts`, the switcher, and the Sidebar and layout changes. Themed classes only.
- [ ] **Step 4: Run** the jest command, `cd apps/web && npx jest src/__tests__/no-raw-colors.test.ts`, `pnpm lint` → PASS.
- [ ] **Step 5: Commit** `feat(web): league switcher; league links follow the league's plan`

---

### Task 7: Organization Overview page

**Files:**
- Create: `apps/web/src/app/(app)/organization/[orgSlug]/page.tsx`, `OrganizationOverviewClient.tsx`, `actions.ts`
- Modify: `apps/web/src/lib/theme/themed-paths.ts` (add `'/organization'`, alphabetical)

**Interfaces:**
- Consumes: `getOrganizationBySlug`, `loadOrganizationOverview`, `updateOrganization`, `createOrganizationLeague`, `addOrganizationAdmin`, `removeOrganizationAdmin`, `setActiveLeagueAction`.
- Produces: server actions, each a thin wrapper returning `{ error?: string }`: `updateOrganizationAction`, `addOrganizationAdminAction`, `removeOrganizationAdminAction`, and `createOrganizationLeagueAction` (on success: `setActiveLeagueAction(leagueId)` then `redirect('/league/setup?leagueId=' + leagueId)`).
- Page: `notFound()` when the slug is unknown or the service answers `not_found`. Sections, in order: organization name / state / logo URL (editable); **Leagues** (name, type, current season, team count, "Finish setup" for `setupCompleted === false` → `/league/setup?leagueId=`, otherwise "Open" → sets the active league and goes to `/league/admin`; **Add league** takes a name); **Organization admins** (name, email, Remove — hidden on the viewer's own row; **Add admin** takes email, first and last name; show "Invitation sent" when `invited`).

- [ ] **Step 1: Run** `cd apps/web && npx jest src/__tests__ -t "themed"` → the disk-walk test FAILS once the folder exists without the prefix (create the folder with `page.tsx` first to see it fail).
- [ ] **Step 2: Add `'/organization'` to `THEMED_PATH_PREFIXES`** and build the page, client component and actions.
- [ ] **Step 3: Run** `cd apps/web && npx jest src/__tests__` (themed-path and no-raw-colors tests), `pnpm type-check`, `pnpm lint` → PASS.
- [ ] **Step 4: Commit** `feat(web): organization overview for organization admins`

---

### Task 8: Platform admin — create organizations, attach and detach leagues

**Files:**
- Create: `apps/web/src/app/(app)/admin/organizations/page.tsx`, `create/page.tsx`, `[organizationId]/page.tsx`, `actions.ts`
- Modify: `apps/web/src/app/(app)/admin/page.tsx` (add an "Organizations" entry beside Leagues)

**Interfaces:**
- Consumes: `listOrganizations`, `createOrganization`, `attachLeague`, `detachLeague`, `getLeaguesForOrganization`.
- Produces: `createOrganizationAction(prevState, formData)` (string error, or redirect to `/admin/organizations/<id>` — same shape as `createLeagueAction`), `attachLeagueAction`, `detachLeagueAction` (`{ error?: string }`).
- `[organizationId]/page.tsx`: the organization's leagues with **Remove from organization**, and an **Add existing league** picker listing leagues with `organization_id IS NULL`; the service's conflict messages are shown as-is.

- [ ] **Step 1: Build** the three pages and actions following `admin/leagues/**`.
- [ ] **Step 2: Run** `pnpm type-check`, `pnpm lint`, `cd apps/web && npx jest src/__tests__` → PASS.
- [ ] **Step 3: Commit** `feat(admin): platform admins create organizations and attach leagues`

---

### Task 9: `/me` organization roles, mobile link, staff screens

**Files:**
- Modify: `apps/web/src/lib/services/me/load-me.ts` and its test
- Modify: `apps/mobile/src/providers/RoleProvider.tsx`, `apps/mobile/app/(tabs)/more/index.tsx`, `apps/mobile/app/(tabs)/more/league-admin/[leagueId]/staff.tsx`
- Modify: the web League Staff card in `apps/web/src/app/(app)/league/admin/LeagueAdminClient.tsx`

**Interfaces:**
- Consumes: `getOrganizationsForUser`, `meOrganizationRoleSchema`, `LeagueStaffMember.orgGranted`.
- Produces: `loadMe` returns `organizationRoles` (empty array when none; a failed read logs a warning and returns `[]`, like `readLeagueRoles`). RoleProvider exposes `organizationRoles: MeOrganizationRole[]` (default `[]`, including from a cached payload that lacks it).
- UI: More shows one row per organization, "<name> · opens on the web", opening `${EXPO_PUBLIC_API_BASE_URL}/organization/<slug>` with `Linking.openURL`. Both staff screens show an "Organization admin" tag and no Remove on members with `orgGranted`.

- [ ] **Step 1: Write failing tests** in the existing `load-me` test:
```ts
it('returns the organizations the user administers', … expect(result.data.organizationRoles).toEqual([{ organizationId: ORG_ID, organizationName: 'Boise Little League', organizationSlug: 'boise-little-league' }]))
it('returns an empty list when the organization read fails', … expect(result.data.organizationRoles).toEqual([]))
```
- [ ] **Step 2: Run** `cd apps/web && npx jest src/lib/services/me` → FAIL.
- [ ] **Step 3: Implement** the service change, then the mobile and web UI changes.
- [ ] **Step 4: Run** `cd apps/web && npx jest src/lib/services/me`, `cd apps/mobile && npx jest src/__tests__/no-raw-colors.test.ts`, `pnpm type-check` → PASS.
- [ ] **Step 5: Commit** `feat(me): organization roles; organization admins shown on league staff`

---

### Task 10: Documentation, review, and applying the migrations

**Files:**
- Modify: `CLAUDE.md` (glossary)

- [ ] **Step 1: Add an `Organization` glossary entry** covering: the tables; that org admins hold derived `league_staff` seats (`org_granted`, `direct_role`, `sync_organization_league_staff`, never inserted by app code); the organization-league rule (`schedules_games`, real teams); `resolveAdminLeague` / `pickLeagueSeat` / the `active-league-id` cookie as the only way a web page chooses a league; `canShowLeagueNav`; the services in `lib/services/organizations/`; `/me` `organizationRoles`. Add `/organization` to the theming bullet's examples only if it lists routes.
- [ ] **Step 2: Run** `pnpm test`, `pnpm type-check`, `pnpm lint`, `pnpm format:check` → all pass.
- [ ] **Step 3: Run CodeRabbit** (`~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`) and fix what it finds.
- [ ] **Step 4: Commit** `docs: organization glossary entry`
- [ ] **Step 5: STOP and ask Chance** to confirm applying `20261129000000` and `20261129000001` to production. After a yes: apply both through the Supabase MCP `apply_migration`, reconcile `schema_migrations.version` to the file timestamps, regenerate `packages/database/src/types/supabase.ts` with `generate_typescript_types` (this also picks up the custom-domain and schedule-engine tables the file is missing), run `pnpm type-check`, and commit `chore(db): regenerate database types`.
