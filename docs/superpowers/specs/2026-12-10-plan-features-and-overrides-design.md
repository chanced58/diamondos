# Plan features, per-entity overrides and the admin plan search

Date: 2026-12-10
Status: draft, awaiting approval (builder check done)

## Intent

Platform admins need to see and control what every customer gets, without a code deploy:

1. **Player Pro is governed by subscription like every other paid feature.** Today it is a separate
   mechanism (a player's own `player` subscription, or the `includes_player_pro` add-on on a team, league
   or organization plan). Putting a team on Pro does not give its players Player Pro, and there is no way
   to grant or withhold it the way other features are.
2. **One search** across players, coaches, teams, leagues and organizations, showing each one's current
   plan and where it comes from.
3. **A Plans & features page** where a platform admin decides which features each tier (Free, Starter,
   Pro) includes.
4. **Per-entity feature flags**: force any single feature on or off for one player, team, league or
   organization, as a one-off.

## Decisions made with the user

- Player Pro becomes a feature in the catalog (`Feature.PLAYER_PRO`). Tiers can include it and overrides
  can grant or revoke it. The existing sources keep working: a player's own subscription and the
  `includes_player_pro` add-on (with its grace days).
- An override is **Force on**, **Force off**, or absent (follow the plan).
- Overrides **flow down**: organization → league → team → player (players get Player Pro through the
  teams they are rostered on). The **most specific override wins**.
- Approach **A** (below): the database holds the tier → feature map and the overrides, and one SQL
  resolver is the single definition of "what does this entity get", used by web, mobile (through `/me`),
  the edge function and Player Pro coverage.

## Goals

- Every feature check in the app reads the database-backed effective features, not the hard-coded map.
- Changing a tier's features or an override takes effect on the next request (no cache to wait out).
- Admins can see, for any entity, each feature's state and why (tier, add-on, override here, override
  inherited from league X).
- Every admin change is recorded (who, when, what, optional note).

## Non-goals

- Self-serve billing, payments, price changes or Zoho sync changes.
- New tiers or renaming tiers (Free / Starter / Pro stay; `enterprise` still reads as Pro).
- Per-user feature flags for team-scoped features (see "Player overrides" below).
- Mobile UI for any of the admin pages (web only, like the rest of the platform admin panel).

## Anti-goals (failure even if it works)

- A paying customer loses a feature because a database read failed.
- Light-mode pixel changes on existing pages, or raw colors (the `no-raw-colors` tests must keep passing).
- Two definitions of the rules that can drift (e.g. TS and SQL resolving tiers differently).
- An override silently outliving its purpose with no trace of who set it and why.

## Constraints

- Migrations only (`supabase/migrations/`); regenerate `packages/database/src/types/supabase.ts`.
- New tables: RLS on, no policies (service role only), like `league_awards` and `player_development`.
- `/api/m/v1/me` keeps its response shape (`features: Feature[]` per team); only values change. Older
  apps must keep parsing it, so a new `Feature` value the app doesn't know must not break parsing
  (check `meResponseSchema`: if `features` is a strict enum, the server must filter to values the
  schema accepts, or the schema must accept unknown strings. Verified: `meResponseSchema` already drops
  unknown `features` values, so adding `player_pro` is safe for older apps).
- Prod is the only Supabase environment; migrations must be applied before the web code merges
  (merge to main auto-deploys to Render).

## Approaches considered

- **A. Database is the source; one SQL resolver (chosen).** Tables for the catalog, the tier map and
  overrides; SQL functions resolve effective features. Every `hasFeature` call site moves to an async
  read once. One definition shared by web, mobile, the edge function and the Player Pro coverage SQL,
  which has to live in SQL anyway.
- **B. Code defaults plus a database table of admin changes.** Smaller change, but two sources of truth;
  a later code edit to the defaults could conflict with or silently undo an admin edit.
- **C. A, plus an in-memory cache so `hasFeature` stays synchronous.** Fewer call-site edits, but Render
  may run several instances, so changes take up to a TTL to appear and can differ between instances;
  Player Pro coverage still needs the SQL version.

## Design

### Data model (one migration, `20261221000000_plan_features.sql`; must sort after `20261220000000`, since it replaces functions from `20261215*`)

- `plan_features` — the catalog. `key text primary key` (the `Feature` enum value), `label`, `category`
  (`scoring`, `stats`, `roster`, `communication`, `compliance`, `league`, `player`), `description`,
  `scope` (`team` or `user`; only `player_pro` is `user` today), `sort_order`. Seeded with today's 17
  features plus `player_pro`. New features are added by migration; a test asserts the TS `Feature` enum
  and the seed match.
- `plan_tier_features` — `(tier subscription_tier, feature text references plan_features)`, primary key
  on both. Seeded from today's `STARTER_FEATURES` / `PRO_FEATURES`. `player_pro` is **not** seeded into
  any tier, so nobody's Player Pro changes on deploy. `enterprise` is not stored; it reads as `pro`.
- `feature_overrides` — `id`, `entity_type` (`player`, `team`, `league`, `organization`), `entity_id
  uuid` (for `player`, the user id — Player Pro is per person; for the others the row id), `feature`
  (references `plan_features`), `enabled boolean` (true = force on, false = force off), `note text`
  (≤ 500), `set_by uuid`, `created_at`, `updated_at`. Unique on `(entity_type, entity_id, feature)`.
  No foreign key on `entity_id` (four targets); a cleanup trigger on each owner table's delete removes
  its overrides.
- `plan_feature_audit` — append-only: `occurred_at`, `actor`, `action` (`tier_feature_added`,
  `tier_feature_removed`, `override_set`, `override_cleared`), `tier`, `entity_type`, `entity_id`,
  `feature`, `enabled`, `note`. Written by the write functions below, never by app code directly.

### Resolution (SQL, `security definer`, service role only)

**Tier of an entity** — moves into SQL so TS and SQL agree (`private.entity_plan_tier`):
- organization: its own plan, raised to its league's when it has exactly one league (today's
  `resolveOrganizationTier`).
- league: the higher of its own plan and its organization's (today's `resolveLeagueTier`).
- team: its own plan if it has an open one; else the **highest** league tier among its active
  `league_members` rows. (Today TS picks an arbitrary league with `limit(1)`; highest is deterministic and
  never lowers anyone. A team in two leagues may go up.)
- player (user): not tiered; see Player Pro below.
- A plan counts while `active` or `trial`; `enterprise` reads as `pro`.

**Effective features** — `public.resolve_entity_features(p_entity_type text, p_entity_ids uuid[])`
returns one row per entity and catalog feature: `entity_id, feature, enabled, tier, source,
source_entity_type, source_entity_id, source_name`, where `source` is `tier`, `override`,
`inherited_override`, or `none`. Rule, per feature:
1. Walk the override chain from most to least specific — team → its leagues → their organizations
   (league: league → organization; organization: itself). The first level with an override decides.
   If one level has several overrides that disagree (a team in two leagues), **on wins**, matching the
   "highest plan wins" rule.
2. No override: the feature is on if the entity's tier includes it.

Batch input (`uuid[]`) so the search page and `/me` resolve many entities in one call.

**Player Pro** (decided with the user after the builder check) — Player Pro reaches a team the way
the add-on does, not only through the team's own effective plan, because a league moving from the
add-on to "the Pro tier includes Player Pro" must not quietly drop teams that have their own lower plan.
For each team, in order:
1. **Override chain** (team → its active leagues → their organizations, most specific level decides,
   on wins within a level): a force-off blocks every source for that team, the add-on included; a
   force-on covers it.
2. **No override**: the team is covered if **any** level of its chain covers it — the team's own open
   plan, any of its active leagues' plans, or their organization's plan — either because that plan's
   **tier includes `player_pro`** or because it has the **`includes_player_pro` add-on** (today's rule).
   So a team with its own Starter plan in a Pro league is covered when Pro includes Player Pro.
Covered teams cover their active rostered players (same roster rule as today: active membership, active
non-guest `players` row with a `user_id`). A player on several teams is covered if **any** team covers
them (today's union rule), even if another of their teams has a force-off; taking Player Pro from one
person is done with a **player-level** override.
Then `player_pro_status` applies player-level overrides first: force off → `is_pro = false` (own
subscription and grace included, source `override`); force on → `is_pro = true` (source `override`).

**Grace** — only coverage from a **plan** earns grace: the add-on (as today) and a tier that includes
`player_pro`, using the covering plan's `player_pro_grace_days` (the largest when several plans cover).
Override coverage never earns grace: `player_pro_covered_users` returns it with no grace days and the
stamp job skips it, so clearing a force-on ends Pro at once. A force-off ends Pro immediately with grace
ignored, at either level:
- a **player** force-off ignores all of that player's grace;
- a **team** force-off (on the team, or on a league or organization whose level decides for the team)
  ignores the grace earned **through that team**. The stamp job records grace per user and covering
  team (`player_pro_coverage_sources`, next to the per-user `player_pro_coverage`, whose meaning is
  unchanged), and `player_pro_status` counts a user's grace as the latest end among the teams that
  earned it, leaving out teams whose chain now decides `player_pro` off
  (`private.player_pro_forced_off_teams`). Grace earned through another team survives. A per-user stamp
  that no team's stamp accounts for (stamped before teams were recorded, or through a team since
  deleted) still counts in full; the migration runs the stamp once so current coverage is recorded at
  once. Clearing the force-off lets that team's unexpired grace count again.
Removing `player_pro` from a tier on the matrix does leave plan-earned grace running; the
confirm dialog says so ("Players keep Player Pro for up to N days of grace").
`player_pro_status`'s `source` values grow from `own | roster | grace | none` to add `override`; the
TS `PlayerProState` and `coverageLabel` handle it ("Included by admin override").

### Writes (SQL functions, service role; the web service checks platform admin first)

- `set_tier_feature(p_tier, p_feature, p_included, p_actor)` — adds or removes one cell, writes audit.
- `set_feature_override(p_entity_type, p_entity_id, p_feature, p_enabled, p_note, p_actor)` — upsert;
  `p_enabled null` clears it. Refuses an unknown entity (HINT `override_entity_not_found`) and a
  `user`-scope feature on a non-player-capable chain mismatch (see Player overrides). Writes audit.
- Concurrency: each edit sends the `updated_at` it showed (`expectedUpdatedAt`) for overrides, or, when
  it showed no override, `expectAbsent` (`p_expect_absent`), so two admins creating the first override
  at once can't overwrite each other; both are checked under the per-entity, per-feature advisory lock,
  answering `conflict` (`STALE_EDIT_MESSAGE`) as elsewhere. Tier cells are idempotent (set to a state),
  no token needed.

### Web read path

- New `apps/web/src/lib/features/effective-features.ts`: `loadTeamFeatures(db, teamId)`,
  `loadLeagueFeatures`, `loadOrganizationFeatures` → `ReadonlySet<Feature>`, wrapped in React `cache()`
  for server components. One RPC per entity per request.
- **Fallback:** if the RPC fails, log (`reportError`, area `features.resolve`) and fall back to today's
  path: `resolveTeamTier` / `resolveLeagueTier` + the code map in `tiers.ts` (overrides ignored). The code
  map stays in `@baseball/shared` as the documented defaults and fallback, renamed
  `DEFAULT_TIER_FEATURES`; `hasFeature(tier, feature)` stays only for the fallback and tests.
- Every current `hasFeature(tier, X)` call site (about 25 outside tests, listed by `grep -rn "hasFeature(" apps/web/src`)
  becomes `features.has(X)`. Pages that pass `subscriptionTier` down to client components pass a
  `features` array instead. `canShowLeagueNav(teamTier, leagueTier)` becomes
  `canShowLeagueNav(teamFeatures, leagueFeatures)`. `leaguePromotionsAllowed` /
  `organizationPromotionsAllowed` use the league / organization features.
- `loadMe` builds each team's `features` from one batched `resolve_entity_features('team', teamIds)`.
  `tier` stays in the response unchanged.
- Edge function `pitch-count-calculator`: replace `effectiveTier === 'free'` with a
  `resolve_entity_features('team', [teamId])` check for `pitch_count_compliance` (fallback: today's tier
  check). `_shared/resolve-tier.ts` stays for the fallback.

### Player overrides

Only `user`-scope features (today just `player_pro`) can be overridden on a player. The other 17
features are checked per team, so a per-person flag would need a second check at every call site; the
override UI for a player shows only `user`-scope features, and the function refuses the rest (HINT
`feature_not_user_scoped`). Teams, leagues and organizations can override every feature, including
`player_pro` (which then flows to their rostered players).

### Admin UI (web, platform admins only; links added to the `/admin` quick actions)

**`/admin/plans` — Plans & features.** A matrix: catalog features as rows grouped by category, Free /
Starter / Pro as columns, a checkbox per cell. Each toggle saves on its own; **removing** a feature from
a tier first shows a confirm dialog naming exactly how many entities lose it: for a team-level feature,
those on that tier that get it from the tier (`resolve_entity_features`, ignoring entities whose override
decides it); for Player Pro, those whose plans give it today with no covering plan left once the tier
stops including it (`entity_feature_covering_plans`: an add-on or another tier's plan keeps it).
Features the app doesn't check yet (`enforced: false` in `FEATURE_CATALOG`: pitch type & location,
spray charts, league-wide stats, unlimited staff, parent access, push notifications, MaxPreps export,
multi-team billing) show "Not enforced yet" with their checkboxes and override selects disabled, and
the services refuse writes to them. Tiers are independent (higher
tiers no longer automatically include lower ones); a cell where a lower tier has a feature a higher tier
lacks shows a warning icon. Below the matrix: the last 50 audit entries. "Reset to defaults" is not
offered (the seed lives in git).

**`/admin/search` — Find a customer.** One search box (name, email, handle, slug; ≥ 2 characters) with
type chips: All, Players, Coaches, Teams, Leagues, Organizations. Server-side search
(`admin_search_entities(p_query, p_types, p_limit, p_offset)`, service role, `ilike` on indexed name
columns, 25 per page with Next/Previous). Each result row:

```
[Team]   Riverside Hawks 14U            Pro · active        from league: Metro Youth League   2 overrides   →
[Player] Jamie Ortiz  (@jortiz)         Player Pro · roster  Riverside Hawks 14U               —            →
[Coach]  Dana Lee                        head coach of 2 teams: Hawks 14U (Pro), Hawks 12U (Free)           →
[League] Metro Youth League             Pro · trial          own plan                          —            →
[Org]    Metro Baseball                  Starter · active     own plan                          1 override   →
```

- Players: users with a non-guest `players` row linked by `user_id` or a `player_profiles` row; shows
  Player Pro status and source (`player_pro_status`).
- Coaches: users with an active coach role (`head_coach`, `assistant_coach`, `athletic_director`) on a
  team; no plan of their own, so the row lists each team with its tier; the arrow opens the first team.
- Teams / leagues / organizations: effective tier, status, and where it comes from (own plan, league,
  organization), read from `entity_plans` (the plan deciding the tier, independent of feature rows, so
  overrides or an empty tier never hide the plan owner).

**`/admin/features/[entityType]/[entityId]` — Entity features.** Header with the entity, its plan
(tier, status, source, link to the Billing record or the platform admin page for it) and Player Pro
status for a player. Then every applicable feature, one row each:

```
Practice planning      ✓ on    from Starter tier                          [Follow plan ▾]
Direct messages        ✗ off   Force off here · "Abuse report 12/2" · Chance, Dec 3   [Force off ▾]
Opponent tracking      ✓ on    Force on inherited from league Metro Youth League      [Follow plan ▾]
Player Pro             ✓ on    Starter tier includes it                    [Follow plan ▾]
```

The control is a three-way select (Follow plan / Force on / Force off) plus an optional note; saving
calls the service. Search results and the existing platform admin team, league and organization pages
link here ("Features").

### Services

`apps/web/src/lib/services/plan-features/` — `loadPlanMatrix`, `setTierFeature`, `searchCustomers`,
`loadEntityFeatures`, `setFeatureOverride`; signature `(db, actorUserId, input: unknown) →
ServiceResult`, zod schemas in `packages/shared/src/validation/plan-features.ts`, authorized by
`authorizePlatformAdmin`. Server actions are thin wrappers. No `/api/m/v1` routes (web only).

### Tests

- Shared: `Feature` enum ↔ seed parity; `DEFAULT_TIER_FEATURES` unchanged (pins today's map, like
  `palette-light-parity`).
- pgTAP (`supabase/tests/database`): tier resolution (team own / highest league / org raise /
  enterprise); override precedence (team over league over org; on wins at one level); Player Pro from
  tier, add-on, team override, player override on/off, force-off beats own subscription, grace for tier
  coverage; write functions refuse non-service callers, unknown entity, non-user-scope player override;
  audit rows written.
- Web: effective-features fallback on RPC error; `loadMe` features from the resolver; services' authz
  (non-admin `forbidden`), stale override `conflict`; call-site migration covered by existing page tests.

### Rollout

1. Apply the migration (seeds reproduce today exactly; no customer sees a change).
2. Deploy web + edge function.
3. Admin can then edit. Update CLAUDE.md: new glossary entries **PlanFeature** and **FeatureOverride**,
   and the **RosterPlayerPro** / **SubscriptionPlan** entries for the new Player Pro sources.

## Calls I made (check these)

- Team tier from the **highest** of its leagues (today arbitrary).
- When overrides at one level disagree, **on wins**.
- Tiers become independent (no automatic "higher includes lower"), with a warning instead.
- `player_pro` is not in any tier at launch, so nothing changes on deploy; you add it to a tier when ready.
- (Decided with you: only plan coverage earns Player Pro grace; overrides never do. Player Pro reaches a team through any level of its chain, like the add-on. A player on several teams is covered if any covers them.)
- Read failures fall back to today's code map (fail to defaults, not to Free).
- Player overrides are limited to person-level features (Player Pro).

## Left to the builder

- Exact SQL shape of the resolver (CTEs vs. plpgsql), indexes for search, pagination details.
- Component structure and styling within the existing admin page patterns and theme rules.
- ~~Whether the matrix confirm dialog count is exact or "about N".~~ Exact (see Admin UI).
