# Billing Page and Review Step Implementation Plan (part 1 of 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Billing page for teams and organizations that shows the plan and the bill, and a review step that says exactly what any plan change does to that customer.

**Architecture:** A database function applies a plan change in a subtransaction, reads the feature resolver before and after, and rolls back, so the consequences always match what the app will do. A web service turns that into gain, loss and keep lines using shared copy. Two thin routes (team, organization) render one shared page and one shared review page.

**Tech Stack:** Next.js 14 App Router, Supabase Postgres (plpgsql, pgTAP), TypeScript, zod, Jest, Tailwind.

**Spec:** `docs/superpowers/specs/2026-12-20-self-serve-billing-design.md`

**Not in this plan (part 2, written after the Zoho check):** the Zoho client, checkout, cards, invoices, webhook, sync job, scheduled changes, charging for added teams, league moves, the attention list, prices on `/pricing`. Until then every paid change ends in "Contact us".

## Global Constraints

- Prices in cents, per month: Starter 599 and Pro 799 per team, player profiles 199 per player, Pro only. Yearly is 12 times monthly.
- Team billing: head coach and athletic director only (`isHeadCoachOrAdRole`). Organization billing: `authorizeOrganizationAdmin`. Platform admins open either read-only. Everyone else gets a 404.
- The pages 404 for everyone but platform admins unless the server variable `BILLING_PAGE_ENABLED` is `true`, since the consequence text describes pitch count alerts and MaxPreps export as working (spec, Launch gate).
- No raw hex and no hues outside the themed palette (`no-raw-colors` test). No price or billing link in `apps/mobile`.
- New SQL functions: `security definer`, `set search_path = ''`, execute revoked from `public, anon, authenticated` and granted to `service_role`.
- Services: `(db, actorUserId, input: unknown) => Promise<ServiceResult<T>>`, never throwing for expected failures.
- pgTAP runs in CI (`database` job), not locally. Never apply the migration to production without asking.
- Commits: Conventional Commits, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. An organization with no leagues or no teams: the bill shows one team as the minimum and the page renders. (Tasks 1, 4)
2. A team in two leagues on different plans: the page names the league whose plan applies. (Task 4)
3. `?plan=` missing, unknown, or the plan they already have: back to the billing page, not an error or an empty review. (Task 7)
4. The preview fails or is refused: the page says why the change isn't available, and never shows an empty "nothing changes" list. (Tasks 5, 7)
5. A feature forced on by an override: listed under "You keep" on a downgrade, never as a loss. (Tasks 1, 5)

## File Structure

| File | Responsibility |
|---|---|
| `supabase/migrations/20261231200000_plan_change_preview.sql` | `billable_teams`, `preview_plan_change` |
| `supabase/tests/database/plan-change-preview.test.sql` | pgTAP for both |
| `packages/shared/src/utils/plan-change.ts` | Direction, timing and bill math (pure) |
| `packages/shared/src/constants/plan-change-copy.ts` | Loss and data text per feature |
| `apps/web/src/lib/billing/prices.ts`, `billing-gate.ts` | Prices in cents; whether the page is open |
| `apps/web/src/lib/services/billing/authorize.ts` | Who may open or change billing |
| `apps/web/src/lib/services/billing/load-billing.ts` | The billing page's data and state |
| `apps/web/src/lib/services/billing/preview-change.ts`, `change-facts.ts` | The review step's data; the counts it quotes |
| `apps/web/src/lib/services/billing/use-league-plan.ts` | A covered team drops its own hand-set Free record |
| `apps/web/src/components/billing/` | `BillingPage.tsx`, `PlanChangeReview.tsx`, `BillLines.tsx` |
| `apps/web/src/app/(app)/teams/[teamId]/admin/billing/`, `apps/web/src/app/(app)/organization/[orgSlug]/billing/` | `page.tsx` and `change/page.tsx` in each |

---

### Task 1: Preview a plan change in the database

**Files:**
- Create: `supabase/migrations/20261231200000_plan_change_preview.sql`, `supabase/tests/database/plan-change-preview.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (Functions: both signatures)

**Interfaces:**
- Consumes: `set_subscription_plan`, `resolve_entity_features`, `private.player_pro_covered_users`.
- Produces:
  - `public.billable_teams(p_organization_id uuid) returns table (team_id uuid, team_name text, league_id uuid, league_name text, counted boolean, reason text)`, one row per team; `reason` is `null`, `'own_plan'` or `'league_plan'`.
  - `public.preview_plan_change(p_entity_type text, p_entity_id uuid, p_tier subscription_tier, p_player_pro boolean) returns jsonb`:
    `{ refusal: {hint, detail} | null, changes: [{entity_type, entity_id, name, tier_before, tier_after, gained: text[], lost: text[]}], kept: text[], players_before: int, players_after: int, players_losing: int }`.

- [ ] **Step 1: Write the pgTAP test.** Fixtures as in `organization-plans.test.sql`: a multi-league organization on Pro with leagues A and B, a team in each, a third team in A with its own Free `active` record, a solo league on Pro. Assertions:
  - `preview('organization', multi, 'starter', false)`: `changes` holds the organization, both leagues and the two covered teams, each losing exactly `opponent_tracking, league_wide_stats, ai_practice, custom_branding, league_management`; the third team is absent.
  - `preview('organization', multi, 'free', false)` with league B on its own Pro: `refusal.hint = 'leagues_have_paid_plans'`, `refusal.detail` names B, `changes = []`.
  - `preview('organization', solo_org, 'free', false)`: the solo league loses `league_management`.
  - A team on its own Starter record in Pro league A, `preview('team', t, 'free', false)`: `tier_after = 'pro'`, `gained` contains `custom_branding`, `lost = {}`.
  - A `feature_overrides` row forcing `custom_branding` on for the organization: absent from `lost`, present in `kept`.
  - Player Pro on the plan with two linked players: `preview(…, 'pro', false)` gives `players_before = 2`, `players_after = 0`, `players_losing = 2`.
  - After every preview: `subscriptions` compared by `md5(string_agg(s::text, '' order by id))` is unchanged.
  - An unknown entity raises `P0001` with HINT `plan_entity_not_found`; `authenticated` can't execute either function.
  - `billable_teams`: a team in two leagues of the organization appears once; the third team has `counted = false, reason = 'own_plan'`; with league B on its own plan its team has `reason = 'league_plan'`; the solo league's teams are counted; no leagues gives no rows.

- [ ] **Step 2: Implement `billable_teams`.** Active `league_members` with a `team_id` in the organization's leagues. `own_plan` when the team has any `active` or `trial` record, whatever its tier (its own record replaces the organization's). `league_plan` when the organization has two or more leagues and every league of the team in it has its own paid `active` or `trial` record. One row per team, counted leagues first, then by league name.

- [ ] **Step 3: Implement `preview_plan_change`.** `volatile`, plpgsql. The subtransaction is the part the tests don't determine:

```sql
  -- v_before is read here: resolver rows for the entity and what it reaches.
  begin
    perform public.set_subscription_plan(
      p_entity_type, p_entity_id, p_tier,
      case when p_tier = 'free' then 'cancelled' else 'active' end::public.subscription_status,
      jsonb_build_object('includes_player_pro', p_player_pro));
    -- v_after is read here, by new statements, so they see the write.
    raise exception 'preview' using errcode = 'P0001', hint = 'plan_preview_rollback';
  exception when others then
    -- The block's writes are undone; plpgsql variables keep their values.
    get stacked diagnostics v_hint = pg_exception_hint, v_detail = pg_exception_detail;
    if v_hint in ('leagues_have_paid_plans', 'organization_plan_required') then
      return jsonb_build_object('refusal', jsonb_build_object('hint', v_hint, 'detail', v_detail),
        'changes', '[]'::jsonb, 'kept', '[]'::jsonb,
        'players_before', v_players_before, 'players_after', v_players_before, 'players_losing', 0);
    elsif v_hint is distinct from 'plan_preview_rollback' then
      raise;
    end if;
  end;
```

  Reached entities: a team is itself; an organization is itself, its leagues and their active member teams. `changes` holds only entities whose tier or features differ. `kept` is the entity's own features enabled after the change with source `override` or `inherited_override`. Players are distinct `user_id`s from `player_pro_covered_users()` on the reached teams.

- [ ] **Step 4: Add both functions to `supabase.ts`** (`preview_plan_change` returns `Json`) and run `pnpm --filter @baseball/database type-check`. Expected: no errors.

- [ ] **Step 5: Commit** `feat(billing): preview a plan change in the database`.

### Task 2: Change timing and bill math

**Files:**
- Create: `packages/shared/src/utils/plan-change.ts`, `packages/shared/src/utils/__tests__/plan-change.test.ts`
- Modify: `packages/shared/src/utils/index.ts`

**Interfaces:**
- Produces:
```ts
export type BillingPeriod = 'monthly' | 'yearly';
export interface PlanSelection { tier: SubscriptionTier; period: BillingPeriod; playerProfiles: boolean }
export type ChangeKind = 'subscribe' | 'upgrade' | 'downgrade' | 'cancel' | 'none';
export function planChangeKind(from: PlanSelection, to: PlanSelection): ChangeKind;
export function takesEffect(kind: ChangeKind): 'on_payment' | 'period_end' | null;
export interface BillPrices { perTeam: Record<SubscriptionTier, number | null>; perPlayer: number | null } // cents a month
export interface BillLine { label: string; quantity: number; unitCents: number; totalCents: number }
export function buildBill(selection: PlanSelection, teams: number, players: number, prices: BillPrices):
  { lines: BillLine[]; totalCents: number } | null; // null when a price it needs isn't set
```

- [ ] **Step 1: Write the failing tests.**
  - Kinds: free to starter `subscribe`; starter to pro `upgrade`; pro to starter `downgrade`; pro to free `cancel`; same selection `none`; pro monthly to pro yearly `upgrade`; yearly to monthly `downgrade`; pro yearly to starter monthly and starter yearly to pro monthly follow the tier; adding player profiles `upgrade`, removing `downgrade`; free monthly to free yearly `none`.
  - `takesEffect`: `on_payment` for subscribe and upgrade, `period_end` for downgrade and cancel, `null` for none.
  - `buildBill({pro, monthly, true}, 12, 140, prices)`: lines 9588 and 27860, total 37448. Yearly total 449376. Starter for 1 team 599. `teams = 0` bills 1. Player profiles on Starter adds no line. Free is `{ lines: [], totalCents: 0 }`. A null Pro price gives `null`.
- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- plan-change`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Labels: `Teams`, `Player profiles`.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): classify plan changes and total a bill`.

### Task 3: Consequence copy

**Files:**
- Create: `packages/shared/src/constants/plan-change-copy.ts`, `packages/shared/src/constants/__tests__/plan-change-copy.test.ts`
- Modify: `packages/shared/src/constants/index.ts`

**Interfaces:**
- Produces:
```ts
export type BillingOwnerType = 'team' | 'organization';
export interface ChangeFacts { staff?: number; teamsAtStaffLimit?: number; documents?: number; announcements?: number; topicChannels?: number }
export interface FeatureChangeCopy {
  appliesTo: readonly BillingOwnerType[];
  loss: (owner: BillingOwnerType, facts: ChangeFacts) => string;
  data: (facts: ChangeFacts) => string | null;
}
export const PLAN_CHANGE_COPY: Readonly<Record<Feature, FeatureChangeCopy>>;
```
  The gain line is the feature's `FEATURE_CATALOG` description, already written for customers.

- [ ] **Step 1: Write the failing tests.** Every `FEATURE_CATALOG` key has an entry with a non-empty loss for each owner in `appliesTo`. `LEAGUE_MANAGEMENT` and `CUSTOM_REGISTRATION_FORM` apply to `['organization']` only; the rest to both. `UNLIMITED_STAFF` for a team with `{staff: 5}` reads "You have 5 coaching staff, pending invitations included. They all stay, but you can't add staff while you have 3 or more.", taking 3 from `FREE_STAFF_LIMIT`; with no count, "You can have up to 3 coaching staff."; for an organization with `{teamsAtStaffLimit: 2}` it says 2 teams can't add staff. `PLAYER_DOCUMENTS` data with `{documents: 1}` says "1 document", with 0 has no number. `CUSTOM_BRANDING` loss contains "can't be changed" and never "stop showing your logo".
- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- plan-change-copy`. Expected: FAIL.
- [ ] **Step 3: Implement** from the spec's Consequence text table. Before writing each line, open the code that enforces the feature (`grep -rn "Feature.<KEY>" apps/web/src apps/mobile supabase/functions`); where they differ, follow the code and correct the spec table in the same commit.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): say what losing each feature does`.

### Task 4: Authorize and load the billing page

**Files:**
- Create: `apps/web/src/lib/billing/prices.ts`, `apps/web/src/lib/billing/billing-gate.ts`, `apps/web/src/lib/services/billing/authorize.ts`, `apps/web/src/lib/services/billing/load-billing.ts`
- Test: `apps/web/src/lib/services/billing/__tests__/authorize.test.ts`, `load-billing.test.ts`
- Modify: `.env.example`, `apps/web/src/lib/env/required-env.ts` (not required; add `BILLING_PAGE_ENABLED` to neither list, only the example)

**Interfaces:**
- Consumes: `billable_teams` (Task 1), `BillPrices`, `buildBill` (Task 2), `loadPlanSummaries` and `readAll` (`plan-features/entity-features.ts`).
- Produces:
```ts
export const BILLING_PRICES: BillPrices; // prices.ts
export function isBillingPageOpen(env?: NodeJS.ProcessEnv): boolean; // billing-gate.ts
export interface BillingOwner { type: BillingOwnerType; id: string; name: string; slug: string | null }
export function authorizeBilling(db, actorUserId, ref: { type: BillingOwnerType; id: string }):
  Promise<ServiceResult<{ owner: BillingOwner; readOnly: boolean }>>;
export type BillingState =
  | { kind: 'free' }
  | { kind: 'managed' }                                  // paid, set by hand
  | { kind: 'trial'; endsAt: string | null }
  | { kind: 'covered'; by: string; tier: SubscriptionTier }
  | { kind: 'held_back'; by: string; tier: SubscriptionTier; canUseLeaguePlan: boolean };
export interface BillingPageData {
  owner: BillingOwner; readOnly: boolean; state: BillingState; current: PlanSelection;
  teams: { counted: number; list: Array<{ id: string; name: string; leagueName: string; counted: boolean; reason: 'own_plan' | 'league_plan' | null }> };
  players: number; prices: BillPrices;
}
export function loadBilling(db, actorUserId, input: unknown): Promise<ServiceResult<BillingPageData>>;
```

- [ ] **Step 1: Write the failing tests** with `fake-db` / `orgDb`.
  - `authorizeBilling`, team: head coach and athletic director `readOnly: false`; assistant coach, player and a stranger `not_found`; platform admin with no seat `readOnly: true`; a platform admin who is also the head coach `readOnly: false`. Organization: admin passes; a league admin with no organization seat `not_found`. A failed read is `failed`, never access.
  - With `BILLING_PAGE_ENABLED` unset: everyone but a platform admin gets `not_found`.
  - `loadBilling` states: no record `free`; own Free with no league `free`; own Pro `active` `managed`; own Pro `trial` `trial` with its date; no own record in a Starter league and a Pro league `covered` by the Pro league's name; own Starter in a Pro league `held_back`, `canUseLeaguePlan: false`; own Free in a Pro league `held_back`, `canUseLeaguePlan: true`; `enterprise` reads as Pro; `past_due` own Pro reads `free`.
  - One-league organization whose league holds the Pro record: `managed`, not `covered`.
  - No leagues: `teams.counted = 1`, `list = []`.
  - `current.playerProfiles` follows `includes_player_pro`; `current.period` is `monthly` in this part.
- [ ] **Step 2: Run** `pnpm --filter web test -- services/billing`. Expected: FAIL.
- [ ] **Step 3: Implement.** Covering tier for a team: `entity_plans('league', <active league ids>)`, highest tier, ties by name. A non-seat platform admin is found with `authorizePlatformAdmin`.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): load a team's or organization's billing`.

### Task 5: The review service

**Files:**
- Create: `apps/web/src/lib/services/billing/preview-change.ts`, `apps/web/src/lib/services/billing/change-facts.ts`
- Test: `apps/web/src/lib/services/billing/__tests__/preview-change.test.ts`

**Interfaces:**
- Consumes: `preview_plan_change` (Task 1), `planChangeKind`, `takesEffect`, `buildBill` (Task 2), `PLAN_CHANGE_COPY` (Task 3), `loadBilling` (Task 4).
- Produces:
```ts
export interface ReviewLine { feature: Feature; label: string; text: string; data: string | null }
export interface PlanChangeReviewData {
  owner: BillingOwner; readOnly: boolean; from: PlanSelection; to: PlanSelection;
  kind: Exclude<ChangeKind, 'none'> | 'use_league_plan'; takesEffect: 'on_payment' | 'period_end' | 'now';
  gains: ReviewLine[]; losses: ReviewLine[]; keeps: string[];
  affected: { names: string[]; total: number; unaffected: number };
  playersLosing: { count: number; graceDays: number } | null;
  bill: { lines: BillLine[]; totalCents: number } | null;
  unavailable: string | null; // why this change can't be made; the lists are then empty
}
export function loadPlanChangeReview(db, actorUserId, input: unknown): Promise<ServiceResult<PlanChangeReviewData>>;
```
  Input: `{ type, id, plan: 'free'|'starter'|'pro', period: 'monthly'|'yearly', players: boolean }`.

- [ ] **Step 1: Write the failing tests.**
  - Losses come from the entity's own `changes` row in catalog order, with counts in the text; a feature whose copy doesn't apply to the owner is left out (a team never sees League management).
  - An organization's losses are the union over it and everything it reaches, each feature once.
  - `kept` features appear in `keeps` after the `CORE_INCLUDED` labels, and never in `losses`.
  - `affected.names` holds at most 10 leagues and teams, `total` the full count, `unaffected` the `billable_teams` rows not counted.
  - `players: true` with plan `starter` is sent as `p_player_pro: false`.
  - Refusal `leagues_have_paid_plans` with detail "B": `unavailable` is "End these leagues' own plans first: B.", with every list empty.
  - An RPC error: `failed`, not an empty review. Same selection as now: `conflict`.
  - A `held_back` team asking for `free`: kind `use_league_plan`, `takesEffect: 'now'`, with the league's features as gains, even when its own record is Free already.
  - A team covered at Pro asking for `starter`: `unavailable` is "<league> already gives you Pro. Starter would give you less.", and the RPC isn't called.
  - `graceDays` is the record's `player_pro_grace_days`.
  - Facts are read only for lost features: with `unlimited_staff` not lost, `team_invitations` isn't read.
- [ ] **Step 2: Run** `pnpm --filter web test -- preview-change`. Expected: FAIL.
- [ ] **Step 3: Implement.** Staff counts use the rule in `members/staff-limit.ts` (active non-player, non-parent members plus pending invitations in those roles). A failed count drops the number from the text and reports ErrorLog area `billing.review`; it doesn't fail the review.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): work out what a plan change does`.

### Task 6: Use the league's plan

**Files:**
- Create: `apps/web/src/lib/services/billing/use-league-plan.ts`; Test: `__tests__/use-league-plan.test.ts` beside it

**Interfaces:**
- Produces: `applyLeaguePlan(db, actorUserId, input: unknown): Promise<ServiceResult<null>>`, input `{ teamId: string }`.

- [ ] **Step 1: Write the failing tests.** A head coach of a `held_back` team with `canUseLeaguePlan: true` calls `set_subscription_plan` with `p_entity_type: 'team'`, `p_tier: 'free'`, `p_status: 'cancelled'` and the record's id. Any other state is `conflict` with no write, including a paid own record. `readOnly` is `forbidden`. A database error is `failed`.
- [ ] **Step 2: Run** `pnpm --filter web test -- use-league-plan`. Expected: FAIL.
- [ ] **Step 3: Implement** on `loadBilling`'s state, read in the same call.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): let a covered team use its league's plan`.

### Task 7: Pages and navigation

**Files:**
- Create: `apps/web/src/components/billing/{BillingPage,PlanChangeReview,BillLines}.tsx`, `apps/web/src/components/billing/__tests__/{BillingPage,PlanChangeReview}.test.tsx`, the four route files, `apps/web/src/lib/billing/actions.ts` (`applyLeaguePlanAction`)
- Modify: `apps/web/src/app/(app)/teams/[teamId]/admin/page.tsx` (card), `apps/web/src/lib/workspace/sidebar-menu.ts` (organization menu "Billing" after "Registration", behind a new input `showBilling: boolean`), its test, `apps/web/src/app/(app)/layout.tsx` (passes `showBilling`), `OrganizationOverviewClient.tsx` (link), `CLAUDE.md` (glossary **Billing**, migration note, `BILLING_PAGE_ENABLED`)

**Interfaces:**
- Consumes: `loadBilling`, `loadPlanChangeReview`, `applyLeaguePlan`, `isBillingPageOpen`.

- [ ] **Step 1: Write the failing component tests.**
  - `BillingPage`: the bill for 12 Pro teams shows `$95.88`; the yearly toggle changes it to `$1,150.56`; each state shows the spec's sentence; `covered` at Starter offers only Pro; `managed` and `readOnly` offer no change button; teams that don't count show their reason; every review link carries `plan`, `period` and `players`.
  - `PlanChangeReview`: sections in the spec's order; a downgrade's continue button is disabled until "I understand what changes" is ticked; an upgrade has no checkbox; `unavailable` replaces the lists and the continue button; the continue button links to `/contact?plan=<tier>` and, for Free, `/contact`; the billing text matches the spec's timing table for each kind; a `held_back` team reviewing Free gets "Use <league>'s plan", which calls the action.
  - Sidebar: "Billing" follows "Registration" in the organization menu when `showBilling`, and is absent otherwise.
- [ ] **Step 2: Run** `pnpm --filter web test -- billing sidebar-menu`. Expected: FAIL.
- [ ] **Step 3: Implement.** Routes load with the service-role client, call `notFound()` on `not_found` and `forbidden`, and `redirect` to the billing page on `invalid` and `conflict` from the review. The Team Admin card shows only when `authorizeBilling` passes. Money is formatted by `Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })`.
- [ ] **Step 4: Run the full checks.** `pnpm --filter web test`, `pnpm --filter @baseball/shared test`, `pnpm type-check`, `pnpm lint`. Expected: all pass, `no-raw-colors` and the workspace-path disk walk included.
- [ ] **Step 5: Look at it.** Render both pages with fixture data in the browser, in Light, Dark and Dugout, at desktop and 375 px. Expected: no horizontal scroll, text readable in all three.
- [ ] **Step 6: Commit** `feat(billing): add the billing page and plan review`.

### Task 8: Review

- [ ] **Step 1: Run** `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`, fix what is real, re-run the checks from Task 7 Step 4, and commit as `fix(billing): address review`.

---

## Carried to part 2

Found while building part 1 and left out on purpose. Settle these in the part 2 plan.

**Decide with Chance**

- A league on its own lower plan inside a paid organization gets the organization's higher tier, but `billable_teams` leaves its teams off the organization's bill (`league_plan`). Who pays for them?
- A team whose league gives Pro can't buy player profiles itself; only the league or organization can add them.
- Eight feature descriptions on `/pricing` promise more than the app does (push notifications, custom branding, opponent tracking, league-wide stats, topic channels, pitch count compliance, MaxPreps export, league management). `PLAN_CHANGE_COPY` has accurate text; the catalog needs a migration.

**Before checkout opens**

- The review reads the current plan and the preview in two calls. The checkout's confirm must compare them again and refuse a stale review, as the league plan switch does (fixed in PR 368 review: `use_league_plan` closes the record only while it is still the reviewed Free record, under its lock, and the switch refuses when its review's `confirmation` code changed).
- `entity_feature_covering_plans` ignores `player_pro` overrides, so a team that has Player Pro only through an override is still offered it.
- An organization preview holds the organization's row lock while the resolver runs twice. Measure it on real Postgres with hundreds of teams.
- A past-due plan reads as plain Free until there is a payment-failed banner.

**Small**

- "You keep" lists "League management" for a team without saying it means the League links.
- A typed `?plan=pro` link for a team held back by its own Free record says "Free (from <league>)".
- `players_before` and `players_after` are returned by the preview and never read.
