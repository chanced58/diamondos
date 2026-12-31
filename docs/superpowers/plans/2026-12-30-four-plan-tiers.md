# Four Team Plans Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Free / Starter / Pro with Free / Starter / Pro / All-Star, with a much more limited Free plan, and move every existing plan up so nobody loses anything.

**Architecture:** A real `all_star` tier joins the Postgres enum and `SubscriptionTier`. Plan contents stay data (`plan_tier_features`), with three new feature keys: `unlimited_games`, `tournaments`, `facilities`. The database enforces the new limits with triggers and inside `create_tournament`; web services answer first with the same rule and map the database's refusals by HINT.

**Tech Stack:** Postgres (Supabase migrations, pgTAP), TypeScript, Next.js 14, Expo SDK 57, Deno edge functions, Jest.

**Spec:** `docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md`. This plan is pull request 1 only. Not here: league plans and `/pricing/leagues`, parent notices and end of access, the Tournament Pro pack.

## Global Constraints

- Stored tiers, in order: `free < starter < pro < all_star < enterprise`. `enterprise` reads as `all_star`. Names shown: Free, Starter, Pro, All-Star.
- Team prices in cents a month: Free 0, Starter 399, Pro 599, All-Star 799. Player profiles 199 per player, sold with All-Star only.
- `FREE_GAME_LIMIT = 10` games a calendar year. `STAFF_LIMIT = 3` on Free and Starter.
- Never blocked by a plan: scoring, editing, importing into or finishing a game already on the schedule.
- Installed phone apps accept only `free | starter | pro` in the `/me` response's `tier`.
- No price or purchase link in the mobile app. No native change, so no mobile version bump.
- New SQL functions: `security definer`, `set search_path = ''`, execute revoked from `public, anon, authenticated`. Copy the structure of `20261223000002_staff_seat_limit.sql`.
- pgTAP tests run in CI only (no local Docker). Don't apply a migration to production without Chance's go-ahead.
- Colors: themed classes or `var(--app-*)` only (`no-raw-colors` tests).

## Review Focus

1. A coach edits the notes or time of an existing game on a Free team that is over the limit: it saves (Task 3).
2. A game at 11 pm on December 31 local time, already January 1 in UTC: it counts in the local year (Task 3).
3. A league game is deleted, which clears `league_game_id` on a full Free team's games: the delete isn't refused (Task 3).
4. An installed app loads `/me` for an All-Star team: the payload parses with the old schema (Task 1).
5. The feature resolver fails for a Starter team: it isn't treated as having pitch count alerts or push (Task 2).

---

### Task 1: Add `all_star` everywhere a tier is read

Behavior doesn't change here: `all_star` gets today's Pro features until Task 2.

**Files:**
- Create: `supabase/migrations/20270104000000_all_star_tier.sql`, `packages/shared/src/constants/plan-names.ts`
- Modify (shared, database): `constants/tiers.ts`, `constants/index.ts`, `utils/subscription-plan.ts`, `validation/plan-features.ts`, `validation/mobile-me.ts` in `packages/shared/src/`; `packages/database/src/types/supabase.ts`
- Modify (web, under `apps/web/src/`): `lib/team-tier.ts`, `lib/features/effective-features.ts`, `lib/services/me/load-me.ts`, `lib/services/plan-features/{entity-features,plan-matrix}.ts`, `lib/pricing/{pricing-plans,load-pricing,prices}.ts`, `lib/billing/{format,prices}.ts`, `lib/leads/lead-input.ts`, `app/(app)/admin/plans/PlanMatrix.tsx`, `app/(app)/admin/billing/{actions.ts,BillingClient.tsx}`, `app/(app)/admin/organizations/invite-league-admin-form.tsx`, `app/(app)/admin/organizations/[organizationId]/plan-control.tsx`
- Modify (other): `apps/mobile/src/features/teams/team-memberships.ts`, `supabase/functions/_shared/resolve-tier.ts`
- Test: the existing test beside each (`mobile-me`, `team-tier`, `load-me`, `team-memberships`, `resolve-tier`, `plan-matrix`)

**Interfaces — Produces:**
- `SubscriptionTier.ALL_STAR = 'all_star'`; `APP_TIERS` has four entries in order; `PLAN_TIERS` is `['free','starter','pro','all_star','enterprise']`.
- `PLAN_NAMES: Readonly<Record<SubscriptionTier, string>>`, exported from `@baseball/shared`.
- `/me` membership: `tier: 'free' | 'starter' | 'pro'` and optional `plan?: SubscriptionTier`.

- [ ] **Step 1: Write the failing tests**

```ts
// mobile-me.test.ts. `membership` is the file's existing valid fixture.
it('should keep tier to the names installed apps accept and carry the real plan beside it', () => {
  const parsed = meTeamMembershipSchema.parse({ ...membership, tier: 'pro', plan: 'all_star' });
  expect(parsed).toMatchObject({ tier: 'pro', plan: 'all_star' });
  expect(meTeamMembershipSchema.safeParse({ ...membership, tier: 'all_star' }).success).toBe(false);
});
it('should drop a plan name it does not know instead of failing', () => {
  expect(meTeamMembershipSchema.parse({ ...membership, plan: 'dynasty' }).plan).toBeUndefined();
});
// load-me.test.ts: the resolver reports all_star
expect(me.memberships[0]).toMatchObject({ tier: 'pro', plan: 'all_star' });
// team-memberships.test.ts: plan wins; without it (an older web) tier is used
expect(mapMeMemberships([{ ...m, tier: 'pro', plan: 'all_star' }])[0].tier).toBe('all_star');
expect(mapMeMemberships([{ ...m, tier: 'pro' }])[0].tier).toBe('pro');
// team-tier.test.ts
expect(toTier('all_star')).toBe(SubscriptionTier.ALL_STAR);
expect(toTier('enterprise')).toBe(SubscriptionTier.ALL_STAR);
// resolve-tier.test.ts (Deno): league 'starter' with organization 'enterprise' resolves to 'all_star'
```

`membership`, `m` and `me` stand for each file's existing fixtures.

- [ ] **Step 2: Run them and see them fail.** `pnpm --filter @baseball/shared test mobile-me`, `pnpm --filter web test "load-me|team-tier"`, `pnpm --filter mobile test team-memberships`, `deno test --allow-env --allow-read supabase/functions/_shared`. Expected: FAIL on `all_star`.
- [ ] **Step 3: Write the migration.** One statement: `alter type public.subscription_tier add value if not exists 'all_star' before 'enterprise';`. Mirror it in `supabase.ts` (both the type and the constants array).
- [ ] **Step 4: Update the shared package** to the Produces block. `DEFAULT_TIER_FEATURES[ALL_STAR]` is `PRO_FEATURES` for now. `setTierFeatureInputSchema.tier` takes the four app tiers.
- [ ] **Step 5: Update the readers.** Replace each local name map (`PLAN_NAMES` in `pricing-plans.ts`, `PLAN_LABEL`, `TIER_LABELS`, and the capitalizing in the invite form) with the shared `PLAN_NAMES`. Every `enterprise → pro` becomes `enterprise → all_star`. `MATRIX_TIERS` is the four tiers, and `readTierPlanOwners('all_star')` reads stored `['all_star', 'enterprise']`. In `load-me.ts`, `tier` is `'pro'` when the plan is `all_star`, else the plan. Set the prices from Global Constraints in `BILLING_PRICES` now, since the record needs all four keys. Derive `PLAN_PRICES` from `BILLING_PRICES`: `amount` as `$3.99` (`$0` for Free), `period` `per team / month` (`per team` for Free).
- [ ] **Step 6: Verify.** `pnpm type-check && pnpm test`, plus the Deno command above. Expected: PASS. Update fixtures that list tiers exhaustively; don't loosen assertions.
- [ ] **Step 7: Commit** `feat(plans): add the all_star tier to every plan reader`

---

### Task 2: Move plans up and set the new matrix

**Files:**
- Create: `supabase/migrations/20270104000001_four_plan_matrix.sql`, `supabase/tests/database/four-plan-matrix.test.sql`
- Modify: `packages/shared/src/constants/{tiers,feature-catalog}.ts`, `apps/web/src/lib/team-tier.ts`, `supabase/functions/_shared/{resolve-tier,resolve-features}.ts`, `apps/web/src/lib/leads/lead-input.ts`
- Rename uses of `FREE_STAFF_LIMIT` to `STAFF_LIMIT` (`staff-limit.ts`, `change-facts.ts`, `plan-change-copy.ts`, `pricing-plans.ts`, `StaffSection.tsx`, the roster page, tests)
- Test: `packages/shared/src/constants/__tests__/feature-catalog.test.ts`, `resolve-features.test.ts`, `team-tier.test.ts`; existing pgTAP files that name tiers

**Interfaces — Produces:**
- `Feature.UNLIMITED_GAMES = 'unlimited_games'`, `Feature.TOURNAMENTS = 'tournaments'`, `Feature.FACILITIES = 'facilities'`; `FeatureCategory` gains `'schedule'`; `STAFF_LIMIT = 3`.
- SQL `private.team_has_feature(p_team_id uuid, p_feature text) returns boolean`: the enabled flag from `resolve_entity_features`, false when missing.
- `private.entity_plan_tier('team', …)` may answer `source_entity_type = 'tournament'`, with the tournament's id and name.

The matrix, as sets:

```ts
FREE = {}
STARTER = { unlimited_games, tournaments, facilities, parent_access }
PRO = STARTER + { pitch_type_location, spray_charts, advanced_batting_stats, advanced_pitching_stats, unlimited_staff,
  player_documents, player_development, announcement_channels, topic_channels, direct_messages, push_notifications,
  practice_planning, pitch_count_compliance, maxpreps_export, custom_registration_form }
ALL_STAR = PRO + { opponent_tracking, league_wide_stats, ai_practice, custom_branding, league_management }
```

New catalog rows, placed first (sort orders 10, 20, 30; the rest shift), category `schedule`:

| Key | Label | Description |
|---|---|---|
| `unlimited_games` | Unlimited games | Schedule any number of games (Free teams have up to 10 a year). |
| `tournaments` | Tournaments | Tournament teams, games and stats. |
| `facilities` | Facilities | Book cages, fields and bullpens. |

`unlimited_staff` now reads "Add any number of coaching staff to a team (Free and Starter teams have up to 3)."

- [ ] **Step 1: Write the failing tests.** In `feature-catalog.test.ts`, parse the new migration instead of the two old ones, expect 25 catalog entries, and assert the four sets above exactly. In `resolve-features.test.ts`, with the RPC failing: a `starter` team answers `false`, and `pro` and `all_star` answer `true`. In `team-tier.test.ts`: a tournament-only team with no plan resolves to `starter`, and with its own `all_star` plan to `all_star`.
- [ ] **Step 2: Write the pgTAP test.** The migration runs before the test, so test the resulting rules:

```sql
-- the tier map, for each tier
select results_eq($$ select feature from public.plan_tier_features where tier = 'starter' order by 1 $$,
  $$ values ('facilities'), ('parent_access'), ('tournaments'), ('unlimited_games') $$, 'Starter is the old Free, spelled out');
select is(private.effective_tier('enterprise'), 'all_star'::public.subscription_tier, 'enterprise reads All-Star');
-- tournament-only team T: no plan; then a pro record; then only a free record
select is((select tier from private.entity_plan_tier('team', :t)), 'starter', 'a tournament team gets Starter');
select is((select source_entity_type from private.entity_plan_tier('team', :t)), 'tournament', 'and says why');
select is((select tier from private.entity_plan_tier('team', :t)), 'pro', 'its own higher plan wins');
select is((select tier from private.entity_plan_tier('team', :t)), 'starter', 'its own Free record does not lower it');
-- a regular team entered in a tournament, with no plan
select is((select tier from private.entity_plan_tier('team', :r)), 'free', 'entering a tournament gives a regular team nothing');
select lives_ok($$ select public.set_tier_feature('all_star', 'tournaments', true, null) $$, 'All-Star can be edited');
```

  `:t` and `:r` are the fixture teams' ids.
- [ ] **Step 3: Run the Jest and Deno tests; see them fail.**
- [ ] **Step 4: Write the migration**, one transaction, in this order:
  1. Allow category `schedule`; upsert all 25 catalog rows.
  2. `update subscriptions set tier = 'all_star' where tier in ('pro','enterprise')`, then `set tier = 'pro' where tier = 'starter'`. The order matters. All statuses.
  3. Reset the tier map with audit rows, as `20261223000000` section 4 does, noting `Four plans 2026-12-30`.
  4. `effective_tier`; `set_tier_feature` (message "Choose Free, Starter, Pro or All-Star."); `private.team_has_feature`.
  5. `entity_plan_tier`: add a `team` candidate of tier `starter`, status `active`, specificity 3, sourced from the tournament, when the team has a `tournament_teams` row with `is_tournament_only`. Use the latest tournament by `start_date`.
  6. `refuse_staff_seat_over_limit`: message "Teams on this plan can have up to 3 coaching staff. Upgrade the team's plan to add more."
  7. `leads` and `lead_inquiries`: drop the `plan_interest` check, shift `pro → all_star` then `starter → pro`, and add the check back with `all_star` allowed. Keep each table's `updated_at` as it was.
- [ ] **Step 5: Update shared constants and the fallbacks.** `STAFF_LIMIT_MESSAGE` matches the SQL message. `resolveTeamTier` and the edge `resolveEffectiveTier` raise a tournament-only team to at least `starter`. The fallback in `teamHasFeature` becomes "tier is `pro` or `all_star`", since both features it guards (`pitch_count_compliance`, `push_notifications`) and the message channels start at Pro. `LEAD_PLAN_INTERESTS` gains `all_star`.
- [ ] **Step 6: Update the existing pgTAP and Jest fixtures** that rely on old contents: a test meaning "paid with everything" uses `all_star`, one meaning "today's Starter" uses `pro`, and an `enterprise reads Pro` assertion becomes All-Star.
- [ ] **Step 7: Verify.** `pnpm type-check && pnpm test` and the Deno tests. Expected: PASS.
- [ ] **Step 8: Commit** `feat(plans): move plans up a name and limit Free`

---

### Task 3: The 10-game limit

**Files:**
- Create: `supabase/migrations/20270104000002_free_game_limit.sql`, `supabase/tests/database/game-limit.test.sql`, `supabase/tests/game-limit-concurrency.mjs`, `apps/web/src/lib/services/games/game-limit.ts` and its test
- Modify: `packages/shared/src/constants/tiers.ts`, `apps/web/src/lib/services/games/{create-game,update-game}.ts`, `apps/web/src/app/(app)/games/new/page.tsx`, `.github/workflows/ci.yml`

**Interfaces — Produces:**
- `FREE_GAME_LIMIT = 10` in `@baseball/shared`.
- SQL `private.team_games_in_year(p_team_id uuid, p_year integer) returns integer` and `public.team_game_usage(p_team_id uuid, p_year integer) returns integer` (null when unlimited; service role only).
- `gameLimitRefusal(error: unknown): ServiceResult<never> | null`, matching HINT `game_limit_reached` and reading the year from DETAIL.
- `loadGameUsage(db, teamId: string, year: number): Promise<{ used: number; limit: number; year: number } | null>`: null when unlimited or when the read fails (logged).

**The rule.** A game's year is `extract(year from scheduled_at at time zone coalesce(time_zone, 'UTC'))`. A game counts when `league_game_id is null` and (`status <> 'cancelled'` or it has any `game_events` row). The trigger is `before insert or update of team_id, scheduled_at, time_zone, status`. It returns early, without a lock, when the new row wouldn't count, when an update's old row already counted for the same team and year, when `private.team_has_feature(team, 'unlimited_games')`, or for a mirror insert (`paired_game_id is not null` and `coalesce(auth.role(), 'service_role') = 'service_role'`). Otherwise it takes a per-team advisory lock (key prefix `team_games:`), recounts, and at 10 or more raises P0001 with HINT `game_limit_reached` and DETAIL the year.

- [ ] **Step 1: Write the pgTAP test**, using `pg_temp.error_hint` from `staff-seat-limit.test.sql`. Free team F has 10 games in 2027:

| Statement | Expected hint |
|---|---|
| the 10th insert | null |
| an 11th insert in 2027 | `game_limit_reached` |
| an insert in 2028 | null |
| moving that 2028 game to 2027 | `game_limit_reached` |
| `2028-01-01 04:00Z` in `America/New_York` (December 31 local) | `game_limit_reached` |
| changing the notes, or the time within 2027, of a counted game | null |
| cancelling an unplayed game, then an insert | null, null |
| un-cancelling that game | `game_limit_reached` |
| cancelling a game with a `game_events` row, then an insert | null, `game_limit_reached` |
| an insert with `league_game_id` | null |
| deleting that `league_games` row while F is full | null |
| a mirror insert (`paired_game_id` set) as service role | null |
| the same insert with JWT role `authenticated` | `game_limit_reached` |
| starting, then completing, a scheduled game while F is over the limit | null, null |
| an 11th insert for a Starter team, and for a tournament-only team | null, null |

- [ ] **Step 2: Write the Jest tests.** `createGame` and `updateGame`, when the write fails with that hint and `details: '2027'`, answer `{ ok: false, code: 'conflict', error: "This team's plan includes 10 games a year, and 2027 is full. Upgrade to add more." }`. `loadGameUsage` returns `{ used: 7, limit: 10, year: 2027 }` for an RPC answer of 7, and null for null or an error.
- [ ] **Step 3: Run the Jest tests; see them fail.** `pnpm --filter web test "game-limit|create-game|update-game"`
- [ ] **Step 4: Implement** the migration and `game-limit.ts`, and map the refusal in both services before their generic error.
- [ ] **Step 5: Show the count** on the web New game page when `loadGameUsage` for the current year answers: "7 of 10 games used in 2026", and at 10 add "Upgrade to add more." Don't disable the form, since the game may be for another year. The phone already shows a `conflict` message; add no UI there.
- [ ] **Step 6: Write the race test** in the shape of `channel-concurrency.mjs`: a Free team with 9 games and two connections each inserting one. The first commits, and the second must wait and then fail with `game_limit_reached`. Add a CI step after the channel one, with the same `if`.
- [ ] **Step 7: Verify** with the Step 3 command and `pnpm type-check`. Expected: PASS.
- [ ] **Step 8: Commit** `feat(games): limit Free teams to 10 games a year`

---

### Task 4: Tournaments follow the plan

**Files:**
- Create: `supabase/migrations/20270104000003_tournament_plan_check.sql`, `apps/web/src/lib/tournaments/tournament-access.ts` and its test
- Modify (web, under `apps/web/src/`): `lib/workspace/sidebar-menu.ts`, `app/(app)/layout.tsx`, `app/(app)/tournaments/{page.tsx,actions.ts,new/page.tsx,[tournamentId]/page.tsx}`, `lib/services/tournaments/load-tournament.ts`, `lib/services/games/create-game.ts`, `app/(app)/games/new/page.tsx`
- Modify (mobile, under `apps/mobile/`): `src/features/tournaments/tournaments-api.ts`, `src/features/navigation/more-rows.ts`, `app/(tabs)/more/index.tsx`, `app/(tabs)/more/tournaments/{index,new}.tsx`
- Test: `supabase/tests/database/tournament-creation.test.sql`, `sidebar-menu` tests, `load-tournament.test.ts`, `create-game` tests, mobile `tournament-screens.test.tsx` and `more-rows` tests

**Interfaces:**
- Consumes: `private.team_has_feature`, `Feature.TOURNAMENTS`, `requireTeamFeature`.
- Produces: `tournamentTeamIds(db: SupabaseClient, teamIds: string[]): Promise<Set<string>>` (the given teams that have the feature); `SidebarMenuInput.showTournaments: boolean`; mobile `showsTournaments(memberships: Pick<TeamMembership, 'features'>[]): boolean` and `tournamentsForTeams(tournaments, memberships)`.

**The rule in `create_tournament`**, right after the existing role checks and after the replay of a repeated request id. An existing team needs `team_has_feature(v_team_id, 'tournaments')`. A new team needs the caller to be a platform admin, or an active `head_coach`, `assistant_coach` or `athletic_director` on a team that has the feature and whose plan source isn't `'tournament'`, so one old tournament team can't keep producing free ones. The refusal is P0001, HINT `tournaments_not_in_plan`, with one of these messages:
- existing team: "This team's plan doesn't include Tournaments."
- new team: "Creating a tournament team needs a coaching role on a team whose plan includes Tournaments."

- [ ] **Step 1: Extend the pgTAP test:** a Free team entered as `existing` is refused; a Starter team is accepted; a `new` team from a Free coach is refused, from a Starter assistant coach accepted, from a platform admin accepted; a coach whose only team is tournament-only is refused; repeating an accepted request id after the plan lapses still returns the first result.
- [ ] **Step 2: Write the failing Jest tests:**
  - Sidebar: Tournaments is absent with `showTournaments: false`, in the team menu and for a user with no team.
  - `loadTournament` answers `forbidden`, "This team's plan doesn't include Tournaments.", after authorizing (a stranger still gets `not_found`).
  - `createGame` with a `tournamentId` answers the same; without one it isn't checked.
  - Mobile: `showsTournaments` is true when any membership has the feature, whichever team is active; `tournamentsForTeams` keeps only tournaments whose team has it; the More row needs `showsTournaments` and `showsStaffRows`.
- [ ] **Step 3: Run them; see them fail.** `pnpm --filter web test "sidebar-menu|tournament|create-game"` and `pnpm --filter mobile test "tournament|more-rows"`
- [ ] **Step 4: Implement the web.** The layout sets `showTournaments` from the features of all the user's active teams, true for platform admins. The list page selects `tournament_teams(team_id)` and drops tournaments whose team lacks the feature. The detail page and `/games/new?tournamentId=` answer 404. The new-tournament page offers only teams with the feature, and shows "Tournaments are included from the Starter plan." with no form when the user has none and isn't a platform admin. The action returns the message of an error with HINT `tournaments_not_in_plan`.
- [ ] **Step 5: Implement the phone** the same way from `memberships[].features`. `fetchTournaments` also selects `tournament_teams(team_id)`. The + button is hidden when no team qualifies. `createTournament` passes that HINT's message through.
- [ ] **Step 6: Leave RLS on `tournaments` alone.** Scoring a tournament game already on the schedule reads its lineup rules through it.
- [ ] **Step 7: Verify** with the Step 3 commands and `pnpm type-check`. Expected: PASS.
- [ ] **Step 8: Commit** `feat(tournaments): include tournaments from the Starter plan`

---

### Task 5: Facilities follow the plan

**Files:**
- Create: `supabase/migrations/20270104000004_facility_plan_check.sql`, `supabase/tests/database/facility-plan.test.sql`
- Modify: `apps/web/src/lib/services/facilities/facilities.ts`, `apps/web/src/app/(app)/schedule/page.tsx`, `apps/mobile/app/(tabs)/more/index.tsx`, `apps/mobile/app/(tabs)/more/facilities/index.tsx`
- Test: `apps/web/src/lib/services/facilities/__tests__/facilities.test.ts`, the mobile More screen test

**Interfaces — Consumes:** `private.team_has_feature`, `requireTeamFeature`, `Feature.FACILITIES`.

- [ ] **Step 1: Write the pgTAP test.** As a coach of a Free team through RLS, inserting or updating a facility or booking raises HINT `facilities_not_in_plan`, and deleting one succeeds. As a coach of a Starter team, all succeed.
- [ ] **Step 2: Write the failing Jest tests.** Each facility service answers `forbidden`, "This team's plan doesn't include Facilities.", for an authorized coach without the feature. A stranger gets the answer they get today. The More row is absent without the feature.
- [ ] **Step 3: Run them; see them fail.** `pnpm --filter web test facilities` and `pnpm --filter mobile test more`
- [ ] **Step 4: Implement.** BEFORE INSERT OR UPDATE row triggers on `facilities` and `facility_bookings` (the booking's team comes from its facility). Call `requireTeamFeature` in every service after its existing authorization. The web `/schedule` page redirects to `/games` without the feature. The phone row and screen use `useCan(Feature.FACILITIES)`.
- [ ] **Step 5: Verify** with the Step 3 commands and `pnpm type-check`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(facilities): include facilities from the Starter plan`

---

### Task 6: Pricing page and plan wording

**Files:**
- Modify (under `apps/web/src/`): `lib/pricing/pricing-plans.ts`, `app/pricing/page.tsx`, `app/contact/{page,ContactForm}.tsx`, `app/(app)/organization/[orgSlug]/registration/RegistrationSetupClient.tsx`, and the home and About pages where they promise parents or tournaments for free
- Test: `lib/pricing/__tests__/pricing-plans.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
const model = buildPricingModel(DEFAULT_TIER_FEATURES);
expect(model.plans.map((p) => [p.name, p.price.amount])).toEqual([
  ['Free', '$0'], ['Starter', '$3.99'], ['Pro', '$5.99'], ['All-Star', '$7.99'],
]);
expect(model.plans.find((p) => p.featured)?.name).toBe('Pro');
expect(model.plans[0].highlights).toEqual(expect.arrayContaining(['10 games a year', 'Up to 3 coaching staff']));
expect(model.plans[0].highlights).not.toContain('Tournaments');
expect(model.plans[1]).toMatchObject({
  buildsOn: 'Free', highlights: ['Unlimited games', 'Tournaments', 'Facilities', 'Parent access'],
});
expect(model.plans[2].highlights).toContain('Unlimited coaching staff');
expect(row('unlimited_games').label).toBe('Games');
expect(row('unlimited_games').cells).toEqual({ free: '10 a year', starter: 'Unlimited', pro: 'Unlimited', all_star: 'Unlimited' });
```

  `row(key)` finds a row across `model.sections`.
- [ ] **Step 2: Run it; see it fail.** `pnpm --filter web test pricing`
- [ ] **Step 3: Implement.** Remove the `tournaments` entry from `CORE_INCLUDED` and end the `roster_schedule` description with "and a calendar feed". Add a `Schedule` section after `core`. Treat `unlimited_games` as `unlimited_staff` is treated, with its own Free line. Taglines:
  - Free: "Try it with your team: roster, scoring and stats for up to 10 games a year."
  - Starter: "A full season for your team, with parents, tournaments and facility bookings."
  - Pro and All-Star: today's Starter and Pro taglines.
- [ ] **Step 4: Update the copy.** On the pricing page, the intro ends "Every team starts free with its roster, scoring and stats for 10 games a year. Upgrade for a full season with parents and tournaments, then for messaging, practice planning, compliance and scouting." The metadata names all four plans. The leagues paragraph says league management comes with All-Star. The grid minimum drops to 230px so four cards fit one row. The registration note reads "Custom questions are included on Pro and All-Star plans."
- [ ] **Step 5: Find leftovers.** `grep -rnE "\b(Starter|Pro) (plan|and Pro)|never pay|Free teams" apps packages --include='*.ts' --include='*.tsx'`. Every hit must be true under the new matrix. "Player Pro" keeps its name.
- [ ] **Step 6: Verify** the test, then look at `/pricing` at desktop and phone widths, in Light and Dark. Expected: four cards, and a table that scrolls inside its card on a phone.
- [ ] **Step 7: Commit** `feat(pricing): show the four plans`

---

### Task 7: Billing pages and change review

**Files:**
- Modify: `packages/shared/src/utils/plan-change.ts`, `packages/shared/src/constants/plan-change-copy.ts`; under `apps/web/src/`: `lib/billing/plan-offers.ts`, `lib/services/billing/{load-billing,preview-change}.ts`, `components/billing/BillingPage.tsx`
- Test: `plan-change.test.ts`, `plan-change-copy.test.ts`, `plan-offers`, `load-billing` and `BillingPage` tests

**Interfaces — Produces:** `PLAYER_PROFILES_TIER = SubscriptionTier.ALL_STAR`, exported from `plan-change.ts`. It replaces every `SubscriptionTier.PRO` comparison that decides whether player profiles are sold or given.

- [ ] **Step 1: Write the failing tests:**
  - `buildBill` for All-Star with profiles, 2 teams and 5 players, monthly: total `2 * 799 + 5 * 199`. For Pro with `playerProfiles: true`: teams only.
  - Free offers Starter, Pro and All-Star. The profiles offer reads "Review All-Star", and the page says "Needs the All-Star plan."
  - A tournament-only team with no plan of its own, or only a Free record, loads as `{ kind: 'covered', by: <tournament name>, tier: 'starter' }`, with Pro and All-Star offered.
  - `PLAN_CHANGE_COPY` has exactly the lines below.

| Feature | Team loss (organization: "Your teams…" / "for your teams") | Data |
|---|---|---|
| `unlimited_games` | You can add up to 10 games a year. Games already on the schedule stay and can be scored. | Kept. |
| `tournaments` | Tournaments are hidden for your team and no new ones can be entered. Tournament games already on the schedule can still be scored. | Kept. |
| `facilities` | Facility bookings are hidden for your team and no new ones can be made. | Kept. |

- [ ] **Step 2: Run them; see them fail.** `pnpm --filter @baseball/shared test plan-change` and `pnpm --filter web test billing`
- [ ] **Step 3: Implement.** In `loadTeamBilling`, read `entity_plans` for the team. When its source is a tournament, treat it as the covering plan unless a league's is higher. A Free record of the team's own is then `covered`, not `held_back`. The parent access lines stay as they are: until pull request 3, parents already linked do keep access.
- [ ] **Step 4: Verify** with the Step 2 commands and `pnpm type-check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): offer and review the four plans`

---

### Task 8: Documentation, full check and release steps

**Files:** Modify `CLAUDE.md`, `docs/superpowers/runbooks/production-setup.md`, `docs/superpowers/specs/2026-12-11-plan-matrix-and-pricing-design.md` (a line pointing to the new spec)

- [ ] **Step 1: Update `CLAUDE.md`:** SubscriptionPlan, PlanFeature, PlanMatrix, PricingPage, Billing, TournamentCreatorSeat, MeCapabilities (`tier` and `plan`), new GameLimit and tournament-team entries, and a Database bullet for each migration.
- [ ] **Step 2: Add the release steps to the runbook**, in this order:
  1. Save each team's enabled features: `select t.id, f.feature from teams t, lateral resolve_entity_features('team', array[t.id]) f where f.enabled order by 1, 2`.
  2. With Chance's go-ahead, apply `20270104000000` to `…04` in order, and reconcile `schema_migrations` versions to the file names.
  3. Run the query again: every team has exactly its earlier features plus `unlimited_games`, `tournaments` and `facilities`. If not, stop before merging.
  4. Merge, which deploys the web. Change no plan in the admin pages until it's live.
  5. Redeploy `pitch-count-calculator`, `message-notifications` and `practice-notifications-dispatch`, each with `--no-verify-jwt`.
  6. Publish the phone update with `update:publish`, `preview` channel first.
- [ ] **Step 3: Run everything.** `pnpm type-check && pnpm lint && pnpm test && pnpm --filter mobile runtime:check && deno test --allow-env --allow-read supabase/functions`. Expected: PASS, and `runtime:check` reports no native change.
- [ ] **Step 4: Commit** `docs(plans): document the four plans and their release`
- [ ] **Step 5: Run a CodeRabbit review** (required by `CLAUDE.md`), fix what is real, then open the pull request. The database tests run there for the first time, so expect to fix failures before it is ready.
