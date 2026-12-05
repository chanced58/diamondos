# Organization and League Plans Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Platform admins set an organization's plan and each league's own plan by hand; a league gets the higher of the two, enforced in the database and read the same way by web, mobile `/me` and edge functions.

**Architecture:** Organizations get `subscriptions` rows (`entity_type = 'organization'`). Every team/league/organization plan write goes through one service-role SQL function, `set_subscription_plan`, which holds the rules (single-league redirect to the league, paid-league-needs-paid-org, no org downgrade under paid leagues, merge of a stray org record). `move_league_to_organization` merges plans so a move never loses access. Readers take the higher of the league's and the organization's records. The platform admin Organizations pages get a Plan control; Billing gains Organization.

**Tech Stack:** Postgres (Supabase migrations, pgTAP), Next.js 14 server actions, TypeScript, zod, jest, Deno tests.

**Spec:** `docs/superpowers/specs/2026-12-04-organization-plans-design.md`

## Global Constraints

- Tier order: `free < starter < pro < enterprise`; enterprise reads as Pro in the app (`toTier`, edge `normalizeTier`).
- "Paid" = tier ≠ `free` **and** status `active` or `trial`. "Open" record = status not `cancelled`/`expired` (the existing unique indexes' meaning).
- Plans stay platform-admin only; `subscriptions` RLS unchanged. `set_subscription_plan` and the merge helper are service-role only.
- Player subscriptions (`entity_type = 'player'`) keep their current direct writes; nothing here changes them.
- No data conversion in the migration; rule 5 (grandfathered paid leagues in unpaid multi-league orgs) is flagged in the UI only.
- Services follow `(db, actorUserId, input: unknown) → ServiceResult` (`lib/services/result.ts`), zod schema in `@baseball/shared`.
- Light theme only classes already used on these admin pages; no raw hex (`no-raw-colors` test).
- Migrations: the enum value goes in its own file before anything uses it. Per project memory: never run `supabase`/Docker locally; pgTAP runs in CI (`database` job). Applying to prod (the only environment) needs the user's explicit OK, then reconcile `schema_migrations.version` to the file timestamp; apply before merging (merge auto-deploys).
- Run `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md` after implementation; commit after each task (Conventional Commits, `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`).

## Review Focus

1. **A league moving out of a one-league automatic organization that (unexpectedly) holds an organization record** — expect the record to follow the league, not be cascade-deleted. Test: pgTAP case in Task 3.
2. **Billing "edit" of a grandfathered paid league in an unpaid multi-league org (price, notes, trial→active at the same tier)** — expect it to save; only raising the tier or making it paid is refused. Test: pgTAP cases in Task 2.
3. **Setting an organization's plan when it has exactly one league that also has its own record** — expect one plan, on the league, at the tier just set; no second open record. Test: pgTAP case in Task 2.
4. **A past_due / cancelled organization record** — expect it not to count as paid for rule 2 and not to lift leagues in readers. Test: `isPaidPlan` unit cases (Task 1) and `resolveLeagueTier` case (Task 4).
5. **A read error on the organization's record in a tier resolver** — expect fail-closed to the league's own tier or Free, logged, never a throw. Test: `resolveLeagueTier` case (Task 4).

---

### Task 1: Shared plan helpers and input schema

**Files:**
- Create: `packages/shared/src/utils/subscription-plan.ts`
- Create: `packages/shared/src/validation/subscription-plan.ts`
- Modify: `packages/shared/src/utils/index.ts`, `packages/shared/src/validation/index.ts` (export both)
- Test: `packages/shared/src/utils/__tests__/subscription-plan.test.ts`

**Interfaces:**
- Produces:
  - `type PlanTier = 'free' | 'starter' | 'pro' | 'enterprise'`; `type PlanStatus = 'active' | 'trial' | 'past_due' | 'cancelled' | 'expired'`; `type PlanRecord = { tier: PlanTier; status: PlanStatus }`
  - `PLAN_TIERS: readonly PlanTier[]` (in order), `PLAN_STATUSES: readonly PlanStatus[]`
  - `isPaidPlan(record: PlanRecord | null | undefined): boolean`
  - `higherTier(a: PlanTier, b: PlanTier): PlanTier`
  - `appliedLeagueTier(own: PlanRecord | null, organization: PlanRecord | null): PlanTier` — highest tier among the records that count (status active/trial), else `'free'`
  - `needsOrganizationPlan(leagueCount: number, organization: PlanRecord | null, ownPlans: Array<PlanRecord | null>): boolean` — true when `leagueCount >= 2`, the organization isn't paid, and some own plan is paid
  - `setPlanInputSchema` (zod): `{ entityType: 'team' | 'league' | 'organization'; entityId: uuid; tier: PlanTier; status: PlanStatus; subscriptionId?: uuid; details?: { billingContactName?: string|null; billingContactEmail?: string|null (email); trialStartsAt?, trialEndsAt?, startsAt?, endsAt?: string|null (ISO date/datetime); monthlyPriceCents?: number|null (int ≥ 0); notes?: string|null (≤ 2000) } }`; `type SetPlanInput`

- [ ] **Step 1: Write the failing tests** — `subscription-plan.test.ts`:
  - `isPaidPlan({tier:'pro',status:'active'})` and `{tier:'starter',status:'trial'}` → true; `{tier:'free',status:'active'}`, `{tier:'pro',status:'past_due'}`, `{tier:'pro',status:'cancelled'}`, `null` → false.
  - `higherTier('starter','pro') === 'pro'`, `higherTier('enterprise','pro') === 'enterprise'`, `higherTier('free','free') === 'free'`.
  - `appliedLeagueTier({tier:'starter',status:'active'}, {tier:'pro',status:'active'}) === 'pro'`; `appliedLeagueTier({tier:'pro',status:'active'}, {tier:'starter',status:'active'}) === 'pro'`; `appliedLeagueTier(null, {tier:'pro',status:'past_due'}) === 'free'`; `appliedLeagueTier(null, null) === 'free'`.
  - `needsOrganizationPlan(2, null, [{tier:'pro',status:'active'}, null]) === true`; same with `leagueCount 1` → false; with org `{tier:'starter',status:'active'}` → false; with all own plans free → false.
  - `setPlanInputSchema.safeParse({entityType:'player', …}).success === false`; `{entityType:'organization', entityId:<uuid>, tier:'enterprise', status:'trial'}` parses; `details.monthlyPriceCents: -1` fails.

- [ ] **Step 2: Run to verify it fails** — `pnpm --filter @baseball/shared test -- subscription-plan` → FAIL (module not found).
- [ ] **Step 3: Implement** the helpers and schema in the two files; export from the two index files.
- [ ] **Step 4: Run to verify it passes** — same command → PASS.
- [ ] **Step 5: Commit** — `feat(shared): add subscription plan helpers and setPlan schema`.

---

### Task 2: Organization plan records and `set_subscription_plan`

**Files:**
- Create: `supabase/migrations/20261207000000_organization_plan_entity.sql` (only `alter type public.billable_entity_type add value if not exists 'organization';`)
- Create: `supabase/migrations/20261207000001_organization_plans.sql`
- Create: `supabase/tests/database/organization-plans.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (subscriptions Row/Insert/Update gain `organization_id: string | null`; enum `billable_entity_type` gains `"organization"` in both places; `Functions` gains `set_subscription_plan`), `apps/web/src/app/(app)/admin/database-types.ts` if it re-declares subscriptions.

**Interfaces:**
- Produces (SQL):
  - `subscriptions.organization_id uuid references public.organizations(id) on delete cascade`, `idx_subscriptions_organization_id`, unique partial `idx_subscriptions_organization_unique_active on (organization_id) where organization_id is not null and status not in ('cancelled','expired')`.
  - `subscriptions_entity_check` rebuilt: each of team/league/player requires `organization_id is null`; `organization` requires `organization_id is not null and team_id, league_id, user_id is null`.
  - `private.merge_single_league_organization_plan(p_organization_id uuid) returns void` — no-op unless the organization has exactly one league and an open organization record O. If the league has an open record R: when O counts (active/trial) and (R doesn't count, or O's tier is higher), set R's tier and status to O's; fill each null billing field of R (contact name/email, the four dates, price, `zoho_account_id`, `zoho_deal_id`) from O; set O `status = 'cancelled'`, append to O.notes `Merged into <league name>'s plan on <YYYY-MM-DD>.` Otherwise convert O in place (`entity_type = 'league'`, `league_id = <league>`, `organization_id = null`).
  - `public.set_subscription_plan(p_entity_type text, p_entity_id uuid, p_tier public.subscription_tier, p_status public.subscription_status, p_details jsonb default '{}'::jsonb, p_subscription_id uuid default null) returns uuid` — security definer, `set search_path = ''`, execute to `service_role` only. Order:
    1. `p_entity_type` must be `team`, `league` or `organization`, else `22023` HINT `invalid_plan_entity`. Resolve the entity (404-style P0001 HINT `plan_entity_not_found`). For league/organization, lock the organization row `for update` and count its leagues.
    2. **Organization with exactly one league** → call the merge helper, then continue as entity `league` = that league (no rule-2 check).
    3. **League in a single-league organization** → call the merge helper; no rule-2 check.
    4. **League in a multi-league organization**: if the new plan is paid and the organization has no paid record, refuse (P0001, HINT `organization_plan_required`, message `Put the organization on a paid plan first.`) unless the league's current open record is paid and the new tier is not higher than its current tier.
    5. **Organization with 2+ leagues**, new plan not paid: if any league in it has an open paid record, refuse (P0001, HINT `leagues_have_paid_plans`, DETAIL = those league names joined with `', '` in name order).
    6. Write: if `p_subscription_id` is given, update that row (P0001 HINT `plan_subscription_mismatch` if it doesn't belong to the resolved entity); else update the entity's open record, or insert one. Set `tier`, `status`, and each billing column whose key is present in `p_details` (keys: `billing_contact_name`, `billing_contact_email`, `trial_starts_at`, `trial_ends_at`, `starts_at`, `ends_at`, `monthly_price_cents`, `notes`; a present key with JSON null clears). Return the row id.
- Consumes: nothing from other tasks.

- [ ] **Step 1: Write the failing pgTAP test** `organization-plans.test.sql` (follow `organizations.test.sql` for fixtures: users, an organization with two leagues "Multi Org", and a league created without an organization so it gets an automatic one). Cases, each a `throws_ok` / `is` / `lives_ok`:
  - an `organization` row with a `league_id` violates the check (`23514`); two open organization records for one org violate the unique index (`23505`).
  - league in Multi Org, org unpaid: `set_subscription_plan('league', L1, 'pro', 'active')` throws P0001 `Put the organization on a paid plan first.`
  - grandfathered: insert L1 a `pro/active` record directly, then `set_subscription_plan('league', L1, 'pro', 'trial', '{"notes":"x"}')` lives and `starter/active` lives; `('league', L2-with-starter-record, 'pro', 'active')` throws.
  - org `pro/active` on Multi Org lives; then L2 `pro/active` lives.
  - downgrade: `('organization', MultiOrg, 'free', 'active')` throws P0001 with DETAIL naming the paid leagues; also `('organization', MultiOrg, 'pro', 'past_due')` throws.
  - single-league org: `('organization', AutoOrg, 'starter', 'active')` writes a `league` record on its league (assert `entity_type`, `league_id`, no open organization record for AutoOrg).
  - single-league merge: insert an open `pro/active` organization record on AutoOrg directly while its league has an open `starter/active` record; `set_subscription_plan('league', AutoLeague, 'starter', 'active')` leaves exactly one open record (the league's) and the org record `cancelled`. (Merge runs first, lifting the league to pro, then the write sets starter: assert tier `starter`.)
  - `p_details` partial update: `'{"monthly_price_cents": 1500}'` changes the price and leaves `notes` untouched; `'{"notes": null}'` clears notes.
  - `authenticated` cannot execute `set_subscription_plan` (`throws_ok … '42501'` under `set local role authenticated`).
- [ ] **Step 2: Verify it fails** — pgTAP cannot run locally (no Docker). Check the file parses by reading it once more against `organizations.test.sql`'s style; it will fail in CI until Step 3 lands. Record expected plan count in `SELECT plan(n)`.
- [ ] **Step 3: Write both migrations** as specified above, with `comment on function` for both functions.
- [ ] **Step 4: Update the TypeScript types** listed under Files.
- [ ] **Step 5: Verify** — `pnpm type-check` → no errors. pgTAP verified by the CI `database` job after push.
- [ ] **Step 6: Commit** — `feat(db): add organization plans and set_subscription_plan`.

---

### Task 3: Keep plans with leagues when they move

**Files:**
- Create: `supabase/migrations/20261207000002_move_league_keeps_plan.sql` (`create or replace function public.move_league_to_organization` from `20261205000001`, plus the steps below; keep grants and comment, comment gains "Plans follow the league (see set_subscription_plan).")
- Modify: `supabase/tests/database/organization-plans.test.sql` (add cases; bump `plan(n)`)

**Interfaces:**
- Consumes: `private.merge_single_league_organization_plan(uuid)` (Task 2).
- Produces: unchanged signature `move_league_to_organization(p_league_id uuid, p_organization_id uuid default null) returns uuid`.

Additions to the function body:
- Lock the target organization `for update` (not `key share`) so plan merges serialize with `set_subscription_plan`.
- When `v_delete_old` is true, call the merge helper on the old organization **before** step 4 (it still has its one league), so an organization record there becomes the league's.
- After step 4: call the merge helper on the old organization (if not deleted) and on the target organization.

- [ ] **Step 1: Add failing pgTAP cases:**
  - a league with its own `pro/active` record moves from its automatic org into Multi Org (org unpaid) → move lives; the league's record is unchanged (still open, `league_id` same).
  - Review Focus 1: give an automatic org an open `pro/active` organization record directly, move its league into Multi Org → the old org is gone and the league holds an open `pro/active` league record.
  - Multi Org with an open `pro/active` org record and two leagues; move one league out to its own new organization (`p_organization_id` null) → Multi Org's remaining league holds an open `pro/active` league record (merged) and Multi Org's org record is `cancelled`.
- [ ] **Step 2: Write the migration** as above.
- [ ] **Step 3: Verify** — `pnpm type-check` (unchanged types); pgTAP in CI.
- [ ] **Step 4: Commit** — `feat(db): keep plans with leagues when they move`.

---

### Task 4: Read the higher plan everywhere

**Files:**
- Modify: `packages/database/src/queries/subscriptions.ts` — add `getSubscriptionForOrganization(client, organizationId): Promise<SubscriptionRow | null>` (open + active/trial, like the league one); add `organization_id` to `SubscriptionRow` and the selects.
- Modify: `apps/web/src/lib/league-tier.ts` — `resolveLeagueTier`
- Modify: `apps/web/src/lib/team-tier.ts` — `resolveTeamTier` uses `resolveLeagueTier` for step 2
- Modify: `supabase/functions/_shared/resolve-tier.ts`
- Test: `apps/web/src/lib/__tests__/league-tier.test.ts` (extend), `apps/web/src/lib/__tests__/team-tier.test.ts` (create if absent), `supabase/functions/_shared/resolve-tier.test.ts` (create)

**Interfaces:**
- Consumes: `higherTier`, `PlanTier` (Task 1); `toTier` (`lib/team-tier.ts`).
- Produces: `resolveLeagueTier(db, leagueId): Promise<SubscriptionTier>` = `toTier(higherTier(league own tier ?? 'free', organization tier ?? 'free'))`, reading the league's `organization_id` from `leagues`; each read fails closed separately (a failed organization read logs `[league-tier] … organization` and uses the league's own tier). Edge `resolveEffectiveTier(supabase, teamId)` same rule after the team's own record.

- [ ] **Step 1: Failing tests** — extend the fake db in `league-tier.test.ts` to answer `leagues` (organization id), and `subscriptions` by `entity_type`:
  - league `starter`, org `pro` → `PRO`; league `pro`, org none → `PRO`; league none, org `starter` → `STARTER`; org read throws, league `starter` → `STARTER` (Review Focus 5); both none → `FREE`.
  - `team-tier.test.ts`: team record `starter` wins over league→org `pro` (own record precedence unchanged); no team record, league none, org `pro` → `PRO`.
  - `resolve-tier.test.ts` (Deno, stub client like `require-internal.test.ts`): no team record, league none, org `pro` → `'pro'`; org `enterprise` → `'pro'`.
- [ ] **Step 2: Run to verify they fail** — `pnpm --filter web test -- league-tier team-tier`; `deno test supabase/functions/_shared/resolve-tier.test.ts`.
- [ ] **Step 3: Implement** the query, both resolvers and the edge resolver.
- [ ] **Step 4: Run to verify they pass** — same commands → PASS.
- [ ] **Step 5: Commit** — `feat(billing): a league gets the higher of its own and its organization's plan`.

---

### Task 5: `setPlan` service and the Billing page

**Files:**
- Create: `apps/web/src/lib/services/billing/plans.ts`
- Create: `apps/web/src/lib/services/billing/__tests__/plans.test.ts`
- Modify: `apps/web/src/app/(app)/admin/billing/actions.ts` — `createSubscription` / `updateSubscription` call `setPlan` for team, league and organization (player branch unchanged); update reads the row's entity first and passes `subscriptionId`.
- Modify: `apps/web/src/app/(app)/admin/billing/page.tsx`, `BillingClient.tsx` — `organizations(id, name)` join and dropdown; entity type `'organization'` in the filter, list label and create form.
- Modify: `apps/web/src/app/(app)/admin/leagues/actions.ts` — step 5's insert becomes `setPlan(db, user.id, { entityType: 'league', entityId: league.id, tier, status: 'active' })`, rolling back on failure as now.

**Interfaces:**
- Consumes: `setPlanInputSchema`, `SetPlanInput` (Task 1); `set_subscription_plan` (Task 2); `authorizePlatformAdmin` (`lib/services/organizations/authorize.ts`).
- Produces: `setPlan(db: SupabaseClient, actorUserId: string, input: unknown): Promise<ServiceResult<{ subscriptionId: string }>>`. Maps details camelCase → the snake_case `p_details` keys, sending only keys present in input. Error mapping by HINT:
  - `organization_plan_required` → `conflict`, `Put the organization on a paid plan before giving this league a higher plan.`
  - `leagues_have_paid_plans` → `conflict`, `Drop these leagues to Free first: <DETAIL>.`
  - `plan_entity_not_found` → `not_found`, `Not found.`; `plan_subscription_mismatch` → `invalid`, `That subscription belongs to something else.`
  - 40001/40P01 → `concurrentWriteRefusal` (`lib/services/write-conflict.ts`); anything else → `failed` (logged with entity and actor).

- [ ] **Step 1: Failing tests** (`plans.test.ts`, using `orgDb` from `../../organizations/__tests__/helpers` with its `rpc` mock): non-platform-admin → `forbidden` and no rpc call; invalid input → `invalid`; success calls `rpc('set_subscription_plan', { p_entity_type: 'organization', p_entity_id, p_tier: 'pro', p_status: 'active', p_details: {}, p_subscription_id: null })` and returns the id; `details: { monthlyPriceCents: 1500, notes: null }` sends `{ monthly_price_cents: 1500, notes: null }` only; each HINT maps to the code and message above (DETAIL `A League, B League` appears in the message).
- [ ] **Step 2: Run to verify it fails** — `pnpm --filter web test -- services/billing/__tests__/plans`.
- [ ] **Step 3: Implement** `setPlan`, then switch the three writers and add Organization to the Billing page. The create form, with Organization chosen, shows under the dropdown: `For an organization with one league, this sets that league's plan.`
- [ ] **Step 4: Run** — the test above → PASS; `pnpm --filter web test -- admin` and `pnpm type-check` → pass.
- [ ] **Step 5: Commit** — `feat(billing): route plan writes through setPlan and add organizations to Billing`.

---

### Task 6: Plan control on the Organizations pages

**Files:**
- Modify: `apps/web/src/lib/services/platform-admin/platform-admin-tree.ts` — `loadOrganizationDetail`, `loadLeagueInOrganization`
- Modify: `apps/web/src/lib/services/platform-admin/__tests__/platform-admin-tree.test.ts`
- Create: `apps/web/src/app/(app)/admin/organizations/[organizationId]/plan-control.tsx` (client)
- Modify: `apps/web/src/app/(app)/admin/organizations/actions.ts` — add `setPlanAction`
- Modify: `apps/web/src/app/(app)/admin/organizations/[organizationId]/page.tsx`, `…/leagues/[leagueId]/page.tsx`

**Interfaces:**
- Consumes: `PlanRecord`, `appliedLeagueTier`, `needsOrganizationPlan`, `PLAN_TIERS`, `PLAN_STATUSES` (Task 1); `setPlan` (Task 5).
- Produces:
  - `loadOrganizationDetail` data gains `plan: { organization: PlanRecord | null; singleLeagueId: string | null; needsOrganizationPlan: boolean }` and each league gains `ownPlan: PlanRecord | null; appliedTier: PlanTier`. `singleLeagueId` is the league's id when the organization has exactly one league. Records read: open `subscriptions` for `organization_id` and `league_id in (…)` (via `readByIds`).
  - `loadLeagueInOrganization` data gains `plan: { own: PlanRecord | null; organization: PlanRecord | null; appliedTier: PlanTier; singleLeague: boolean }`.
  - `setPlanAction(input: { entityType: 'league' | 'organization'; entityId: string; tier: string; status: string }): Promise<string | null>` (null = ok; else the error), revalidating `/admin/organizations` (layout).
  - `<PlanControl entityType entityId entityLabel current={PlanRecord | null} note?: string />` — shows `Tier · status` (or `Free (no plan)`), a **Change** button revealing tier and status selects and Save/Cancel; on save calls `setPlanAction`, shows its error, `router.refresh()` on success (pattern: `scheduling-switch.tsx`).

UI copy (exact):
- Organization page, above Leagues: heading `Plan`; for a single-league org, note `This organization has one league, so its plan is the plan of <league name>.` and the control edits that league (`entityType 'league'`, `entityId = singleLeagueId`, `current = that league's ownPlan`).
- Banner when `needsOrganizationPlan`: `Some leagues here have their own paid plan while the organization has none. Put the organization on a paid plan; until then those leagues can't be raised.`
- Each league row: `Plan: <applied tier>` plus `(own: <tier>)` when it has its own record and ` — from the organization` when the applied tier comes from the organization.
- League page: `Plan` line with own / organization / applied, and `<PlanControl entityType="league">`; for a single-league org add `This is also the organization's plan.`

- [ ] **Step 1: Failing loader tests** in `platform-admin-tree.test.ts`: org with two leagues, org record `pro/active`, league A own `starter/active`, league B none → org `plan.organization` = pro/active, `needsOrganizationPlan` false, both leagues `appliedTier 'pro'`, A's `ownPlan` starter; org with no record and league A `pro/active` → `needsOrganizationPlan` true; one-league org → `singleLeagueId` = that league. `loadLeagueInOrganization` returns `plan.appliedTier` and `singleLeague`.
- [ ] **Step 2: Run to verify they fail** — `pnpm --filter web test -- platform-admin-tree`.
- [ ] **Step 3: Implement** the loaders, `setPlanAction`, `PlanControl` and the two pages.
- [ ] **Step 4: Run** — the tests → PASS; `pnpm --filter web test -- no-raw-colors`, `pnpm lint`, `pnpm type-check` → pass.
- [ ] **Step 5: Check in the browser** — `pnpm dev:web`, open `/admin/organizations/<id>` as a platform admin (local sign-in may be blocked per project memory; if so, note it and rely on tests).
- [ ] **Step 6: Commit** — `feat(admin): set organization and league plans from the Organizations pages`.

---

### Task 7: Docs, review and prod migration

**Files:**
- Modify: `CLAUDE.md` — glossary entry **SubscriptionPlan** (rules 1–5, `set_subscription_plan`, its HINTs, the merge on moves, readers `resolveLeagueTier` / `resolveTeamTier` / edge `resolveEffectiveTier`, where admins set it); Database bullet: apply `20261207000000`–`20261207000002` before deploying the web code that calls `set_subscription_plan`; update **Organization**'s "each organization league needs its own league subscription until organization billing" sentence.

- [ ] **Step 1: Update CLAUDE.md** as above.
- [ ] **Step 2: Full checks** — `pnpm test`, `pnpm lint`, `pnpm type-check` → pass.
- [ ] **Step 3: CodeRabbit** — `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`; fix real findings, commit.
- [ ] **Step 4: Commit** — `docs: describe organization and league plans`.
- [ ] **Step 5: Push and open the PR**; wait for CI (`checks`, `edge-functions`, `database`) to pass.
- [ ] **Step 6: Ask the user** to confirm applying the three migrations to prod; on yes apply them in order with the Supabase MCP `apply_migration`, then set each `schema_migrations.version` to its file timestamp. Only then is the PR safe to merge.
