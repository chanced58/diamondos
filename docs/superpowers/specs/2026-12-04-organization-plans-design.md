# Organization and league plans (manual) — design

Date: 2026-12-04
Status: draft for review

## Intent

Platform admins need a manual way to put an **organization** and each of its
**leagues** on a subscription plan, because one organization's leagues can be
on different plans. Billing will be automated later; until then this is how a
league gets its paid features (League Admin, Import Data, League Home links,
and everything else `Feature.LEAGUE_MANAGEMENT` and the team features gate).

Today a league's plan is only its own `subscriptions` row (set from
Admin → Billing, or the tier on "Create league and invite admin"); an
organization has no plan at all, and the Organizations pages in the platform
admin panel neither show nor change plans. `resolveLeagueTier` notes that the
organization's plan was left "for the billing phase". This design delivers
that piece, set by hand for now.

## Rules (decided by the product owner)

1. **A league's plan is the higher of its organization's plan and its own.**
   Order: free < starter < pro < enterprise (enterprise reads as pro in the
   app, as `toTier` does today).
2. **A league can have a paid plan of its own only while its organization is
   on a paid plan.** "Paid" = tier other than free with status `active` or
   `trial` (the statuses every resolver already counts).
3. **An organization with a single league has one plan**: setting the plan on
   either the organization or the league sets the same plan. **That plan
   belongs to the league**: it is stored on the league's record, a league that
   moves takes it along, and a second league joining the organization does
   not get it (it starts on Free).
4. **Dropping an organization to free (or to a non-counting status) while a
   league in it still has its own paid plan is refused**, naming those
   leagues.
5. **Existing data is left as is and flagged**: a multi-league organization
   that has a paid league but no organization plan keeps everyone's access;
   the organization page warns that the organization needs a paid plan, and
   rule 2 applies from the next plan change.

## Goals

- Set an organization's plan, and a league's own plan, from the platform admin
  Organizations pages (organization page and league page), without going to
  Billing.
- See, for every league, its own plan, the organization's plan, and the plan
  that applies.
- Every place that decides a team's or league's features uses the new rule.
- Billing page understands organizations (list, create, edit).

## Non-goals

- Automated billing, payments, invoices, Zoho sync for organizations (the
  `zoho_*` columns exist on the row; nothing in the repo syncs today).
- Organization admins or league admins changing plans. Plans stay platform
  admin only (the `subscriptions` RLS policy is unchanged).
- Showing plans on the non-platform organization page (`/organization/[slug]`).
- Changing what each tier grants (`TIER_FEATURES`).

## Anti-goals

- Anyone losing access when this ships, or when a league moves (rule 5, rule 3).
- A league getting a paid plan for free because an organization admin created
  it in an organization whose only plan was another league's (rule 3).
- Two records for one single-league organization's plan drifting apart.
- A plan check that still reads only the league's own record somewhere (the
  web, `/api/m/v1/me`, and the edge functions must agree).

## Approaches considered

- **A. Organization subscription record (chosen).** Add `organization` to
  `billable_entity_type` and an `organization_id` column to `subscriptions`,
  with the same fields leagues and teams have (tier, status, trial and
  start/end dates, price, billing contact, notes, Zoho ids). Fits the later
  automation and the Billing page. Chosen by the product owner.
- **B. A `tier` column on `organizations`.** Smaller, but no status, dates or
  price; it would have to move into `subscriptions` once billing is automated.

Within A, where a single-league organization's plan lives:

- **On the league's record (chosen by the product owner).** Moves carry the
  plan; new leagues start on Free; existing data needs no conversion.
- On the organization's record (rejected): every league added later would get
  the plan automatically, including leagues an organization admin creates
  without a platform admin, and a league moving away would leave on Free.

## Design

### Storage

Migration (next free timestamp, e.g. `20261207000000_organization_plans.sql`):

- `alter type public.billable_entity_type add value 'organization'` (in its
  own migration file, since a new enum value can't be used in the same
  transaction that adds it).
- `subscriptions.organization_id uuid references organizations(id) on delete
  cascade`, an index, and a unique partial index like the league one
  (`organization_id is not null and status not in ('cancelled','expired')`).
- `subscriptions_entity_check` extended: `organization` rows carry only
  `organization_id`; the other three kinds require `organization_id is null`.
- No data conversion: existing league records stay where they are (rule 3
  stores single-league plans on the league anyway; rule 5 for the rest).

### Writing a plan

Every write goes through one database function (service role only), so the
rules hold whatever page calls it:

`set_subscription_plan(p_entity_type, p_entity_id, p_tier, p_status, p_details jsonb)`
returns the record id. It locks the organization row, then:

- **Organization with exactly one league** → writes that league's record
  instead (creating it if missing). The admin UI labels this ("This is the
  plan of <league>, the organization's only league").
- **Organization with two or more leagues**, new plan not paid, while a league
  in it has an open paid record of its own → refused, HINT
  `leagues_have_paid_plans`, DETAIL = the league names (the service turns it
  into "Drop these leagues to Free first: …").
- **League in a multi-league organization that isn't paid**, when the write
  would make the league paid from not paid, or raise its tier → refused, HINT
  `organization_plan_required`. Keeping or lowering a paid league's tier, and
  editing its other billing fields, stays allowed, so rule 5's grandfathered
  leagues can still be maintained. *(Author's call.)*
- **League in a single-league organization** → its own record, no
  organization check (its plan is the organization's plan).
- Otherwise insert or update the entity's open record (one open record per
  entity, as the unique indexes already enforce).
- **Merge**: if the target is a single-league organization's plan and the
  organization also has an open record of its own (left from when it had more
  leagues), the organization's record is closed (`status = 'cancelled'`, note
  "Merged into <league>'s plan on <date>"), filling any blank billing fields
  of the league's record from it.

`p_details` carries the optional billing fields the Billing page edits
(contact, dates, price, notes); the admin-tree Plan control sends tier and
status only and leaves the rest untouched.

Existing direct writers move to the function: Billing `createSubscription` /
`updateSubscription` for team, league and the new organization rows (player
rows stay as they are), and the tier on **Create league and invite admin**
(`admin/leagues/actions.ts`; its rollback delete of the league's records
stays).

### Leagues joining, leaving and being created

Structural changes never refuse because of plans; they only keep records
consistent and let the organization page flag rule-2 breaks. *(Author's call:
refusing would deadlock, since a single-league organization's plan is its
league's, so two paid single-league leagues could never be combined.)*

- A league's own record always travels with it (`league_id` is unchanged by
  `move_league_to_organization`), so access is kept.
- A league that joins an organization, or is created in it
  (`createOrganizationLeague`, the setup wizard), gets that organization's
  record if it has one, else nothing (Free). Joining an organization that was
  single-league makes it multi-league with no organization record: the
  first league keeps its own plan, and the organization page shows the rule-2
  flag until a platform admin gives the organization a paid plan.
- **An organization left with exactly one league** after a move (the source)
  that has an open record of its own: in the same transaction,
  `move_league_to_organization` merges it into the remaining league's plan so
  access is unchanged: the league's record takes the higher tier of the two
  (and the higher record's status), blank billing fields are filled from the
  organization's record, and the organization's record is closed with a note.
  If the league has no record, the organization's record is converted in place
  (`entity_type`, `organization_id`, `league_id`), keeping billing details and
  Zoho ids. *(Author's call: keep the higher tier so nobody loses access.)*
- The same merge applies to a destination organization that had no leagues
  and an open record of its own.
- An automatic organization emptied by a move is deleted as today; it holds
  no organization record in practice (writes go to its league), and if one
  exists it is closed first.

### Reading the plan

- Shared pure helpers in `@baseball/shared`: `higherTier(a, b)` and
  `isPaidPlan(tier, status)`.
- `getSubscriptionForOrganization(client, organizationId)` in
  `packages/database/src/queries/subscriptions.ts`.
- `resolveLeagueTier(db, leagueId)` (`lib/league-tier.ts`) = higher of the
  league's own record and its organization's record.
- `resolveTeamTier` (`lib/team-tier.ts`): the team's own record if it has one,
  else its league's plan via `resolveLeagueTier` (so teams inherit the
  organization through their league). The precedence of a team's own record
  is unchanged.
- `supabase/functions/_shared/resolve-tier.ts` (`resolveEffectiveTier`) mirrors
  the same rule for the edge functions.
- Everything else (`layout.tsx`, `/api/m/v1/me`, practices, stats, messaging,
  tournaments, compliance) already goes through these and needs no change.

### Platform admin UI

- **Organization page** (`/admin/organizations/[organizationId]`): a Plan card
  with the organization's plan (tier, status) and **Change**; for a
  single-league organization it shows and edits that league's plan, labeled.
  The Leagues list shows, per league, its own plan and the plan that applies
  ("Pro — from the organization"). A warning banner when any league has a
  paid plan of its own while the organization (with two or more leagues)
  isn't paid.
- **League page** (`…/leagues/[leagueId]`): a Plan line (own plan, the
  organization's, the one that applies) with **Change**.
- **Change** opens a small form: tier (free / starter / pro / enterprise) and
  status (active / trial / past_due / cancelled / expired), saved through a new
  service `setPlan` (`lib/services/billing/plans.ts`, `(db, actor, input) →
  ServiceResult`, platform admin only, zod schema in `@baseball/shared`) that
  calls `set_subscription_plan` and maps the HINTs to `conflict` messages.
- Organization tree loaders (`loadOrganizationDetail`,
  `loadLeagueInOrganization`) return the plan data.
- **Billing page**: "Organization" added to the entity choices and list
  (name from `organizations`); creating or editing an organization's plan for
  a single-league organization lands on the league's record, and the form
  says so.

### Tests

- pgTAP: the entity check, unique index, every branch of
  `set_subscription_plan` (both HINTs, the grandfathered-league edits, the
  single-league redirect, the merge), and the move-league merge and carry.
- Unit: `higherTier`, `isPaidPlan`, `resolveLeagueTier`, `resolveTeamTier`,
  `setPlan` (auth, HINT mapping), edge `resolveEffectiveTier`.
- Update `packages/database/src/types/supabase.ts` and the admin
  `database-types`.

### Docs

CLAUDE.md: a glossary entry for the plan rule (**SubscriptionPlan**, or extend
**Organization**), and a Database bullet to apply the migration before
deploying the web code that calls `set_subscription_plan`.

## Left to the builder

- Exact component structure and copy of the Plan card, form and banner.
- Whether `set_subscription_plan` is one function or split per entity, as long
  as all writes share the rule checks.
- Test file layout.
