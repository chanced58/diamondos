# Plan Features, Overrides and Admin Plan Search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the tier → feature map and per-entity feature overrides into the database, make Player Pro a feature that tiers and overrides govern, switch every feature check to the database resolver, and give platform admins a Plans & features matrix, a customer search, and a per-entity features page.

**Architecture:** Three migrations add the catalog, tier map, overrides and audit tables, one SQL resolver (`resolve_entity_features`) that every reader uses, Player Pro coverage rebuilt on it, and an admin search function. The web reads effective features once per request through `lib/features/effective-features.ts` (falling back to the code defaults on a read failure); services under `lib/services/plan-features/` back three new platform admin pages.

**Tech Stack:** Postgres (Supabase migrations, pgTAP), Next.js 14 App Router (server components + server actions), TypeScript, zod, jest, Deno edge function.

**Spec:** `docs/superpowers/specs/2026-12-10-plan-features-and-overrides-design.md`

## Global Constraints

- New tables: RLS on, **no policies** (service role only). New functions: `security definer`, `set search_path = ''`, `revoke execute … from public, anon, authenticated`, `grant execute … to service_role`.
- Migration files sort after `20261220000000`: `20261221000000_plan_features.sql`, `20261221000001_player_pro_feature.sql`, `20261221000002_admin_search_entities.sql`.
- Seeds reproduce today's behavior exactly: Starter = the 12 `STARTER_FEATURES`, Pro = those + the 5 Pro-only; **`player_pro` is in no tier**. `enterprise` is never stored and reads as `pro`.
- A plan counts while `status in ('active','trial')`. Tier order `free < starter < pro` (enterprise → pro).
- Override chain: team → its **active** `league_members` leagues → those leagues' organizations; league → its organization; organization → itself. The most specific level holding any override decides; within one level, **on wins** (`bool_or(enabled)`).
- Team tier: own open team plan, else the **highest** tier among its active leagues (league tier = higher of own and organization's; organization tier = own, raised to its league's when it has exactly one league).
- Player overrides (`entity_type = 'player'`, `entity_id` = user id) only for `scope = 'user'` features (today only `player_pro`); others refused with HINT `feature_not_user_scoped`.
- Player Pro grace: only **plan** coverage (add-on or tier) earns grace (covering plan's `player_pro_grace_days`, largest wins); override coverage never does; player force-off ends Pro immediately.
- Read failure: log with `reportError` area `features.resolve` and fall back to `resolveTeamTier` / `resolveLeagueTier` / `resolveOrganizationTier` + `DEFAULT_TIER_FEATURES` (never to Free for a paying team).
- Stale override edit answers `conflict` with the existing `STALE_EDIT_MESSAGE`.
- Web only; `/api/m/v1/me` keeps its shape (`meResponseSchema` already drops unknown features).
- Theme rules: no raw hex / unthemed hues in `components/` or `app/` pages (`no-raw-colors` test); Light stays pixel-identical.
- Conventional Commits; end commit messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- pgTAP runs only in CI (`database` job: `supabase test db`); locally there is no Docker. Jest runs locally: `pnpm --filter web test -- <path>`, `pnpm --filter @baseball/shared test -- <path>`.

## Review Focus

1. **Admin search text with `%`, `_`, `\`, `,` or `)`** — matched literally, never as a wildcard or a broken PostgREST filter. Pinned in Task 4 (pgTAP) and Task 9 (service test).
2. **Removing a feature from a tier** — the confirm count leaves out entities whose override keeps the feature on, and a removal of `player_pro` says grace continues. Pinned in Task 9.
3. **A deleted team, league, organization or user** — its overrides go with it; nothing dangles in search or the matrix count. Pinned in Task 2.
4. **The resolver RPC fails** (timeout, migration not applied yet) — a Pro team still gets Pro features. Pinned in Task 5.
5. **A team whose league membership is inactive** — inherits neither that league's tier nor its overrides. Pinned in Task 2.

---

### Task 1: Shared feature catalog and schemas

**Files:**
- Modify: `packages/shared/src/constants/tiers.ts`
- Create: `packages/shared/src/constants/feature-catalog.ts`
- Create: `packages/shared/src/validation/plan-features.ts`
- Modify: `packages/shared/src/constants/index.ts`, `packages/shared/src/validation/index.ts` (exports)
- Test: `packages/shared/src/constants/__tests__/feature-catalog.test.ts`, `packages/shared/src/validation/__tests__/plan-features.test.ts`

**Interfaces:**
- Produces:
  - `Feature.PLAYER_PRO = 'player_pro'`
  - `DEFAULT_TIER_FEATURES: Readonly<Record<SubscriptionTier, ReadonlySet<Feature>>>` (today's map renamed and exported; `hasFeature(tier, feature)` keeps working off it)
  - `type FeatureCategory = 'scoring' | 'stats' | 'roster' | 'communication' | 'compliance' | 'league' | 'player'`
  - `type FeatureScope = 'team' | 'user'`
  - `interface FeatureCatalogEntry { key: Feature; label: string; category: FeatureCategory; scope: FeatureScope; description: string; sortOrder: number }`
  - `FEATURE_CATALOG: readonly FeatureCatalogEntry[]` (18 entries, one per `Feature`)
  - `type OverrideEntityType = 'player' | 'team' | 'league' | 'organization'`; `OVERRIDE_ENTITY_TYPES`
  - `type SearchEntityType = 'player' | 'coach' | 'team' | 'league' | 'organization'`; `SEARCH_ENTITY_TYPES`
  - zod: `setTierFeatureInputSchema` `{ tier: 'free'|'starter'|'pro', feature: Feature, included: boolean }`; `setFeatureOverrideInputSchema` `{ entityType: OverrideEntityType, entityId: uuid, feature: Feature, state: 'follow'|'on'|'off', note?: string ≤ 500 (trimmed, '' → undefined), expectedUpdatedAt?: string (ISO) }`; `searchCustomersInputSchema` `{ query: string trimmed 2–100, types?: SearchEntityType[] (default all), page: int ≥ 0 default 0 }`; `entityRefSchema` `{ entityType: OverrideEntityType, entityId: uuid }`

- [ ] **Step 1: Write the failing tests**

```ts
// feature-catalog.test.ts
it('should have exactly one catalog entry per Feature', () => {
  expect(FEATURE_CATALOG.map((e) => e.key).sort()).toEqual(Object.values(Feature).sort());
});
it('should mark only player_pro as user-scoped', () => {
  expect(FEATURE_CATALOG.filter((e) => e.scope === 'user').map((e) => e.key)).toEqual([Feature.PLAYER_PRO]);
});
it('should keep the default tier map identical to the pre-database map', () => {
  expect([...DEFAULT_TIER_FEATURES.free]).toEqual([]);
  expect(DEFAULT_TIER_FEATURES.starter.size).toBe(12);
  expect(DEFAULT_TIER_FEATURES.pro.size).toBe(17);
  for (const t of APP_TIERS) expect(DEFAULT_TIER_FEATURES[t].has(Feature.PLAYER_PRO)).toBe(false);
  expect(hasFeature(SubscriptionTier.PRO, Feature.LEAGUE_MANAGEMENT)).toBe(true);
});
// plan-features.test.ts
it('should reject a search shorter than two characters', ...);   // ' a ' → invalid
it('should treat an empty note as no note', ...);                // note '' → undefined
it('should reject a note over 500 characters', ...);
it('should reject enterprise as a tier cell', ...);
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @baseball/shared test -- feature-catalog plan-features`
Expected: FAIL (`FEATURE_CATALOG` / `DEFAULT_TIER_FEATURES` not exported)

- [ ] **Step 3: Implement** the exports above. Labels: use plain names ("Pitch type & location", "Spray charts", "Advanced batting stats", "Advanced pitching stats", "Opponent tracking", "League-wide stats", "Unlimited staff", "Parent access", "Topic channels", "Direct messages", "Push notifications", "Pitch count compliance", "Practice planning", "MaxPreps export", "Custom branding", "League management", "Multi-team billing", "Player Pro"); category per the enum's comment groups (`CUSTOM_BRANDING`, `MULTI_TEAM_BILLING` → `roster`; `LEAGUE_MANAGEMENT`, `LEAGUE_WIDE_STATS` → `league`; `PLAYER_PRO` → `player`). Update the file header comment: the map is the default and fallback; the database is the source.

- [ ] **Step 4: Run tests to verify they pass** — same command, Expected: PASS. Also `pnpm --filter @baseball/shared type-check`.

- [ ] **Step 5: Commit** — `feat(shared): feature catalog with Player Pro and default tier map`

---

### Task 2: Migration — catalog, tier map, overrides, resolver, writes

**Files:**
- Create: `supabase/migrations/20261221000000_plan_features.sql`
- Create: `supabase/tests/database/plan-features.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (hand-add the 4 tables and the functions below)

**Interfaces:**
- Consumes: Task 1 catalog values (seed must match `FEATURE_CATALOG` keys, categories, scopes, sort order).
- Produces (SQL):
  - tables `plan_features(key text pk, label, category, scope check in ('team','user'), description, sort_order int)`, `plan_tier_features(tier subscription_tier, feature text references plan_features, primary key(tier, feature), check tier <> 'enterprise')`, `feature_overrides(id uuid pk, entity_type text check in (player,team,league,organization), entity_id uuid, feature text references plan_features, enabled boolean not null, note text check length ≤ 500, set_by uuid, created_at, updated_at, unique(entity_type, entity_id, feature))`, `plan_feature_audit(id bigint identity pk, occurred_at, actor uuid, action text check in ('tier_feature_added','tier_feature_removed','override_set','override_cleared'), tier, entity_type, entity_id, feature, enabled, note)`.
  - `private.effective_tier(t subscription_tier) returns subscription_tier` (enterprise → pro)
  - `private.entity_plan_tier(p_entity_type text, p_entity_id uuid) returns table(tier subscription_tier, status subscription_status, source_entity_type text, source_entity_id uuid, source_name text)` — the plan that decides the tier (null row fields → free, source none)
  - `public.resolve_entity_features(p_entity_type text, p_entity_ids uuid[]) returns table(entity_id uuid, feature text, enabled boolean, tier subscription_tier, source text, source_entity_type text, source_entity_id uuid, source_name text)` — `source` ∈ `tier | override | inherited_override | none`; for `player` rows only `user`-scope features, from overrides on that user only (`source none` otherwise; Player Pro status comes from `player_pro_status`).
  - `public.entity_override_chain(p_entity_type text, p_entity_id uuid) returns table(level int, entity_type text, entity_id uuid, name text)` (level 0 = itself) — used by the resolver and the features page.
  - `public.set_tier_feature(p_tier subscription_tier, p_feature text, p_included boolean, p_actor uuid) returns boolean` (true when it changed something; audit only on change)
  - `public.set_feature_override(p_entity_type text, p_entity_id uuid, p_feature text, p_enabled boolean, p_note text, p_actor uuid, p_expected_updated_at timestamptz default null) returns table(id uuid, updated_at timestamptz)`; `p_enabled null` clears. HINTs: `override_entity_not_found` (P0002), `feature_not_user_scoped` (22023), `unknown_feature` (22023), `override_changed` (40001-style P0001 when `p_expected_updated_at` is given and differs, or given for a row that no longer exists).
  - delete triggers on `teams`, `leagues`, `organizations`, `auth.users` (user → player overrides) removing that entity's `feature_overrides` rows.

- [ ] **Step 1: Write the failing pgTAP test** `plan-features.test.sql` (pattern of `roster-player-pro.test.sql`: `BEGIN; SELECT plan(N);` fixed uuids, `pg_temp` helpers, `ROLLBACK`). Helper `pg_temp.has(p_type text, p_id uuid, p_feature text) returns boolean` over `resolve_entity_features`. Cases (each an `is(...)`/`throws_ok(...)`):
  - seed: `plan_tier_features` rows for starter = 12, pro = 17, free = 0, none for `player_pro`; `plan_features` count = 18
  - team with own Starter plan: `practice_planning` on (source `tier`), `opponent_tracking` off
  - team with no plan in an active Pro league: `opponent_tracking` on; same team with the membership `is_active = false`: off (Review Focus 5)
  - team in a Starter league and a Pro league: tier `pro`
  - league with Free own plan in a Pro organization: tier `pro`; organization with one league on Pro and no own plan: tier `pro`
  - `enterprise` team plan reads `pro`; a `past_due` plan doesn't count
  - organization force-off of `direct_messages` → its league's team on Pro: off, source `inherited_override`, `source_entity_id` = org
  - team force-on beats league force-off (team level decides); two leagues of one team disagree → on
  - player override for `practice_planning` throws HINT `feature_not_user_scoped`; for `player_pro` succeeds
  - `set_feature_override` with a stale `p_expected_updated_at` throws `override_changed`; clearing (`p_enabled null`) removes the row and writes an `override_cleared` audit row
  - `set_tier_feature('pro','direct_messages',false, actor)` returns true and writes `tier_feature_removed`; repeating returns false and writes nothing
  - deleting a team with an override leaves no `feature_overrides` row for it (Review Focus 3)
  - `authenticated` role cannot execute `resolve_entity_features` / `set_feature_override` (`throws_ok … '42501'` under `set local role authenticated`)

- [ ] **Step 2: Check the test's count** — this repo runs pgTAP only in CI (Task 12 pushes), so locally check that `plan(N)` matches the assertion count: `grep -c "^SELECT \(is\|ok\|throws_ok\|isnt\|results_eq\)" supabase/tests/database/plan-features.test.sql` equals N. (It will fail in CI until the migration exists.)

- [ ] **Step 3: Write the migration.** Seed `plan_features` from the Task 1 catalog and `plan_tier_features` from `DEFAULT_TIER_FEATURES`. Resolver algorithm (per entity, per feature):

```text
chain  := entity_override_chain(type, id)         -- level 0 self, 1 leagues (team) / org (league), 2 orgs (team)
deciding_level := min(level) over chain rows that have an override for feature
if deciding_level exists:
    enabled := bool_or(o.enabled) over overrides at deciding_level
    source  := 'override' if deciding_level = 0 else 'inherited_override'
    source_entity := the (first by name) entity at that level whose override has enabled = result
else:
    enabled := feature in plan_tier_features for effective tier (scope 'team' features only;
               a 'user'-scope feature on a non-player entity also reads the tier — Task 3 uses it)
    source  := 'tier' if enabled else 'none'
```

Write it set-based (CTEs over `unnest(p_entity_ids)` × `plan_features`), not a loop per feature. Hand-add the table and function types to `packages/database/src/types/supabase.ts`.

- [ ] **Step 4: Verify** — `pnpm type-check` passes; the pgTAP file is reviewed against the migration line by line (CI runs it on push in Task 12).

- [ ] **Step 5: Commit** — `feat(db): plan feature catalog, tier map, overrides and resolver`

---

### Task 3: Migration — Player Pro on the resolver; TS status source

**Files:**
- Create: `supabase/migrations/20261221000001_player_pro_feature.sql`
- Create: `supabase/tests/database/player-pro-feature.test.sql`
- Modify: `apps/web/src/lib/player-pro-status.ts`, `apps/web/src/app/(app)/admin/players/page.tsx` (label only)
- Test: `apps/web/src/lib/__tests__/player-pro-status.test.ts` (create or extend)

**Interfaces:**
- Consumes: Task 2 `entity_override_chain`, `private.entity_plan_tier`, `plan_tier_features`, `feature_overrides`.
- Produces:
  - `private.player_pro_covered_users(p_user_ids uuid[] default null)` — same columns; `grace_days` is **null** for override coverage; `source_type` gains `'override'`.
  - `public.player_pro_status` — `source` adds `'override'` (player-level override, either way; `is_pro` = its `enabled`); priority: player override → own → roster → grace → none.
  - `private.stamp_player_pro_coverage()` — stamps only rows with non-null `grace_days`.
  - TS: `PlayerProSource = 'own' | 'roster' | 'grace' | 'override' | 'none'`; `toPlayerProState` keeps `override` rows (pro or not, with `source: 'override'`); `coverageLabel` returns `'Included by admin override'` for an `override` that is pro and `'Removed by admin override'` for one that isn't.

- [ ] **Step 1: Write the failing tests.** pgTAP cases:
  - Pro tier with `player_pro` added (`set_tier_feature`): rostered user on a team with own Pro plan → `roster`; on a team with own Starter plan in a Pro league → `roster` (reach like the add-on); team with a team-level force-off of `player_pro` in a league with the add-on → not covered
  - league force-on covers a team with no plan; that coverage has `grace_days` null and after `stamp_player_pro_coverage()` the user has no `player_pro_coverage` row
  - tier coverage stamps grace with the plan's `player_pro_grace_days`
  - user on team A (force-off) and team B (covered) → `roster`
  - player force-off on a user with an own `player` subscription → `is_pro = false`, source `override`; player force-on with nothing else → `is_pro = true`, source `override`
  - all 39 assertions of `roster-player-pro.test.sql` still hold (no edit to that file)
  Jest: `toPlayerProState` maps `{is_pro:false, source:'override'}` to `{isPro:false, source:'override'}`; `coverageLabel` strings above.

- [ ] **Step 2: Run jest to verify it fails** — `pnpm --filter web test -- player-pro-status` → FAIL.

- [ ] **Step 3: Implement.** `covered_teams` gets a UNION branch for tier coverage: for each team, the set of plans in its chain (own team plan; each active league's own plan and that league's organization plan) whose `private.effective_tier(tier)` has `player_pro` in `plan_tier_features`, carrying that plan's `player_pro_grace_days` and its owner as source; and a branch for override force-on (grace null, `source_type 'override'`, source = the overriding entity). Then drop every team whose deciding override level (Task 2 chain rule) is a force-off. Keep the existing add-on branches. `player_pro_status` adds a `player_override` CTE first. Then the TS changes.

- [ ] **Step 4: Run jest** — PASS; `pnpm --filter web type-check` passes.

- [ ] **Step 5: Commit** — `feat(player-pro): govern Player Pro through tiers and overrides`

---

### Task 4: Migration — admin search function

**Files:**
- Create: `supabase/migrations/20261221000002_admin_search_entities.sql`
- Create: `supabase/tests/database/admin-search-entities.test.sql`
- Modify: `packages/database/src/types/supabase.ts`

**Interfaces:**
- Produces: `public.admin_search_entities(p_query text, p_types text[], p_limit int, p_offset int) returns table(entity_type text, entity_id uuid, name text, subtitle text, total_count bigint)` ordered by `name`, then `entity_type`. Matching (case-insensitive, **literal**: escape `\`, `%`, `_` before wrapping in `%…%`, using `ilike … escape '\'`):
  - `player`: users with a non-guest `players` row (`user_id`) or a `player_profiles` row; match first/last/full name, email, handle; `subtitle` = handle or first team name
  - `coach`: users with an active `team_members` role in (`head_coach`,`assistant_coach`,`athletic_director`); match name/email; `subtitle` = 'Coach of N teams'
  - `team`, `league`, `organization`: match `name` (and `slug` for league/organization); `subtitle` = league / organization name
  - `entity_id` is the user id for player and coach.
  - Adds `pg_trgm` GIN indexes on `teams.name`, `leagues.name`, `organizations.name`, `user_profiles` (first_name, last_name, email) if `pg_trgm` is available (`create extension if not exists pg_trgm with schema extensions`).

- [ ] **Step 1: Write the failing pgTAP test** — cases: a query `50%` matches `Team 50% Off` but not `Team 500`; `a_b` doesn't match `axb`; a user who is both player and coach returns two rows; `p_types = '{league}'` returns only leagues; `total_count` equals all matches while `p_limit 1` returns one row; guest-only players excluded; `authenticated` can't execute (Review Focus 1).
- [ ] **Step 2: Verify the assertion count matches `plan(N)`** (as Task 2 Step 2).
- [ ] **Step 3: Write the migration** and hand-add the function type.
- [ ] **Step 4: Verify** `pnpm type-check`.
- [ ] **Step 5: Commit** — `feat(db): admin search across players, coaches, teams, leagues, organizations`

---

### Task 5: Web effective-features reader with fallback

**Files:**
- Create: `apps/web/src/lib/features/effective-features.ts`
- Test: `apps/web/src/lib/features/__tests__/effective-features.test.ts`

**Interfaces:**
- Consumes: `resolve_entity_features` (Task 2); `resolveTeamTier` (`lib/team-tier.ts`), `resolveLeagueTier`, `resolveOrganizationTier` (`lib/league-tier.ts`); `DEFAULT_TIER_FEATURES`; `reportError`.
- Produces:
  - `type FeatureEntityType = 'team' | 'league' | 'organization'`
  - `loadFeatures(db: SupabaseClient, entityType: FeatureEntityType, entityIds: string[]): Promise<Map<string, ReadonlySet<Feature>>>` — one RPC (chunks of 200); unknown feature strings dropped; on RPC error, `reportError('features.resolve', error, { teamId })` and per-entity fallback set from the tier resolver + `DEFAULT_TIER_FEATURES`.
  - `loadTeamFeatures(db, teamId): Promise<ReadonlySet<Feature>>`, `loadLeagueFeatures(db, leagueId)`, `loadOrganizationFeatures(db, organizationId)` — single-entity wrappers.
  - `getTeamFeatures(teamId: string): Promise<ReadonlySet<Feature>>` — React `cache()`d, builds its own service-role client (as `getTeamTier` does; empty set when the key is missing).

- [ ] **Step 1: Write the failing tests** — "should return the features the resolver marks enabled"; "should drop feature keys the app doesn't know"; "should fall back to the default map for a Pro team when the RPC fails" (mock rpc error, `resolveTeamTier` → pro; expect `LEAGUE_MANAGEMENT` present and `reportError` called with area `features.resolve`) (Review Focus 4); "should batch many teams into one call".
- [ ] **Step 2: Run** `pnpm --filter web test -- effective-features` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(web): read effective features from the database`

---

### Task 6: Move services and `/me` to effective features

**Files:**
- Modify: `apps/web/src/lib/services/me/load-me.ts`, `lib/services/messaging/team-messaging.ts`, `lib/services/practices/practices.ts`, `lib/services/practices/practice-lookup.ts`, `lib/services/stats/load-season-stats.ts`, `lib/services/tournaments/load-tournament.ts`, `lib/league-home/promotions.ts`, `lib/league-tier.ts` (`canShowLeagueNav`)
- Modify the existing tests of each (mocks move from `resolveTeamTier` to `loadTeamFeatures` / `loadFeatures`)

**Interfaces:**
- Consumes: Task 5.
- Produces: `canShowLeagueNav(teamFeatures: ReadonlySet<Feature> | undefined, leagueFeatures: ReadonlySet<Feature> | undefined): boolean`; `leaguePromotionsAllowed` / `organizationPromotionsAllowed` keep their signatures, reading `loadLeagueFeatures` / `loadOrganizationFeatures`. `loadMe` keeps `tier` and sets `features` from one `loadFeatures(db, 'team', teamIds)`; `featuresForTier` is removed (update its importers/tests).

- [ ] **Step 1: Update the tests first** — each service test that asserted a tier-based refusal now mocks the features set; add to the `load-me` test: "should send a team the features an override grants beyond its tier" (resolver returns `opponent_tracking` for a Starter team → `features` contains it, `tier` stays `starter`).
- [ ] **Step 2: Run** `pnpm --filter web test -- load-me team-messaging practices load-season-stats load-tournament promotions league-tier` → FAIL.
- [ ] **Step 3: Replace each `hasFeature(tier, X)` with `features.has(X)`**, reading features where the tier was read. Keep tier reads only where the tier itself is shown or returned.
- [ ] **Step 4: Run** the same command → PASS; `pnpm --filter web type-check`.
- [ ] **Step 5: Commit** — `refactor(web): services check effective features instead of tiers`

---

### Task 7: Move pages, layout and sidebar to effective features

**Files:**
- Modify: `apps/web/src/app/(app)/layout.tsx`, `components/layout/Sidebar.tsx`, `app/(app)/messages/get-channels.ts`, `app/(app)/compliance/page.tsx`, `compliance/PitchingStatsTable.tsx`, `compliance/BattingStatsTable.tsx`, `app/(app)/teams/[teamId]/admin/page.tsx`, `app/(app)/practices/page.tsx`, `practices/templates/page.tsx`, `practices/drills/page.tsx`, `app/(app)/tournaments/[tournamentId]/page.tsx`
- Test: existing tests of these files; `apps/web/src/components/layout/__tests__/Sidebar.test.tsx` (create)

**Interfaces:**
- Consumes: Task 5 `getTeamFeatures`, `loadLeagueFeatures`; Task 6 `canShowLeagueNav`.
- Produces: `Sidebar` props `teamFeatures?: Feature[]`, `leagueFeatures?: Feature[]` (arrays, since it's a client component) replacing the tier-for-gating use; client tables take `advanced: boolean` (or a `features: Feature[]`) instead of `subscriptionTier` where they only gate.

- [ ] **Step 1: Write the failing test** — Sidebar: "should show Practices when the team's features include practice planning, whatever the tier" and "should hide League when neither feature set includes league management".
- [ ] **Step 2: Run** `pnpm --filter web test -- Sidebar` → FAIL.
- [ ] **Step 3: Implement** across the listed files; then `grep -rn "hasFeature(" apps/web/src --include=*.ts --include=*.tsx | grep -v __tests__` must print only `lib/features/effective-features.ts`.
- [ ] **Step 4: Run** `pnpm --filter web test` and `pnpm --filter web type-check` → PASS; `pnpm lint` clean.
- [ ] **Step 5: Commit** — `refactor(web): pages gate on effective features`

---

### Task 8: Edge function uses the resolver

**Files:**
- Modify: `supabase/functions/pitch-count-calculator/index.ts`
- Create: `supabase/functions/_shared/resolve-features.ts`
- Test: `supabase/functions/_shared/resolve-features.test.ts` (Deno)

**Interfaces:**
- Produces: `teamHasFeature(supabase, teamId: string, feature: string): Promise<boolean>` — RPC `resolve_entity_features('team', [teamId])`; on error logs (and `reportEdgeError` area `edge.pitch-count`) and falls back to `resolveEffectiveTier(supabase, teamId) !== 'free'` for `pitch_count_compliance`.
- The handler replaces the `effectiveTier === 'free'` branch with `!(await teamHasFeature(supabase, game.team_id, 'pitch_count_compliance'))`, keeping the response body key `alertsSkipped: true` (and `tier` dropped → `feature: 'pitch_count_compliance'`).

- [ ] **Step 1: Write the failing Deno tests** — enabled row → true; RPC error + tier `starter` → true; RPC error + tier `free` → false.
- [ ] **Step 2: Run** `deno test supabase/functions/_shared/resolve-features.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(edge): pitch-count alerts follow the compliance feature`

---

### Task 9: Plan-features services and server actions

**Files:**
- Create: `apps/web/src/lib/services/plan-features/plan-matrix.ts`, `customer-search.ts`, `entity-features.ts`
- Create: `apps/web/src/app/(app)/admin/plans/actions.ts`, `apps/web/src/app/(app)/admin/features/actions.ts`
- Test: `apps/web/src/lib/services/plan-features/__tests__/*.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 2, 3, 4; `authorizePlatformAdmin` (`lib/services/organizations/authorize.ts`); `ServiceResult` helpers; `STALE_EDIT_MESSAGE` (`lib/services/player-development/messages.ts`); `readPlayerProStates`.
- Produces:
  - `loadPlanMatrix(db, actor): ServiceResult<{ features: FeatureCatalogEntry[]; tiers: Record<'free'|'starter'|'pro', Feature[]>; warnings: Array<{ feature: Feature; lowerTier: string; higherTier: string }>; audit: AuditEntry[] /* last 50 */ }>`
  - `previewTierFeatureRemoval(db, actor, input: unknown /* {tier, feature} */): ServiceResult<{ affected: number; graceDays: number | null }>` — entities (teams, leagues, organizations) on that effective tier that have the feature from the tier today, excluding those whose override decides it; `graceDays` = largest `player_pro_grace_days` of affected plans when `feature = player_pro`, else null (Review Focus 2)
  - `setTierFeature(db, actor, input: unknown): ServiceResult<{ changed: boolean }>`
  - `searchCustomers(db, actor, input: unknown): ServiceResult<{ rows: CustomerRow[]; total: number; page: number; pageSize: 25 }>` where `CustomerRow = { entityType: SearchEntityType; entityId: string; name: string; subtitle: string | null; plan: { tier; status; sourceLabel: string } | null; playerPro: PlayerProState | null; coachTeams?: Array<{ teamId; name; tier }>; overrideCount: number; href: string }`
  - `loadEntityFeatures(db, actor, input: unknown /* entityRefSchema */): ServiceResult<{ entity: { type; id; name; adminHref: string | null }; plan: {...} | null; playerPro: PlayerProState | null; features: Array<{ feature: FeatureCatalogEntry; enabled: boolean; source: string; sourceName: string | null; override: { state: 'on'|'off'; note: string | null; setByName: string | null; updatedAt: string } | null }> }>` — player entities list only `scope = 'user'` features
  - `setFeatureOverride(db, actor, input: unknown): ServiceResult<{ updatedAt: string | null }>` — maps HINTs: `override_changed` → `conflict` `STALE_EDIT_MESSAGE`; `override_entity_not_found` → `not_found`; `feature_not_user_scoped` → `invalid`
  - Server actions `setTierFeatureAction`, `previewTierFeatureRemovalAction`, `setFeatureOverrideAction` (thin wrappers via `platformAdminSession`, `revalidatePath` on the page)

- [ ] **Step 1: Write the failing tests** — non-admin → `forbidden` for every service; `searchCustomers` passes the query through unchanged to the RPC (escaping is the SQL's job) and a query `"50%,x)"` returns `ok` (Review Focus 1); `previewTierFeatureRemoval` excludes an entity whose own override keeps the feature (Review Focus 2) and returns `graceDays` for `player_pro`; `setFeatureOverride` maps `override_changed` to `conflict` with `STALE_EDIT_MESSAGE`; `loadPlanMatrix` warns when Starter has a feature Pro lacks.
- [ ] **Step 2: Run** `pnpm --filter web test -- plan-features` → FAIL.
- [ ] **Step 3: Implement.** `CustomerRow.href` = `/admin/features/<type>/<id>` (coach → first team's features page). `sourceLabel` examples: "own plan", "from league Metro Youth League", "from organization Metro Baseball".
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(admin): plan feature services`

---

### Task 10: `/admin/plans` page

**Files:**
- Create: `apps/web/src/app/(app)/admin/plans/page.tsx`, `PlanMatrix.tsx` (client), `__tests__/PlanMatrix.test.tsx`
- Modify: `apps/web/src/app/(app)/admin/page.tsx` (quick action "Plans & features", 🧩)

**Interfaces:**
- Consumes: Task 9 `loadPlanMatrix`, actions.
- UI: rows grouped by category (catalog order), columns Free / Starter / Pro, a checkbox per cell. Checking saves immediately. Unchecking first calls `previewTierFeatureRemovalAction` and shows a confirm: "Remove {label} from {Tier}? {affected} customers on {Tier} lose it." plus, when `graceDays`, "Their players keep Player Pro for up to {graceDays} days of grace." A warning icon with title text on cells in `warnings`. Below: "Recent changes" table of the audit (when, who, what). Errors show inline next to the cell.

- [ ] **Step 1: Write the failing test** — unchecking a cell shows the confirm with the count from the mocked preview and calls `setTierFeatureAction` only after confirm; checking calls it at once.
- [ ] **Step 2: Run** `pnpm --filter web test -- PlanMatrix` → FAIL.
- [ ] **Step 3: Implement** with themed classes only.
- [ ] **Step 4: Run** → PASS; `pnpm --filter web test -- no-raw-colors` → PASS.
- [ ] **Step 5: Commit** — `feat(admin): Plans & features matrix`

---

### Task 11: `/admin/search` and `/admin/features/[entityType]/[entityId]` pages

**Files:**
- Create: `apps/web/src/app/(app)/admin/search/page.tsx` (GET form: `q`, `type`, `page` in the URL), `apps/web/src/app/(app)/admin/features/[entityType]/[entityId]/page.tsx`, `FeatureOverrideRow.tsx` (client), `__tests__/FeatureOverrideRow.test.tsx`
- Modify: `apps/web/src/app/(app)/admin/page.tsx` (quick action "Find a customer", 🔎), the platform admin organization, league and team detail pages and `/admin/independent-teams/[teamId]` (a "Features" link to the entity's page), `admin/players/PlayerAdminRow.tsx` (link to the player's features page)

**Interfaces:**
- Consumes: Task 9 `searchCustomers`, `loadEntityFeatures`, `setFeatureOverrideAction`.
- Search page: input + type chips (All, Players, Coaches, Teams, Leagues, Organizations), results rows as in the spec mockup (type tag, name, subtitle, plan + status + source label, Player Pro for players, coach team list, "N overrides", link), Previous/Next by `page`. Under 2 characters: a prompt, no query.
- Features page: header (entity, plan with link to `adminHref`, Player Pro state for players), then one row per feature: label, ✓/✗ state, source text ("from Starter tier", "Force off here · note · who, date", "Force on inherited from league X"), a select Follow plan / Force on / Force off, a note field, Save. `notFound()` for an unknown type or entity.

- [ ] **Step 1: Write the failing test** — FeatureOverrideRow: saving "Force off" with a note calls the action with `{state:'off', note, expectedUpdatedAt}`; a `conflict` result shows the message and keeps the user's choice.
- [ ] **Step 2: Run** `pnpm --filter web test -- FeatureOverrideRow` → FAIL.
- [ ] **Step 3: Implement.** If a new top-level `(app)` route is involved, none is (`/admin` is already listed in `APP_PATH_PREFIXES`) — confirm with `pnpm --filter web test -- app-paths`.
- [ ] **Step 4: Run** `pnpm --filter web test` and `pnpm --filter web type-check` → PASS.
- [ ] **Step 5: Commit** — `feat(admin): customer search and per-entity feature overrides`

---

### Task 12: Docs, full verification, review

**Files:**
- Modify: `CLAUDE.md` — glossary entries **PlanFeature** (catalog, tier map, resolver, fallback, `/admin/plans`) and **FeatureOverride** (chain, on-wins, player scope, audit, `/admin/features`, `/admin/search`); update **RosterPlayerPro**, **PlayerPro**, **SubscriptionPlan**, **MeCapabilities** for the new sources; Database section notes: apply `20261221000000`–`20261221000002` before deploying the web code; deploy `pitch-count-calculator` after.

- [ ] **Step 1: Update CLAUDE.md.**
- [ ] **Step 2: Run** `pnpm lint`, `pnpm type-check`, `pnpm test` → all PASS.
- [ ] **Step 3: Commit** — `docs: plan features and feature overrides`
- [ ] **Step 4: Push the branch and open a PR**; the CI `database` job runs the three new pgTAP files and `roster-player-pro.test.sql` — all PASS.
- [ ] **Step 5: Run CodeRabbit** (`~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`) and address findings.
