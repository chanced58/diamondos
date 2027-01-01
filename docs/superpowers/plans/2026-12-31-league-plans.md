# League Plans Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sell leagues their own Starter, Pro and All-Star plans: a base fee once per organization plus a lower price per team, with the league tools in all three, shown at `/pricing/leagues`.

**Architecture:** A one-column table, `plan_league_features`, lists what every paid league or organization plan adds to its tier. `resolve_entity_features` reads it whenever the plan that decides an entity's tier belongs to a league or organization, so every existing check follows. Bills gain a base-fee line for organizations, and the pricing page is built from the same tier map and prices as `/pricing` and Billing.

**Tech Stack:** Postgres (Supabase migrations, pgTAP), TypeScript, Next.js 14, Jest.

**Spec:** `docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md`, section **League plans**. This is pull request 2 of 4. Not here: parent notices and end of access, the Tournament Pro pack, taking payments.

## Global Constraints

- Cents a month. League base: Starter 1999, Pro 2999, All-Star 3999. League per team: Starter 199, Pro 299, All-Star 399. Team plans are unchanged: 0, 399, 599, 799. Player profiles 199 a player, All-Star only.
- The base fee is charged once per organization, however many leagues it runs. A one-league organization pays the same prices. At least one team is billed. A year is twelve months, base fee included.
- League tools means the feature `league_management`. Every paid league or organization plan has it. A **team's own** plan has it only on All-Star.
- `league_wide_stats` stays All-Star only; `custom_registration_form` stays Pro and All-Star.
- No Free league plan is sold or shown as one. A league without a paid plan keeps its public page, standings, awards and registration.
- An override still beats every plan.
- No price or purchase link in the mobile app. No mobile change is needed: the phone follows the features `/me` sends.
- New tables: RLS on, no policies, all revoked from `anon, authenticated`. SQL functions: `security definer`, `set search_path = ''`, execute revoked from `public, anon, authenticated`.
- pgTAP runs in CI only. Apply no migration to production without Chance's go-ahead.
- Colors: themed classes or `var(--app-*)` only (`no-raw-colors` test). Server files create Supabase clients with `@/lib/supabase/stateless-client`.

## Review Focus

1. A team with its own Starter plan in a league on Pro: the league has the tools, but the team's own features don't gain `league_management` (Task 1).
2. A platform admin takes League management off All-Star: the confirm count leaves out leagues that keep it through their league plan (Task 1).
3. The feature resolver fails for a Starter league: its announcements and sponsors keep showing (Task 1).
4. An organization whose teams all pay for their own plans: billed the base fee and one team, not $0 (Task 2).
5. A visitor clears the team-count box, or types 0, -3 or 2.5: no `NaN` or negative total (Task 3).

---

### Task 1: League tools on every paid league plan

**Files:**
- Create: `supabase/migrations/20270105000000_league_plan_features.sql`, `supabase/tests/database/league-plan-features.test.sql`
- Modify (shared, database): `packages/shared/src/constants/tiers.ts`, `packages/database/src/types/supabase.ts`
- Modify (web, under `apps/web/src/`): `lib/team-tier.ts`, `lib/features/effective-features.ts`, `lib/services/plan-features/plan-matrix.ts`, `app/(app)/admin/plans/PlanMatrix.tsx`, `app/(app)/admin/features/[entityType]/[entityId]/FeatureOverrideRow.tsx`
- Test: `packages/shared/src/constants/__tests__/feature-catalog.test.ts`, and under `apps/web/src/`: `lib/__tests__/team-tier.test.ts`, `lib/features/__tests__/effective-features.test.ts`, `lib/services/plan-features/__tests__/plan-matrix.test.ts`

**Interfaces — Produces:**
- `LEAGUE_PLAN_FEATURES: ReadonlySet<Feature>` in `@baseball/shared`, holding only `Feature.LEAGUE_MANAGEMENT`.
- Table `public.plan_league_features (feature text primary key references public.plan_features (key) on delete cascade)`.
- `resolve_entity_features` can answer `source = 'league_plan'`, with the plan's owner as the source entity.
- `resolveTeamPlan(db, teamId): Promise<{ tier: SubscriptionTier; fromLeague: boolean }>` in `team-tier.ts`; `resolveTeamTier` returns its `tier`.
- `PlanMatrix` (the service's type) gains `leaguePlanFeatures: Feature[]`.

**The rule.** With no override deciding, a team-scoped feature is on when the tier includes it, **or** when it is in `plan_league_features`, the deciding plan's owner is a `league` or `organization`, and its tier is above `free`. When both are true `source` is `league_plan`, not `tier`: taking the feature off the tier wouldn't take it from that entity, and `previewTierFeatureRemoval` counts `tier` rows.

- [ ] **Step 1: Write the pgTAP test** `league-plan-features.test.sql`. Fixtures as in `plan-features.test.sql`. It asserts, for `league_management` unless another feature is named:

| Setup | Entity | Enabled, source |
|---|---|---|
| Organization O (two leagues) on Starter | O; its league A; team in A with no plan | true, `league_plan`, owner O |
| Same | team in A: `league_wide_stats`, `custom_registration_form` | false, `none` |
| O on Pro | O: `custom_registration_form` | true, `tier` |
| O on All-Star | league A | true, `league_plan` |
| One-league organization, plan stored on its league, Starter | the organization, the league, its team | true, `league_plan`, owner the league |
| Team with its own active Starter plan, in league A of O on Pro | the team; league A | false; true |
| Team with its own All-Star plan, in no league | the team | true, `tier` |
| Tournament-only team, no league | the team | false |
| O with a Free record; O `past_due` on Pro | O and A | false |
| O on Starter, force-off override on league A | A and its team; O | false, `override` / `inherited_override`; true |

  Also: the table holds exactly `league_management`, and `anon` and `authenticated` can't select from it.

- [ ] **Step 2: Write the failing Jest tests**

```ts
// feature-catalog.test.ts: the constant and the migration's seed are the same set.
it('should add league management to every paid league plan, as the database does', () => {
  const sql = readFileSync(join(MIGRATIONS_DIR, '20270105000000_league_plan_features.sql'), 'utf8');
  expect(quotedKeys(statementIn(sql, 'insert into public.plan_league_features'))).toEqual([...LEAGUE_PLAN_FEATURES]);
  expect([...LEAGUE_PLAN_FEATURES]).toEqual([Feature.LEAGUE_MANAGEMENT]);
});

// team-tier.test.ts, with the file's existing mocks
it('should say when the plan comes from the league', async () => {
  // own Starter record                      -> { tier: STARTER, fromLeague: false }
  // no record, league on Pro                -> { tier: PRO, fromLeague: true }
  // no record, no league, tournament-only   -> { tier: STARTER, fromLeague: false }
  // no record, league with no plan          -> { tier: FREE, fromLeague: false }
});

// effective-features.test.ts, with the RPC failing
it('should keep league tools for a paid league plan when the resolver fails', async () => {
  // league on Starter: has LEAGUE_MANAGEMENT, lacks LEAGUE_WIDE_STATS
  // organization on Starter: has LEAGUE_MANAGEMENT
  // team covered by a Starter league: has it; team on its own Starter: lacks it
  // league on Free: lacks it
});

// plan-matrix.test.ts
it('should leave leagues that keep a feature through their league plan out of the removal count', async () => {
  // resolver rows for LEAGUE_MANAGEMENT on all_star: one team source 'tier', one league source 'league_plan'
  // previewTierFeatureRemoval({ tier: 'all_star', feature: LEAGUE_MANAGEMENT }) -> { affected: 1, graceDays: null }
});
it('should list what every paid league plan adds', async () => {
  // plan_league_features.select -> [{ feature: 'league_management' }]
  // loadPlanMatrix(...).data.leaguePlanFeatures -> [Feature.LEAGUE_MANAGEMENT]
});
```

- [ ] **Step 3: Run them; see them fail.** `pnpm --filter @baseball/shared test feature-catalog` and `pnpm --filter web test "team-tier|effective-features|plan-matrix"`
- [ ] **Step 4: Write the migration.** Create and seed the table. Re-create `public.resolve_entity_features` from its newest definition, in `20261221000002_admin_search_entities.sql`, changing only the `enabled` and `source*` cases and adding:

```sql
left join public.plan_league_features lf
  on lf.feature = cat.feature_key
 and cat.feature_scope = 'team'
 and p.plan_owner_type in ('league', 'organization')
 and p.plan_tier > 'free'
```

  Update its comment to name the new source, and add the table to `supabase.ts` by hand, beside `plan_tier_features`.
- [ ] **Step 5: Implement the TypeScript.** `fallbackFeatures` adds `LEAGUE_PLAN_FEATURES` for a league or organization above Free, and for a team when `fromLeague`. `FeatureOverrideRow` words `league_plan` as `with every league plan, from <owner type> <owner name>`. `/admin/plans` shows one read-only line above the table: `Every paid league and organization plan also includes: League management.`
- [ ] **Step 6: Leave the edge functions alone.** They check only pitch count compliance, push notifications and the two channel features, none of which a league plan adds. The spec's "edge fallbacks matching" therefore needs no change.
- [ ] **Step 7: Verify** with the Step 3 commands and `pnpm type-check`. Expected: PASS.
- [ ] **Step 8: Commit** `feat(plans): include league tools in every paid league plan`

---

### Task 2: League prices, bills and contact choices

**Files:**
- Create: `supabase/migrations/20270105000001_league_lead_plans.sql`
- Modify: `packages/shared/src/utils/plan-change.ts`, and under `apps/web/src/`: `lib/billing/{prices,format}.ts`, `lib/leads/lead-input.ts`, `lib/services/billing/preview-change.ts`, `components/billing/{BillLines,BillingPage,PlanChangeReview}.tsx`
- Test: `packages/shared/src/utils/__tests__/plan-change.test.ts`, `supabase/tests/database/four-plan-matrix.test.sql` (its lead assertions), and under `apps/web/src/`: `lib/services/billing/__tests__/preview-change.test.ts`, `components/billing/__tests__/*.test.tsx`, `lib/leads/__tests__/`

**Interfaces — Produces:**

```ts
/** Cents a month. */
export interface BillPrices {
  perTeam: Record<SubscriptionTier, number | null>;
  /** Organizations: a base fee once, and their own price per team. */
  league: { base: Record<SubscriptionTier, number | null>; perTeam: Record<SubscriptionTier, number | null> };
  perPlayer: number | null;
}
export interface BillLine {
  kind: 'base' | 'teams' | 'players';
  label: string;
  quantity: number;
  unitCents: number;
  totalCents: number;
}
export function buildBill(
  owner: BillingOwnerType, selection: PlanSelection, teams: number, players: number, prices: BillPrices,
): { lines: BillLine[]; totalCents: number } | null;

// apps/web/src/lib/billing/format.ts
export function contactHref(owner: BillingOwnerType, tier: SubscriptionTier): string;
```

- `LEAD_PLAN_INTERESTS` gains `league_starter`, `league_pro`, `league_all_star`, before `league`. Labels: `League Starter`, `League Pro`, `League All-Star`. `league` stays as `League or organization`, since stored leads use it.

- [ ] **Step 1: Write the failing tests**

```ts
// plan-change.test.ts. `prices` gains league: { base: 0/1999/2999/3999, perTeam: 0/199/299/399 }.
it.each([
  // tier, teams, total cents a month
  [STARTER, 1, 2198], [STARTER, 9, 3790], [STARTER, 10, 3989], [STARTER, 22, 6377],
  [PRO, 1, 3298], [PRO, 9, 5690], [PRO, 10, 5989], [PRO, 22, 9577],
  [ALL_STAR, 1, 4398], [ALL_STAR, 9, 7590], [ALL_STAR, 10, 7989], [ALL_STAR, 22, 12777],
])('should bill an organization on %s with %i teams %i cents', (tier, teams, total) => {
  expect(buildBill('organization', sel(tier), teams, 0, prices)?.totalCents).toBe(total);
});
it('should cost less than separate team plans from 10 teams, on every plan', () => {
  for (const tier of [STARTER, PRO, ALL_STAR]) {
    const cost = (owner: BillingOwnerType, teams: number) => buildBill(owner, sel(tier), teams, 0, prices)!.totalCents;
    expect(cost('organization', 10)).toBeLessThan(cost('team', 1) * 10);
    expect(cost('organization', 9)).toBeGreaterThan(cost('team', 1) * 9);
  }
});
it('should put the base fee first, once, and bill at least one team', () => {
  expect(buildBill('organization', sel(PRO), 0, 0, prices)?.lines).toEqual([
    { kind: 'base', label: 'League base fee', quantity: 1, unitCents: 2999, totalCents: 2999 },
    { kind: 'teams', label: 'Teams', quantity: 1, unitCents: 299, totalCents: 299 },
  ]);
});
it('should bill twelve months of everything for a year', () => {
  expect(buildBill('organization', sel(ALL_STAR, 'yearly', true), 12, 140, prices)?.totalCents)
    .toBe((3999 + 12 * 399 + 140 * 199) * 12);
});
it('should have no bill when the base fee is not set', () => {
  const unset = { ...prices, league: { ...prices.league, base: { ...prices.league.base, [PRO]: null } } };
  expect(buildBill('organization', sel(PRO), 3, 0, unset)).toBeNull();
});
```

  Existing calls in that file pass `'team'` and keep their totals; their expected lines gain `kind`. In the web tests:
  - `preview-change`: an organization with two leagues and 3 counted teams moving to Pro is billed one base line and `3 × 299`. The existing assertion at `lines[0]` (2 teams at 399) becomes a base line of 1999 and a teams line of 2 at 199.
  - `BillingPage`: an organization's Starter card reads `$19.99 base + $1.99 per team, per month`, a team's still reads `$3.99 per team, per month`, and the base line shows no `1 ×`.
  - `billing-links`: an organization's contact link is `/contact?plan=league_pro`, a team's is `/contact?plan=pro`, and Free is `/contact` for both.
  - Leads: `parseLeadPlan('league_all_star')` is accepted.
  - pgTAP: `leads` and `lead_inquiries` accept the three new values and still refuse `'gold'`.

- [ ] **Step 2: Run them; see them fail.** `pnpm --filter @baseball/shared test plan-change` and `pnpm --filter web test "billing|preview-change|lead"`
- [ ] **Step 3: Write the migration:** replace `leads_plan_interest_check` and `lead_inquiries_plan_interest_check` with the list in `20270104000001_four_plan_matrix.sql` plus the three values.
- [ ] **Step 4: Implement.** Pass `page.owner.type` and `data.owner.type` as the owner. `PlanPrice` finds the teams line by `kind`, not by position. The bill of an organization set by hand stays hidden, as now.
- [ ] **Step 5: Verify** with the Step 2 commands and `pnpm type-check`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(billing): price league plans with a base fee per organization`

A league that keeps its own plan inside a larger organization pays its own base fee. No page shows that bill today: its teams are already left out of the organization's (`billable_teams`), and platform admins set such plans by hand. Nothing to build for it here.

---

### Task 3: `/pricing/leagues`

**Files:**
- Create (under `apps/web/src/`): `app/pricing/leagues/page.tsx`, `app/pricing/leagues/LeagueCostCalculator.tsx`, `components/pricing/{PricingSwitch,PriceTag,PlanCard,ComparisonTable}.tsx`, `lib/pricing/league-pricing.ts`
- Modify: `app/pricing/page.tsx`, `lib/pricing/{pricing-plans,load-pricing}.ts`
- Test: `lib/pricing/__tests__/{pricing-plans,league-pricing}.test.ts`, `app/pricing/leagues/__tests__/LeagueCostCalculator.test.tsx`

**Interfaces:**
- Consumes: `LEAGUE_PLAN_FEATURES` and `plan_league_features` (Task 1); `buildBill('organization', …)`, `BILLING_PRICES.league` and `contactHref('organization', tier)` (Task 2).
- Produces:
  - `LEAGUE_TIERS = [STARTER, PRO, ALL_STAR]`
  - `buildPricingSections(tierFeatures, tiers = APP_TIERS)`: rows have cells only for `tiers`.
  - `buildLeaguePricingModel(tierFeatures: TierFeatureMap, leagueFeatures: ReadonlySet<string>): { plans: LeaguePlanCard[]; sections: PricingSection[] }`, where `LeaguePlanCard` is `PricingPlanCard` with `price` replaced by `base: PlanPrice; perTeam: PlanPrice`.
  - `loadLeaguePricingModel()`: reads both tables. A failed read falls back to the shared constants and reports `pricing.load`.
  - `parseTeamCount(value: string): number | null`: whole numbers from 1 to 500, else null.

**What the page says.** Only what the app does today:

| Section | Rows | Starter | Pro | All-Star |
|---|---|---|---|---|
| League tools | Schedule builder and league games; Playing fields; Announcements & sponsors; Import past seasons | ✓ | ✓ | ✓ |
| | Custom registration form | from the tier map | | |
| | League-wide stats | from the tier map | | |
| Every league | Public league page; Standings and leaders; Awards; Online registration | ✓ | ✓ | ✓ |
| What each team gets | the team sections of `/pricing`, without its Leagues section | from the tier map | | |

The League tools rows with fixed ticks follow `league_management`: a tier shows them when its tier map or `leagueFeatures` includes it. The schedule row's description says it is for leagues that schedule their own games.

- [ ] **Step 1: Write the failing tests**

```ts
// league-pricing.test.ts, with the default tier map and LEAGUE_PLAN_FEATURES
it('should show three plans with a base and a per-team price', () => {
  expect(model.plans.map((p) => [p.name, p.base.amount, p.perTeam.amount])).toEqual([
    ['Starter', '$19.99', '$1.99'], ['Pro', '$29.99', '$2.99'], ['All-Star', '$39.99', '$3.99'],
  ]);
  expect(model.plans.map((p) => p.ctaHref)).toEqual(
    ['/contact?plan=league_starter', '/contact?plan=league_pro', '/contact?plan=league_all_star']);
});
it('should include the league tools on every plan and league-wide stats only on All-Star', () => {
  expect(row('schedule_builder').cells).toEqual({ starter: true, pro: true, all_star: true });
  expect(row(Feature.LEAGUE_WIDE_STATS).cells).toEqual({ starter: false, pro: false, all_star: true });
  expect(row(Feature.CUSTOM_REGISTRATION_FORM).cells).toEqual({ starter: false, pro: true, all_star: true });
});
it('should tick a league tool only where the tier or the league plans include it', () => {
  // leagueFeatures empty: schedule_builder cells are { starter: false, pro: false, all_star: true }
});

// LeagueCostCalculator.test.tsx
it('should work out each plan for the number of teams', () => {
  // starts at 10 teams: $39.89, $59.89, $79.89 per month; type 22: $63.77, $95.77, $127.77
});
it.each(['', '0', '-3', '2.5', '501', 'abc'])('should ask for a team count instead of a total for "%s"', (typed) => {
  // no "$" total, no "NaN"; shows "Enter 1 to 500 teams."
});
```

  In `pricing-plans.test.ts`: `/pricing`'s model is unchanged by the new `tiers` argument.

- [ ] **Step 2: Run them; see them fail.** `pnpm --filter web test pricing`
- [ ] **Step 3: Move the shared pieces** of `app/pricing/page.tsx` (`PriceTag`, `PlanCard`, `Cell` with `ComparisonTable`) into `components/pricing/` with no visible change, then build the page. Pro is the highlighted plan, as on `/pricing`. Keep `revalidate = 300` and page metadata.
- [ ] **Step 4: Add the switch.** `PricingSwitch` is two links, Teams and Leagues, with `aria-current="page"` on the current one, at the top of both pages. The "Running a league?" section of `/pricing` links to `/pricing/leagues`, and its last sentence becomes: `The schedule builder and the other league tools come with every league plan.`
- [ ] **Step 5: Say the rest on the page:** the base fee is charged once, however many leagues the organization runs; a team that pays for its own plan isn't counted; player profiles can be added to All-Star at `BILLING_PRICES.perPlayer` a player with a login; and a league with no plan still has everything under Every league.
- [ ] **Step 6: Verify** with the Step 2 command, `pnpm type-check` and `pnpm --filter web lint`. Then open both pages in a browser at 1280, 768 and 375 px, in Light and Dark: no overflow, and prices stay inside their cards.
- [ ] **Step 7: Commit** `feat(pricing): add the league pricing page`

---

### Task 4: Documentation, full check and release steps

**Files:** Modify `CLAUDE.md`, `docs/superpowers/runbooks/production-setup.md`, `docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md` (note that the edge functions needed no change)

- [ ] **Step 1: Update `CLAUDE.md`:** PlanFeature (the table, the rule and the `league_plan` source), PlanMatrix, SubscriptionPlan and Billing (league prices and the base fee; remove "planned, not built"), PricingPage, ContactLead, and a Database bullet for both migrations.
- [ ] **Step 2: Add "Releasing the league plans" to the runbook**, in this order:
  1. The pull request's CI is green, the `database` job included.
  2. Save every team's, league's and organization's enabled features, outside the repository.
  3. With Chance's go-ahead, apply `20270105000000` then `20270105000001`, and set their `schema_migrations` versions to the file timestamps.
  4. Compare. Expect **no differences**: the one organization and all 25 teams are on All-Star, which already has the league tools. Only `source` changes. If anything differs, don't merge.
  5. Merge, which deploys the web. Check `/pricing/leagues` and an organization's Billing page.
  6. No edge function deploy and no phone update.
- [ ] **Step 3: Run everything,** independent suites in parallel: `pnpm type-check`, `pnpm lint`, the shared, mobile and web tests (web in two shards), and `pnpm --filter mobile runtime:check`. Expected: PASS, no native change.
- [ ] **Step 4: Commit** `docs(plans): document league plans and their release`
- [ ] **Step 5: Run a CodeRabbit review**, fix what is real, then open the pull request. The database tests run there for the first time.
