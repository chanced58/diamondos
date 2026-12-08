# Roster Player Pro Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Platform admins can mark a team, league or organization plan as including Player Pro for every rostered player, with per-plan grace days after coverage ends.

**Architecture:** Coverage is computed live in SQL (`private.player_pro_covered_users`) and folded into one status function (`public.player_pro_status`) that `is_player_pro`, `getPlayerPro` and the admin Pro markers all read. An hourly `pg_cron` job stamps `player_pro_coverage.covered_until` so grace survives the end of coverage. Two new `subscriptions` columns travel through `set_subscription_plan` and the org plan move/merge functions.

**Tech Stack:** Supabase Postgres (plpgsql, pg_cron, pgTAP), Next.js 14 App Router server actions, zod in `@baseball/shared`, jest.

**Spec:** `docs/superpowers/specs/2026-12-07-roster-player-pro-design.md`

## Global Constraints

- New migrations: `20261215000000_roster_player_pro.sql` (coverage) and `20261215000001_plan_rules_player_pro.sql` (plan rules). Never edit earlier migrations.
- `subscriptions.includes_player_pro boolean not null default false`; `subscriptions.player_pro_grace_days smallint not null default 30`, check 0–365; `entity_type = 'player'` rows must have `includes_player_pro = false`.
- Shared constants in `packages/shared/src/utils/subscription-plan.ts`: `DEFAULT_PLAYER_PRO_GRACE_DAYS = 30`, `MAX_PLAYER_PRO_GRACE_DAYS = 365`.
- Coverage counts plans with `status in ('active','trial')` only; dates are ignored.
- Every new SQL function is `security definer`, `set search_path = ''`, `revoke ... from public, anon, authenticated`; public ones `grant execute ... to service_role`.
- Admin copy: checkbox **Includes Player Pro for every rostered player**, field **Grace days**; display suffix ` · Player Pro for rosters (N-day grace)`.
- Player badge copy: own → `Pro · Active`; roster → `Pro · Included with <name>`; grace → `Pro · Included until <date>` with note `From a former team's plan.`; none → `Free`.
- No raw colors / unthemed hues (web `no-raw-colors` test). Light must stay identical.
- pgTAP needs Docker, which isn't available locally: pgTAP files are verified by CI's `database` job. Do not run DDL against prod from this plan; applying the migrations is a separate, confirmed step before merge.
- Commit after each task (Conventional Commits, scope `billing` / `player-pro`), ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A player on two covered teams who leaves one stays `roster` (union), not `grace`. → test in Task 1.
2. A player with their own subscription and roster coverage reads `own`; when their own one is cancelled they read `roster`. → test in Task 1.
3. A team deactivated in its league (`league_members.is_active = false`) or a deactivated player record (`players.is_active = false`) with an active membership is not live-covered, but keeps earned grace. → tests in Task 1.
4. An admin enters grace days blank, negative or 400: a validation message, not a database error; unchecking the add-on keeps the stored grace days. → tests in Task 3.
5. A handle typed with capitals/spaces is normalized; a handle taken in another case is refused as taken. → tests in Task 5.

---

### Task 1: Coverage, status and the hourly stamp (database)

**Files:**
- Create: `supabase/migrations/20261215000000_roster_player_pro.sql`
- Create: `supabase/tests/database/roster-player-pro.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (new columns, table, `player_pro_status` / `is_player_pro` in Functions)

**Interfaces:**
- Produces:
  - columns `subscriptions.includes_player_pro`, `subscriptions.player_pro_grace_days` (Global Constraints).
  - table `public.player_pro_coverage(user_id uuid pk references auth.users(id) on delete cascade, covered_until timestamptz not null, updated_at timestamptz not null default now())`, RLS on, no policies.
  - `private.player_pro_covered_users(p_user_ids uuid[] default null) returns table(user_id uuid, grace_days smallint, source_type text, source_id uuid, source_name text)`; `source_type` in `'team'|'league'|'organization'`, `source_name` the team/league/organization name; `p_user_ids` null = everyone.
  - `public.player_pro_status(p_user_ids uuid[]) returns table(user_id uuid, is_pro boolean, source text, source_name text, grace_until timestamptz)`: one row per input id; `source` in `'own'|'roster'|'grace'|'none'` by that priority; `source_name` set for `roster` only (team before league before organization, then by name); `grace_until` set for `grace` only.
  - `public.is_player_pro(uid uuid)` redefined as `select is_pro from public.player_pro_status(array[uid])`.
  - `private.stamp_player_pro_coverage() returns integer` (users stamped).
  - cron job `stamp-player-pro-coverage`, `'7 * * * *'`, `select private.stamp_player_pro_coverage()`.

- [ ] **Step 1: Write `roster-player-pro.test.sql`** (pattern: `organization-plans.test.sql`, inside `BEGIN … ROLLBACK`). Fixtures: an organization with league L (team T1 active member, team T2 inactive member), a second team T3 outside any league; users U1…U8 with `players` rows (`user_id` set) and active `player_team_memberships`. Assertions (use `is()` on `player_pro_status(array[...])` columns):
  - team plan on T3 (`includes_player_pro`, active) → U on T3: `is_pro = true`, `source = 'roster'`, `source_name = 'T3 name'`.
  - league plan on L → U on T1 roster; U on T2 (inactive `league_members`) `none`.
  - organization plan → U on T1 `roster`.
  - plan `includes_player_pro = false`, or status `past_due` / `cancelled` → `none`.
  - membership `is_active = false`; `players.is_active = false`; `players.is_guest_only = true`; `players.user_id` null → not covered.
  - own active player subscription + roster coverage → `own`; cancel the own one → `roster` (Review Focus 2).
  - user on T1 and T3 (both covered), deactivate the T3 membership → still `roster` (Review Focus 1).
  - stamp: run `private.stamp_player_pro_coverage()` with grace 10 on the covering plan, deactivate the membership → `source = 'grace'`, `grace_until` between `now() + 9 days` and `now() + 11 days`, `is_player_pro(uid) = true` (Review Focus 3, for both `league_members` and `players.is_active`).
  - grace 0: stamp, then deactivate → `none`.
  - monotonic: stamp with grace 10, lower plan grace to 2, stamp again → `covered_until` unchanged.
  - two covering plans with grace 5 and 20 → stamped `covered_until ≈ now() + 20 days`.
  - `subscriptions` insert of a `player` row with `includes_player_pro = true` → `throws_ok '23514'`.
  - grace days 366 → `throws_ok '23514'`.
  - `has_function_privilege('authenticated', 'public.player_pro_status(uuid[])', 'execute')` is false.

- [ ] **Step 2: Write the migration.** Columns and checks; table; `player_pro_covered_users` (joins: subscriptions → teams directly / `league_members` where `is_active` / `leagues.organization_id` → `league_members` → `player_team_memberships` where `is_active` → `players` where `user_id is not null and is_active and not is_guest_only`); `player_pro_status`; replace `is_player_pro`; `stamp_player_pro_coverage` upserting `covered_until = greatest(existing, now() + make_interval(days => max(grace_days)))` per user and deleting rows whose `covered_until < now() - interval '30 days'`; schedule the job and add it to `admin_job_health` the way `collect-job-runs` is listed (read `admin_job_health` in `20261114000001_*.sql` and the latest redefinition, `grep -l admin_job_health supabase/migrations`, and redefine from the latest body); end with `select private.stamp_player_pro_coverage();`.

- [ ] **Step 3: Update `packages/database/src/types/supabase.ts`** by hand for the columns, `player_pro_coverage` and both public functions.

- [ ] **Step 4: Verify.** `pnpm --filter @baseball/database type-check` (or `pnpm type-check`) passes. pgTAP runs in CI (`database` job); re-read the test's `plan(N)` count against the assertions.

- [ ] **Step 5: Commit** `feat(player-pro): roster coverage, status and hourly grace stamp`.

### Task 2: Plan rules carry the add-on (database)

**Files:**
- Create: `supabase/migrations/20261215000001_plan_rules_player_pro.sql`
- Create: `supabase/tests/database/plan-rules-player-pro.test.sql`

**Interfaces:**
- Consumes: Task 1 columns.
- Produces: `set_subscription_plan` accepts `p_details` keys `includes_player_pro` (boolean) and `player_pro_grace_days` (integer); a JSON null sets the column default (`false` / `30`).

- [ ] **Step 1: Write the test.** Using `set_subscription_plan` and `move_league_to_organization` as `organization-plans.test.sql` does:
  - `set_subscription_plan('team', T, 'free', 'active', '{"includes_player_pro": true, "player_pro_grace_days": 45}')` → row has both values; a later call with `'{}'` leaves them; `'{"includes_player_pro": null}'` → `false`.
  - single-league org merge: org record with the flag (grace 40) and league record without (grace 30) → merged league record `includes_player_pro = true`, grace 40.
  - keep-inherited, each early return of `20261207000004`:
    1. org plan `free` + flag, league moves to an org with no plan → league gets its own record, tier `free`, flag true, org's grace.
    2. org plan `pro` + flag, joined org `pro` without flag → league record created/updated with the flag; tier untouched by the flag path.
    3. league's own open record `pro` without flag, org `pro` + flag → own record gains the flag, grace `greatest(own, org)`, tier unchanged.
  - joined org's open plan has the flag → league's record not changed for the flag.
  - (each verified also via `player_pro_status` for a rostered user of the league staying `roster`.)

- [ ] **Step 2: Write the migration.** Redefine from the latest bodies:
  - `private.write_plan_fields` (`20261207000001`): two more `case when p_details ? … then coalesce((p_details->>'…')::boolean, false) …` / `coalesce(…::smallint, 30)` lines.
  - `private.merge_single_league_organization_plan` (`20261207000001`): in the league update, `includes_player_pro = s.includes_player_pro or v_org.includes_player_pro`, `player_pro_grace_days = greatest(s.player_pro_grace_days, v_org.player_pro_grace_days)`; the "no league record" branch already moves the org row, columns included.
  - `private.keep_inherited_league_plan` (`20261207000004`): read the leaving org's open (active/trial) record of any tier. `tier_needed` = its tier ≠ free and the joined org doesn't already give ≥ that tier (existing rule); `flag_needed` = it includes Player Pro and the joined org's open plan doesn't. Return if neither. No own record → insert one: tier `v_from.tier` if `tier_needed` else `'free'`, status `v_from.status`, dates only if `tier_needed`, flag `flag_needed`, grace `v_from.player_pro_grace_days`, the existing note. Own record → apply the existing tier raise only if `tier_needed` (and the existing "own already ≥" check), and if `flag_needed` set the flag and `greatest` grace; append the note when anything changed. An own `past_due` record gains the flag but stays `past_due` (accepted edge; note it in the function comment).
  - Update each function's `comment on function`.

- [ ] **Step 3: Verify** as Task 1 Step 4.

- [ ] **Step 4: Commit** `feat(billing): plan writes, merges and league moves carry Player Pro`.

### Task 3: Plan input, records and admin plan controls (web)

**Files:**
- Modify: `packages/shared/src/utils/subscription-plan.ts` (constants; `PlanRecord` gains optional `includesPlayerPro?: boolean; playerProGraceDays?: number`)
- Modify: `packages/shared/src/validation/subscription-plan.ts` (`planDetailsSchema`: `includesPlayerPro: z.boolean().optional()`, `playerProGraceDays: z.number().int().min(0).max(MAX_PLAYER_PRO_GRACE_DAYS).optional()`, messages `Grace days must be a whole number from 0 to 365.`)
- Modify: `apps/web/src/lib/services/billing/plans.ts` (`DETAIL_COLUMNS` maps the two fields)
- Modify: `apps/web/src/lib/services/platform-admin/platform-admin-tree.ts` (`readOrganizationPlan`, `readLeaguePlan`, the league plans read: select and map the two columns)
- Modify: `apps/web/src/app/(app)/admin/organizations/[organizationId]/plan-draft.ts`, `plan-control.tsx`, `apps/web/src/app/(app)/admin/organizations/actions.ts` (`setPlanAction` input gains `includesPlayerPro: boolean; playerProGraceDays: number`, sent as `details`)
- Modify: `apps/web/src/app/(app)/admin/billing/{page.tsx,BillingClient.tsx,actions.ts}` (form fields for team/league/organization, hidden for player; `billingDetails` reads `includesPlayerPro` (checkbox `on`) and `playerProGraceDays` only for non-player entities; list marker `Player Pro`)
- Test: `packages/shared/src/validation/__tests__/subscription-plan.test.ts` (create or extend), `apps/web/src/lib/services/billing/__tests__/plans.test.ts`, `apps/web/src/app/(app)/admin/organizations/[organizationId]/__tests__/plan-draft.test.ts` (create or extend)

**Interfaces:**
- Consumes: Task 2 `p_details` keys.
- Produces: `planDraft(current: PlanRecord | null): { tier: string; status: string; includesPlayerPro: boolean; playerProGraceDays: number }` (defaults `false`, `30`); `planSummary(current: PlanRecord | null): string` in `plan-draft.ts` returning e.g. `Pro · Active · Player Pro for rosters (30-day grace)` / `Free (no plan)`.

- [ ] **Step 1: Write failing tests.**
  - schema: `playerProGraceDays` −1, 366, 2.5 rejected with the message; 0 and 365 accepted (Review Focus 4).
  - `plans.test.ts`: `setPlan` with `details: { includesPlayerPro: true, playerProGraceDays: 45 }` calls the RPC with `p_details` containing `includes_player_pro: true, player_pro_grace_days: 45`; omitting them omits the keys.
  - `planDraft` defaults; `planSummary` with and without the add-on.
  - Billing `billingDetails`: an unchecked box sends `includesPlayerPro: false` and still sends the typed grace days (Review Focus 4: unchecking keeps grace).
- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- subscription-plan` and `pnpm --filter web test -- plans plan-draft billing` → FAIL.
- [ ] **Step 3: Implement** the files above. `PlanControl` edit mode: the checkbox, and when checked a number input (`min 0`, `max 365`, label **Grace days**); a non-number grace shows the schema message via the action's error string.
- [ ] **Step 4: Run** the same tests → PASS; `pnpm type-check`.
- [ ] **Step 5: Commit** `feat(billing): admins include Player Pro on team, league and organization plans`.

### Task 4: One Pro status in the app and admin markers (web)

**Files:**
- Modify: `apps/web/src/lib/player-pro.ts`
- Create: `apps/web/src/lib/player-pro-status.ts` (no `server-only`; pure types and mapping)
- Modify: `apps/web/src/lib/services/platform-admin/platform-admin-tree.ts` (`readProUserIds` → RPC)
- Modify: `apps/web/src/app/(app)/admin/players/page.tsx` (Pro marker from the RPC)
- Test: `apps/web/src/lib/__tests__/player-pro-status.test.ts`

**Interfaces:**
- Consumes: Task 1 `player_pro_status`.
- Produces:
  - `type PlayerProSource = 'own' | 'roster' | 'grace' | 'none'`; `interface PlayerProState { isPro: boolean; source: PlayerProSource; sourceName: string | null; graceUntil: string | null }`; `toPlayerProState(row: StatusRow | undefined): PlayerProState` (missing row → `none`); `readPlayerProStates(db: SupabaseClient, userIds: string[]): Promise<Map<string, PlayerProState>>` (chunks of 200; throws on RPC error) — all in `player-pro-status.ts`.
  - `getPlayerPro(userId)` returns `PlayerProStatus = PlayerProState & { profile: PlayerProfile | null }`; on error logs and returns `none` (as today).

- [ ] **Step 1: Write failing tests** for `toPlayerProState` (each source; unknown source string → `none`) and `readPlayerProStates` with a mocked `db.rpc` (chunking at 200, error throws).
- [ ] **Step 2: Run** `pnpm --filter web test -- player-pro-status` → FAIL.
- [ ] **Step 3: Implement**; switch `getPlayerPro` to `readPlayerProStates(db, [userId])`; `readProUserIds` keeps its signature and filters `isPro`; the admin players page reads states for the listed profiles' user ids.
- [ ] **Step 4: Run** tests → PASS; `pnpm --filter web test -- platform-admin` and `pnpm type-check`.
- [ ] **Step 5: Commit** `refactor(player-pro): read Pro status from one database definition`.

### Task 5: Rostered players create their profile (web)

**Files:**
- Create: `apps/web/src/lib/player-handle.ts` (pure)
- Modify: `apps/web/src/app/auth/callback/route.ts` (use `normalizePlayerHandle`)
- Modify: `apps/web/src/app/(app)/players/me/{page.tsx,actions.ts}`; Create: `apps/web/src/app/(app)/players/me/CreateProfileForm.tsx`, `apps/web/src/app/(app)/players/me/pro-badge.ts`
- Modify: `apps/web/src/app/(app)/layout.tsx`, `apps/web/src/lib/services/me/load-me.ts` (self-heal gate), `apps/web/src/components/layout/Sidebar.tsx` only if the prop name changes
- Test: `apps/web/src/lib/__tests__/player-handle.test.ts`, `apps/web/src/app/(app)/players/me/__tests__/pro-badge.test.ts`, `apps/web/src/app/(app)/players/me/__tests__/create-profile.test.ts`

**Interfaces:**
- Consumes: Task 4 `getPlayerPro`, `PlayerProState`.
- Produces:
  - `normalizePlayerHandle(raw: string): string` (lowercase, strip `[^a-z0-9_-]`, no length cap) and `isValidPlayerHandle(handle: string): boolean` (`/^[a-z0-9_-]{3,32}$/`). The callback keeps its own 25-char cap and suffix fallback on top.
  - `proBadge(state: PlayerProState, formatDate: (iso: string) => string): { label: string; note: string | null }` with the Global Constraints copy.
  - `createPlayerProfileAction(formData: FormData): Promise<{ error?: string; success?: boolean }>`: not signed in → existing auth error; not Pro → `Creating a recruiting profile requires Player Pro.`; invalid → `Handles are 3–32 letters, numbers, - or _.`; profile exists → `You already have a profile.`; unique violation (23505) → `That handle is taken.`; inserts `{ user_id, handle, visibility: 'private' }` through `upsertProfile`/the same RLS client the other actions use, then `revalidatePath('/players/me')`.

- [ ] **Step 1: Write failing tests:** `normalizePlayerHandle('  Jake Smith_22! ')` → `'jakesmith_22'`; `isValidPlayerHandle` for `'ab'`, 33 chars, `'jake-s'`; `proBadge` for each source (grace uses the injected formatter); action tests with mocked `getPlayerPro` and db: non-Pro refused, `'Ab'` refused, 23505 → taken (Review Focus 5: `'JAKE'` when `'jake'` exists).
- [ ] **Step 2: Run** `pnpm --filter web test -- player-handle pro-badge create-profile` → FAIL.
- [ ] **Step 3: Implement.** `/players/me`: no profile and `isPro` → `CreateProfileForm` (handle field, prefilled from the user's name normalized); no profile and not Pro → existing `OnboardingPrompt`; badge from `proBadge` (grace note under it). Layout: compute `showMyProfile = hasPlayerProfile || (await isPlayerPro)` calling `getPlayerPro` only when there's no profile, pass it as the Sidebar's `hasPlayerProfile` prop (rename to `showMyProfile` if touching Sidebar). Self-heal: drop the `hasPlayerProfile` condition in `layout.tsx` and `load-me.ts` (`readHealingGates` keeps only `isPlatformAdmin`); `healMissingTeamMembership` already does nothing for a player-only account (no created team, no invitation), and delete the "Dual-role limitation" comment.
- [ ] **Step 4: Run** tests → PASS; `pnpm --filter web test -- self-heal load-me` and `pnpm type-check`.
- [ ] **Step 5: Commit** `feat(player-pro): rostered players create their recruiting profile`.

### Task 6: Docs, full checks, review

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: CLAUDE.md.** Add glossary **RosterPlayerPro** (coverage rules, sources, grace stamp, status function, profile creation, admin controls, known limits: grace can't be revoked early; up to an hour early start of grace). Add `stamp-player-pro-coverage` to **BackgroundJobs**. Add a Database note: apply `20261215000000`–`20261215000001` before deploying the web code that reads them. Point **PlayerPro** and **SubscriptionPlan** at RosterPlayerPro.
- [ ] **Step 2: Run** `pnpm lint`, `pnpm type-check`, `pnpm test`. Expected: all pass (report any pre-existing failures separately, with output).
- [ ] **Step 3: Commit** `docs: roster Player Pro`.
- [ ] **Step 4: CodeRabbit:** `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`; fix real findings, commit each fix.
