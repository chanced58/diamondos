# Roster Player Pro: plans that include Player Pro for every rostered player

Date: 2026-12-07

## Intent

Platform admins sell Player Pro (the recruiting profile at `/p/<handle>`, profile photo,
highlights, gallery) as part of a team, league or organization deal. Today Player Pro exists
only as a per-person `subscriptions` row (`entity_type = 'player'`), so a team that bought it
for its players has no way to get it. A platform admin needs one switch on a team's, league's
or organization's plan that says "this plan includes Player Pro for every player on the active
roster", plus a grace period so a player who leaves (or whose coverage ends) doesn't have their
recruiting page disappear mid-conversation with a college.

## Goals

- A platform admin can mark any team, league or organization plan as **including Player Pro**,
  and set that plan's **grace days**.
- Every covered player with an app account gets Player Pro immediately: same unlocks as a paid
  player subscription.
- When a player stops being covered (left the roster, the add-on was turned off, the plan
  lapsed), they keep Player Pro for the covering plan's grace days, then lose it.
- The player sees where their Pro comes from on `/players/me`.

## Non-goals

- Charging, seat counting or per-player pricing; Zoho sync of the new fields.
- Inviting or creating accounts for rostered players who have none (they're covered as soon as
  an invitation links their roster row, `players.user_id`).
- Mobile UI (Player Pro is web only today).
- A list or count of covered players on admin pages.

## Anti-goals

- A player who pays for Pro themselves must never lose it or be affected by roster coverage.
- A covered player's public page must never vanish before the grace period is over.
- League and organization plan moves (`move_league_to_organization`, the single-league plan
  merge, kept inherited plans) must never drop Player Pro coverage a league had.
- No second definition of "is Pro": the TypeScript check and the SQL check must not drift.

## Constraints

- All team, league and organization plan writes go through `set_subscription_plan`
  (`p_details` sets only the keys it names). Org plan rules live in
  `private.merge_single_league_organization_plan` and `private.keep_inherited_league_plan`.
- `subscriptions` is service-role / platform-admin only; `is_player_pro` is service-role only.
- Background jobs are `pg_cron` schedules listed in `admin_job_health` (see **BackgroundJobs**).
- Light theme parity; no raw colors (`no-raw-colors` test).
- Migration must be applied to prod before the web code merges (merge auto-deploys).

## Approaches considered

- **A. Live check plus an hourly "last covered" stamp: chosen.** `is_player_pro` grants Pro
  live from current coverage; an hourly job records how long each covered player's grace runs.
  Few moving parts. Cost: grace starts from the last stamp, so it can start up to an hour
  early, and a player covered for less than an hour gets none.
- **B. Triggers keep an exact coverage log.** Exact times, but about six trigger points
  (memberships, `players.user_id`, `league_members`, league moves, subscriptions) must agree:
  fragile, the same class of problem as the org plan rules.
- **C. A real `entity_type = 'player'` subscription per covered player.** Collides with
  players' own subscriptions (one open player subscription per user), floods Billing, and still
  needs A's job or B's triggers.

The user picked A, and grace days **set per plan by the admin** (over a fixed 30 days or "until
season ends").

## Design

### Who is covered

A user is **covered** right now when an open plan (`status in ('active','trial')`,
`includes_player_pro = true`) covers a team on which they have an active roster spot:

- team plan → that team;
- league plan → every team with an **active** `league_members` row in that league;
- organization plan → every league whose `organization_id` is the organization, then as above.

An active roster spot is an active `player_team_memberships` row whose `players` row has
`user_id` not null, `is_active = true` and is not guest-only (`is_guest_only = false`).

Coverage is the **union** of every source, regardless of which plan "applies" for tier
purposes: a team on its own Free plan in a league whose plan includes Player Pro is covered.
(Builder's call recorded: union is what "for all players on the active roster" of a league or
organization means.)

### Data

Migration `20261215000000_roster_player_pro.sql`:

- `subscriptions.includes_player_pro boolean not null default false` and
  `subscriptions.player_pro_grace_days smallint not null default 30` (check 0–365). A check
  keeps `includes_player_pro = false` on `entity_type = 'player'` rows.
- `public.player_pro_coverage (user_id uuid primary key references auth.users on delete cascade,
  covered_until timestamptz not null, updated_at timestamptz not null default now())`. RLS on,
  no policies (service role only).
- `private.player_pro_covered_users()` → `(user_id, grace_days, source_type, source_id,
  source_name)`: one row per user per covering plan, as defined above. The single definition
  of live coverage.
- `public.is_player_pro(uid)` redefined: own open player subscription **or** a live covering
  row **or** `player_pro_coverage.covered_until > now()`. Still service-role only.
- `public.player_pro_status(uid)` (service role) → `(is_pro, source, source_name,
  grace_until)` with `source` one of `own`, `roster`, `grace`, `none`, priority in that order
  (for `roster` with several sources, the name of any one, preferring team, then league, then
  organization). `is_player_pro` and this function share the same checks so they can't disagree.
- `private.stamp_player_pro_coverage()`: for every currently covered user, upserts
  `covered_until = greatest(existing, now() + max(grace_days over their sources) days)`.
  Monotonic: lowering a plan's grace days later doesn't shorten grace already earned. Grace 0
  means Pro ends the moment coverage ends.
- `cron.schedule('stamp-player-pro-coverage', '7 * * * *', 'select private.stamp_player_pro_coverage()')`,
  shown in `admin_job_health` like the other jobs. The migration runs one stamp at the end so
  coverage starts with a baseline.
- Rows of `player_pro_coverage` whose `covered_until` is more than 30 days past are pruned by
  the existing `prune-logs` job (or by the stamp itself).

### Plan rules

- `set_subscription_plan` / `private.write_plan_fields` accept `p_details` keys
  `includes_player_pro` and `player_pro_grace_days` (named only = changed, as today).
- `private.merge_single_league_organization_plan`: the merged plan includes Player Pro if either
  record did, with the larger grace days.
- The flag is independent of tier: any tier, Free included, may include Player Pro.
- `private.keep_inherited_league_plan` (latest body in `20261207000004_inherited_plan_dates.sql`):
  a league leaving an organization whose open plan includes Player Pro keeps it, whatever the
  tiers. Each of its three early returns (organization plan is Free; the joined organization
  already gives the tier; the league's own open record already has the tier) skips the tier
  copy as today but still makes sure the league ends up covered: unless the joined
  organization's open plan includes Player Pro, the league's own record is created (Free tier
  if only the flag is inherited) or updated with `includes_player_pro = true` and grace days
  `greatest(own, organization's)`.
- Coverage ends by plan **status** only (`active`/`trial` counts), as tier does today; a passed
  `ends_at` / `trial_ends_at` doesn't end it.
- Earned grace can't be revoked early in this version (turning the flag off or setting grace 0
  stops future stamps only). Recorded limitation; a reset path can come later.

### Web

- Validation: `planDetailsSchema` gains `includesPlayerPro: boolean` and
  `playerProGraceDays: int 0–365`, both optional; `DETAIL_COLUMNS` in `plans.ts` maps them.
  `PlanRecord` carries both.
- `PlanControl` (platform admin organization and league pages): display line adds
  "· Player Pro for rosters (N-day grace)" when on; edit mode adds a checkbox
  **Includes Player Pro for every rostered player** and, when checked, **Grace days** (number).
- Billing page (`BillingClient`, where team plans are edited): the same two fields on the
  create and edit forms for team, league and organization entities (hidden for player), and a
  "Player Pro" marker in the list.
- `getPlayerPro` calls `player_pro_status` and returns `{ isPro, source, sourceName,
  graceUntil, profile }`; every existing `isPro` gate keeps working unchanged. `/p/[handle]`
  keeps calling `is_player_pro`.
- `/players/me` badge: own → "Pro · Active"; roster → "Pro · Included with <name>"; grace →
  "Pro · Included until <date>" with a one-line note that it came from a former team's plan.
- `private.player_pro_status_bulk(uids uuid[])` (or a set-returning variant of
  `player_pro_status`) feeds the admin Pro markers, which today read only player subscriptions:
  the organization Players panel (`platform-admin-tree.ts`, `buildPlayerAssignments` input) and
  `(app)/admin/players`. No second definition of Pro.

### Profile creation for rostered players (user's choice: the player creates it)

Only self-signup (`/auth/callback` with `intent=player`) creates a `player_profiles` row, so a
player who joined by team invitation has none. For them:

- The sidebar's **My Profile** link shows when the user has a profile **or** `getPlayerPro`
  says Pro (`(app)/layout.tsx`, `Sidebar.tsx`).
- `/players/me` without a profile, for a Pro user, shows **Create my recruiting profile**: pick a
  handle (same rules and normalization as signup), then a private profile is created. Extract
  the callback's handle normalization and insert into one helper both use. A non-Pro user
  without a profile keeps today's onboarding prompt.
- Nothing is created automatically; the profile starts private and the player decides to
  publish.
- `(app)/layout.tsx` currently skips team-membership self-heal for anyone with a profile
  (`hasPlayerProfile`). Change it to skip only player-only accounts (a profile and no team
  membership or invitation), so a rostered player who creates a profile still self-heals.

### Docs and tests

- CLAUDE.md: a **RosterPlayerPro** glossary entry, the new job under **BackgroundJobs**, the
  migration note under Database, and **PlayerPro** / **SubscriptionPlan** updated to point to it.
- pgTAP (`supabase/tests/database`): coverage via team, league and organization plans;
  inactive membership, inactive `league_members`, inactive or guest-only player, no `user_id`,
  closed plan and flag off are not covered; grace after leaving and after the flag is turned
  off; grace 0; monotonic stamp; merge and keep-inherited carry the flag.
- pgTAP also: keep-inherited carries the flag through all three early returns, including a
  Free-tier organization plan; the bulk status function agrees with `is_player_pro`.
- Jest: `setPlan` payload includes the new keys; `PlanControl` draft; `/players/me` badge text
  per source; handle helper; create-profile action refuses non-Pro users and taken handles.

## Calls made while writing (check these)

- Coverage is the union of every source, not the tier-resolved plan.
- The flag works on any tier, Free included.
- Status alone ends coverage; plan dates don't.
- Earned grace can't be revoked early.
- Grace monotonic: lowering grace days doesn't shorten grace already earned.
- Players need an account linked to the roster row and an active, non-guest player record.
- Admin Pro markers switch to the shared status function.
- Self-heal skip narrowed to player-only accounts.

## Left to the builder

- Exact copy on the admin and player screens beyond what's above.
- Whether pruning lives in `prune-logs` or the stamp function.
- How `admin_job_health` labels a pure-SQL job (follow `collect-job-runs`).
- Index choices for the coverage query.
