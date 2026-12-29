# Organizations: several leagues under one roof

Date: 2026-11-29
Status: draft for review

## Intent

An organization such as Boise Little League runs one league per age division
(T-Ball, 9-10, 11-12, ...). Today each league in InningLink stands alone: its
own staff, its own player list, its own bill. The organization's board has to
be added to every league by hand, a child who moves from 9-10 to 11-12 becomes
a brand-new, unrelated player, and nothing knows how old anyone is.

Adult organizations have the mirror problem: a 40-year-old plays in the 18+
league and the 33+ league in the same season. The app's league tools assume a
player is on one team anywhere, so releasing them from one league ends their
spot in the other.

This design adds the **Organization** above leagues, one registry of people
per organization, age divisions with an eligibility check, and a season
rollover tool that moves players up.

## What was decided with Chance

- An organization owns: **org admins who administer every league in it**, and
  **one player registry** across its leagues.
- Billing: an organization pays **per league or one price for the whole
  organization**; prices are negotiated, not self-serve.
- Age eligibility **warns, and an admin can override** (kids playing up,
  exceptions). It never blocks.
- Players move up through a **season rollover tool** (bulk, reviewed by the
  org admin); moving one player by hand also works.
- **Every league in an organization schedules its own games**
  (`schedules_games`, real teams, as adult leagues do today), so stats stay
  with the team a player played for and a move never changes past standings.
- **A family's app access follows the player**: the player's account and
  linked parents carry to the new spot, and their seats on the old team end.
- **Whether coaches may add players is each league admin's decision** (an
  adult league may allow it, a Little League may not).
- **A refused merge alerts the league and organization admins.**
- **Organization pages are built now**, including a public organization
  page, and the organization chooses whether its leagues are **public or
  limited to members**.

Everything else below is a proposal (marked *my call* where it matters).

## Goals

1. An organization groups leagues. Its admins administer all of them and can
   add a league without a platform admin.
2. A person is registered once per organization and can hold a spot in any
   number of its leagues at the same time, on a different team in each.
3. A player's history survives a move between leagues: the organization sees
   one person with a line per league and season.
4. Each league can carry an age range. Placing an out-of-range player warns
   and records the override.
5. At a new season, one screen proposes each player's league from their age
   and applies the moves in bulk.
6. One subscription can cover a whole organization.
7. Leagues that are not in an organization keep working exactly as today.

## Non-goals (first version)

- Organization-wide messaging, shared fields or scheduling across leagues.
- Custom domains for the organization page.
- Parent self-registration or payments from families.
- A team that plays in two leagues. The database allows it; the app still
  picks one league per team (`getLeagueForTeam`). Unchanged here.
- Combined leaderboards across leagues.
- A league-season table. League seasons stay text labels (`current_season`).
- Organization screens in the mobile app. Mobile gets every league through
  the existing League admin list; organization tools open on the web.
- Picking pitch-count rules from a player's age. Leagues still choose a
  ruleset by hand.
- Leagues whose teams create their own games joining an organization. The
  stats rebuild for those leagues attributes by a player's current team, so
  moves would rewrite past seasons; they switch to league-scheduled games
  first.

## Anti-goals

- **Never block game night.** Eligibility is checked when a player is placed
  in a league, never at lineup or scoring time, and never offline.
- **No change to offline scoring or the mobile database.** No WatermelonDB
  schema change; phones in the field on older builds keep working.
- **No rewrite of `game_events` or past stats.** Moving a player moves no
  history.
- **No leak of children's details.** Dates of birth and contact details in
  the registry are readable only through services that check the caller.

## Constraints found in the code

- `players.team_id` is read as "the player's one team" in about 68 places,
  in RLS policies across roughly ten migrations, in `sync_league_roster_record`
  and in the mobile database (`Player.teamId`). `is_active`, `disabled_at`
  and `jersey_number` live on the player row.
- `fn_transfer_player` takes the "from" team from `players.team_id` whatever
  league it is in; `fn_release_player` ends every active membership of the
  row and requires `players.team_id`.
- "Free agent" is `players.team_id IS NULL` plus a `league_players` row.
- One human on two teams is already modelled as **two `players` rows** that
  share `user_id`; invitations claim one row per team, and `/me` maps one row
  to one team.
- League staff checks (`is_league_staff`, `get_league_role`,
  `authorizeLeagueStaff`, `getLeagueAccess`, `/me` `leagueRoles`, league
  channel membership) all read `league_staff` rows.
- The web league admin picks "the" league with `getLeagueForStaff` (first
  seat, no order). Only League Games accepts `?leagueId=`
  (`resolve-admin-league.ts`). The setup wizard has the same problem.
- League navigation is gated on the **active team's** tier, so league staff
  with no team see no league links.
- Tier resolution (`resolveTeamTier`, edge `resolve-tier.ts`): team's own
  subscription, else one league's, else free. `subscriptions.entity_type` is
  `team | league | player`.
- `/api/m/v1` compatibility rule: responses and requests only gain optional
  fields.
- Date of birth is stored and never used; there is no age logic.
- For leagues without `schedules_games`, the setup wizard creates
  league-owned `opponent_teams` (no `players` rows), and the snapshot rebuild
  (`recomputeTeamGameSnapshot`, rerun for every season every six hours)
  credits players through `players.team_id`. `schedules_games` leagues have
  real teams and credit the team played for in each league game
  (`scope = 'team'` rows), and `ensureTeamSeason` creates each team's season
  from the league's season name when a league game is added.
- Coaches' roster adds (`lib/services/roster/roster-players.ts`, web and
  `/api/m/v1`) write `players` and `player_team_memberships` only — no
  `league_players` row — so `league_players` alone is not the list of a
  league's players.
- `packages/database/src/types/supabase.ts` is behind the migrations
  (custom domains, schedule engine tables). Regenerate it as part of phase 1.

## Approaches

The organization table, staff and billing have one sensible shape. The real
choice is **how one person holds spots in several leagues**.

### A. One `players` row, several active teams

Make `player_team_memberships` the truth and let a row be active on two
teams. This is the "pure" model and the database half-allows it already.

Cost: every one of the ~68 `players.team_id` reads, the RLS policies, the
roster-record sync, the transfer and release functions, and the mobile
database and sync all change; active/disabled and jersey number move to the
membership. A phone on an older build filters players by `team_id` locally,
so a two-team player would be missing from one team's roster at the field.
That breaks two anti-goals.

### B. One roster spot per league, linked to one person (chosen)

Keep `players` rows as they are — a row is a person's spot in **one league**
(their team there, their jersey, their active flag) — and add an
organization-level person record that the rows point to. The 40-year-old is
one person with two rows: one in 18+, one in 33+. A child moving up gets a
new row in the new league; the old row stays with its history.

This is how the app already represents one human on two teams, so roster,
lineup, scoring, RLS, sync and old phones are untouched. Within a league the
existing transfer and release functions become correct as written, because a
row never spans leagues. Cost: name and date of birth exist on the person
and on each row (kept in step by one function), cross-league views join
through the person, and existing leagues need a match-and-merge pass when
they join an organization.

### C. A, hidden behind compatibility views

Do A in the database and keep a `team_id`-shaped view for old readers. It
keeps old code compiling but not correct (a view cannot say which of two
teams is "the" team), and RLS on views is a new hazard. Dropped.

**Chosen: B.** *My call* — Chance handed over the how.

## Design

### 1. Organization and its staff

New tables (migrations, RLS on):

- `organizations`: `id`, `name`, `slug` (unique, same format rule as league
  slugs), `logo_url`, `state_code`, `default_age_cutoff_month`,
  `default_age_cutoff_day`, `created_by`, timestamps.
- `organization_staff`: `organization_id`, `user_id`, `is_active`,
  `joined_at`, unique per pair. One role in v1: organization admin.
  A trigger refuses removing the last active admin (as
  `guard_last_league_admin` does for leagues).
- `leagues.organization_id` (nullable, FK). Null = standalone league.

**Org admins get league authority by materialized seats** (*my call*). A
sync function, `sync_organization_league_staff(organization)`, keeps a
`league_staff` row with role `league_admin` for every active org admin in
every league of the organization, fired by triggers on `organization_staff`
and on `leagues.organization_id`. This follows the existing derived
league-channel membership pattern. Because the seats are ordinary
`league_staff` rows, every existing check, `/me` `leagueRoles`, league
channels and the mobile League admin list work with no change, on old builds
too.

`league_staff` gains `org_granted boolean default false` and
`direct_role league_role null`:

- A user with no seat gets a row with `org_granted = true`,
  `direct_role = null`.
- A user who already had a seat keeps it; `direct_role` remembers their own
  role, `role` becomes `league_admin`, `org_granted = true`.
- When the org seat ends or the league leaves the organization, the row
  falls back to `direct_role`, or is removed when that is null.
- League admins cannot remove or demote an `org_granted` seat (guard trigger;
  the League Staff card shows "Organization admin" with no Remove).
- `guard_last_league_admin` counts org-granted admins as admins.

Who does what:

- **Platform admins** create an organization, name its first admin (by
  invitation, as for league admins today), attach an existing league to it
  and detach one.
- **Org admins** edit the organization, add and remove org admins, create a
  league inside it (which then runs through the existing setup wizard), and
  use the registry and rollover below.

**Organization leagues schedule their own games.** A league created inside
an organization has `schedules_games = true` and real teams
(`createLeagueManagedTeam`), whatever its type. Attaching an existing league
is refused until it has `schedules_games` on and no league-owned
`opponent_teams` members, with a message saying so; `setLeagueSchedulesGames`
refuses to turn it off while the league is in an organization.

RLS: `organizations` readable by its staff, by staff and members of its
leagues, and platform admins; updated by its admins. `organization_staff`
readable by the organization's admins and the user themself; written through
services.

Services live in `apps/web/src/lib/services/organizations/` with the usual
`(db, actorUserId, input) → ServiceResult` shape and an
`authorizeOrganizationAdmin` beside `authorizeLeagueStaff`.

### 2. Reaching the right league on the web

This is needed the moment one person administers five leagues.

- Every `/league/admin/**` page, `/league/setup` and the app layout resolve
  the league through one helper (generalize `resolveAdminLeague`): explicit
  `?leagueId=`, else a remembered "active league" (per-device, like the
  active team), else the active team's league, else the first seat **in a
  stable order**. The wizard sets up the league it was opened for.
- The sidebar gets a league switcher for anyone with more than one league
  seat, grouped by organization.
- League navigation is shown from the **league's** plan (its own
  subscription or its organization's), not the active team's, so staff with
  no team see their leagues.
- New web area `(app)/organization/[orgSlug]/…`: Overview (leagues with
  their age ranges and counts, Add league, org admins), Players (registry),
  New season (rollover). Add the route to `THEMED_PATH_PREFIXES`.
- `/api/m/v1/me` gains optional `organizationRoles`
  (`[{ organizationId, name, slug }]`); mobile shows an "Organization (opens
  on the web)" link and nothing else.

### 2a. Public organization page and league visibility

**Visibility.** `leagues.visibility` today is `public` or `signed_in`. It
gains a third value, `members`. `organizations` gains
`league_visibility` (`public` | `members`, default `public`): the
organization's choice, applied to every league in it and to leagues added
later (a trigger keeps `leagues.visibility` in step, and the league's own
visibility control is read-only while it is in an organization). Org admins
change it on the organization Overview.

*My call — check this:* a **member** is anyone who belongs to the
organization: its admins, and the staff, coaches, players and parents of any
team in any of its leagues. So a parent with a child in 9-10 can also see
the 11-12 standings. The stricter reading — only that one league's own
members — is a one-line change to the check if you want it.

`members` is enforced wherever `signed_in` is today: `/l/[slug]`, the team
stat page `/l/[slug]/team/[teamId]`, and the mobile league home routes
(`loadLeagueHome`, `loadLeagueTeam`). A signed-out visitor is sent to sign
in; a signed-in non-member gets 404. Per-player `public_opt_out` still
applies on top.

**Public page** at `/o/[slug]` (always Light, like the other public pages):

```
[logo]  Boise Little League                                  Spring 2027

Leagues
  T-Ball        ages 4-6     8 teams     Standings →
  Minors 9-10   ages 9-10   10 teams     Standings →
  Majors 11-12  ages 11-12   8 teams     Standings →

This week
  Sat 9:00   Majors   Tigers vs Cubs       Field 2
  Sat 11:00  Minors   Red Sox vs Braves    Field 1
Recent results
  Majors   Tigers 6, Mets 4
```

- League cards link to each league's existing home page. Games come from
  `league_games` across the organization's leagues.
- With `members` visibility, a visitor who isn't a member sees the
  organization's name and logo and a sign-in prompt — no leagues, teams,
  games or names.
- Assembled by a `loadOrganizationHome` service beside `loadLeagueHome`,
  from existing league data; no new snapshot tables.
- Each league home gets a link back to its organization. Mobile links to
  the page on the web from League.

### 3. One registry of people

New table `organization_players` — the person: `id`, `organization_id`,
`first_name`, `last_name`, `date_of_birth`, `email`, `phone`, `notes`,
`created_by`, timestamps. **Service role only** (no policies for `anon` or
`authenticated`), like `player_profiles`: it holds minors' birth dates.

Links:

- `players.organization_player_id` (nullable FK). A linked row is that
  person's spot in one league.
- `league_players` gains `organization_player_id` (denormalized) with a
  partial unique index on `(league_id, organization_player_id)` for
  registered, non-guest rows: **one spot per person per league**, enforced by
  the database (*my call* on the denormalized column).
- `league_players` gains `ended_at` / `ended_by`: the person's spot in that
  league is over (moved up, left). Ended spots drop out of the league's
  player list and free-agent counts by default; their stats and snapshots
  stay.

Functions (service role only), each atomic:

- `fn_register_organization_player(org_player, league, team?, jersey?,
  actor)`: creates the `players` row (copying name and date of birth), the
  `league_players` row and, when a team is given, the membership — reusing
  the body of `fn_create_league_player`. Re-opening an ended spot in the same
  league reactivates the same row rather than making a second one.
- `fn_end_league_registration(league, player, actor)`: releases the player
  from their team in that league, sets `ended_at`, and marks the row
  inactive.
- `fn_update_organization_player(...)`: updates the person and every linked
  `players` row's name and date of birth in one statement, so rosters and
  phones stay right.
- `fn_merge_organization_players(keep, remove)`: repoints rows; refused when
  both have a spot in the same league. `fn_unlink_player(player)` undoes a
  wrong match.

Hardening while here: `fn_release_player` ends only the membership on the
row's own team in that league (today it ends all of the row's memberships;
harmless under one-row-per-league but wrong to leave).

**Registering a player in an organization's league** (league admins, web and
mobile, through the existing `createLeaguePlayer` service): the service
looks for the person first.

- Exact name and date of birth match one person with no spot in this league
  → `conflict` / `possible_same_person` with that person's name, birth year
  and current leagues; the admin confirms "same person" or "someone else".
- No match → a new person is created with the spot.
- Requests from app builds that don't send the new optional confirmation
  field behave as today (a new person is created); the pair shows up in the
  duplicates list. No new refusals for old builds.

Matching reuses `packages/shared/src/integrations/historical/player-matching.ts`.

**Whether coaches add players is the league admin's choice.** New column
`leagues.coaches_can_add_players` (boolean), changed only by league admins
in league settings (web and the mobile league admin). Existing leagues and
standalone leagues default to true, so nothing changes for them; a league
created inside an organization starts true for `adult` and false otherwise.

- Off: `createRosterPlayer` answers `forbidden` ("Players are added by the
  league") for a team coach; league and org admins still add through it. The
  web and mobile roster screens hide Add player (the roster response gains
  an optional `canAddPlayers`; an older phone build shows the refusal
  message instead). Reactivating a player the coach deactivated is still
  allowed; adding a **guest** at the field is never affected.
- On: coaches add as today, and in an organization league the service also
  creates the person and the `league_players` row. It never asks the coach
  to confirm a match — a likely match goes to the duplicates list for the
  org admin.

Either way everyone on a roster is in the registry.

**Name and date of birth belong to the person** (*my call*). On a linked
row, league admins' edits go through `fn_update_organization_player`; a team
coach's roster edit that changes either field is refused (`conflict`,
"managed by the organization"), while unchanged values pass, so older phone
builds that resend the whole record still save jersey and position edits.

**When an existing league joins an organization**, a backfill creates or
matches a person for every active non-guest player on the league's teams and
every registered, non-guest `league_players` row (adding the missing
`league_players` rows):
exact name + date of birth links automatically; same name with a missing or
different date of birth goes to a **Possible duplicates** list on the
registry page for the org admin to merge or dismiss. Detaching a league
clears the links on its rows.

**Registry page** (org admins): every person with their spots.

```
Players                               [ Add player ]  [ Possible duplicates (3) ]
Search ______   League: All ▾   Status: Active ▾

Name            Born        Age*  Leagues
Avery Cole      2015-03-02   11   Majors 11-12 · Tigers #7
Dana Ruiz       1986-06-19   40   18+ · Mudcats #22   |   33+ · Old Sox #22
Sam Ortiz       2017-09-14    9   — (not placed)
* league age for the current season
```

A person's page shows contact details, each league spot (team, jersey,
since, ended) with Add to league / Remove from league, and a stats line per
league and season read from the existing league snapshots by row.

**Accounts follow the player.** An account is still first attached to a
person only by an invitation (*InviteAcceptance*); the registry never links
by email. After that, within one person:

- A new spot (rollover or Add to league) copies `players.user_id` from the
  person's existing row.
- Whenever a linked row's team changes in an organization league —
  assignment, trade, release, rollover, Clear rosters (*my call*: one rule
  for all of them) — one service step, `carryFamilyAccess`, runs after the
  move: on the new team the player's account gets a `player` seat and each
  parent linked to the person's rows gets a `parent` seat and a
  `parent_player_links` row for the new row; on the old team the player's
  seat ends, and a parent's seat ends unless they have another active child
  there. Coach and staff seats are never touched. Their open invitations to
  the old team are cancelled (`cancelTeamInvitationsForUser`), so membership
  self-heal does not rebuild the seat.
- The 40-year-old's two rows share the account; each team's seat is its own.
- `fn_merge_organization_players` is refused when the two people's rows
  carry different accounts, and `fn_unlink_player` clears nothing but the
  link, so a wrong match can never hand an account another child's data
  without a deliberate second step by a platform admin.

**A refused merge raises an alert.** A merge is refused when the two people
have different accounts or both hold a spot in the same league — whether an
org admin asked for it or the join-time backfill's automatic match hit it.
Each refusal is saved (new table `organization_player_merge_alerts`: the two
people, the reason, who or what tried, open / resolved, service role only)
and:

- sends a push (`sendPush`) to the organization's admins and to the league
  admins of every league either person has a spot in, naming the two players
  and the reason;
- shows as a "Needs attention" entry at the top of the registry's Possible
  duplicates list for org admins, and as a banner on League Players for
  those league admins (names and reason only; a league admin sees no details
  of a person outside their league).

An org admin resolves it by marking them different people, unlinking the
wrongly matched row, or — after fixing the cause, such as two accounts for
one child — merging again. Resolving clears the banner for everyone.

### 4. Age divisions and eligibility

- `leagues` gains `age_min`, `age_max` (either may be null: 33+ is min 33,
  no max), `age_cutoff_month`, `age_cutoff_day`. A league created inside an
  organization starts with the organization's default cutoff. All null = no
  age division, no check. Edited by league admins in league settings and the
  setup wizard (one extra optional step).
- `leagueAge(dateOfBirth, cutoffMonth, cutoffDay, seasonYear)` and
  `checkEligibility(league, dateOfBirth, seasonYear)` →
  `ok | too_young | too_old | unknown_birth_date`, pure functions in
  `@baseball/shared` with tests (leap days, cutoff on the birthday).
- Season year: the four-digit year in the league's `current_season`, else
  the current year; the rollover asks for it outright.
- Checked in three places only: registering a player in a league, the
  registry's Add to league, and the rollover. A result other than `ok`
  comes back as `conflict` / `age_ineligible` with the age and the range;
  the admin confirms and the service is called again with
  `acceptIneligible: true` — the same pattern as `jersey_conflict`. The
  override is recorded on `league_players` (`age_override_by`,
  `age_override_at`). An unknown birth date is a softer notice with the same
  confirm.
- Guests, lineups, scoring and trades inside a league are never checked.
- League lists and the registry show the league age and flag out-of-range
  players.

### 5. Season rollover

Organization → **New season** (org admins, web).

1. Enter the season name and year. Per league, choose **Keep teams** (adult
   leagues' default) or **Clear rosters** (everyone staying becomes a free
   agent for the new draft; the default for other leagues).
2. Review one table of every active spot:

```
New season: Spring 2027                        Showing: Changes only ▾
Player        Age '27   Now              Next season
Avery Cole      12      Majors 11-12     Majors 11-12        (stays)
Sam Ortiz       11      Minors 9-10      Majors 11-12 ▾      moves up
Jo Park         13      Majors 11-12     — choose — ▾        aged out, no league fits
Dana Ruiz       41      18+              18+                 (stays)
Dana Ruiz       41      33+              33+                 (stays)
Lee Marsh       —       Minors 9-10      Minors 9-10 ▾       no birth date
                                           [ Apply 38 moves ]
```

   The proposal is per spot: still in range → stays; out of range → the one
   organization league whose range fits, or "choose" when none or several
   fit. Options per row: any league in the organization, or Not returning.
   The proposal logic is a pure function in `@baseball/shared`.
3. Apply. For each change the service ends the old spot and registers the
   person in the new league as a free agent (overrides recorded); teams are
   then assigned with the existing league tools. Each move writes a
   `player_transfers` row (`transfer_type = 'reassignment'`). Each league's
   `current_season` is set to the new name; team seasons need no step of
   their own, because `ensureTeamSeason` creates each team's season when the
   league schedules its first game of the new season, and games already
   scheduled stay in the season they were created in. Family access follows
   each move (see *Accounts follow the player*). The run is per player and safe
   to repeat: the result lists what moved and what failed, and a second run
   picks up the rest.

Moving one player at any time is the same two steps from the person's page.

### 6. Billing

- `billable_entity_type` gains `organization`; `subscriptions` gains
  `organization_id`, the entity check and the one-active-subscription index
  are extended to match.
- Tier resolution becomes: the team's own subscription → its league's own →
  **the league's organization's** → free, in both `resolveTeamTier` and the
  edge `resolve-tier.ts`.
- **Per-league pricing** is the existing league subscription, one per league
  in the organization. **Per-organization pricing** is one organization
  subscription covering every league in it, including leagues added later.
- Prices are set by a platform admin in `/admin/billing`, which gains
  organization rows. No checkout. The Zoho subscription sync should treat an
  organization subscription like the others; confirm its field mapping when
  building this phase.

## Order of work

Each phase ships on its own and leaves the app working.

1. **Organization foundation**: tables, org admins and materialized league
   seats, create/attach league, the web league switcher and explicit-league
   pages, league navigation from the league's plan, `/me`
   `organizationRoles`, regenerated database types.
2. **Organization pages and visibility**: the `members` visibility value,
   the organization's setting, the public `/o/[slug]` page.
3. **Player registry**: `organization_players`, links, registration through
   the person, the coaches-can-add setting, join-time backfill, duplicates,
   merge and merge alerts, ended spots, the registry pages, family access
   following the player, the release hardening.
4. **Age divisions and eligibility.**
5. **Season rollover.**
6. **Organization billing.** Independent of 2-5; can move earlier if a deal
   needs it.

## Testing

- pgTAP: seat sync (grant, existing seat, org seat ends, league detaches,
  last-admin guards), registry functions (one spot per person per league,
  re-open, merge refusal), RLS (registry unreadable by `authenticated`).
- Jest: `leagueAge`, `checkEligibility`, the rollover proposal, the
  organization services' authorization, `createLeaguePlayer` in an
  organization league with and without the new optional fields, tier
  resolution order.
- A standalone league's behaviour is pinned by the existing suites; none of
  them should need to change.

## Documentation

Add **Organization**, **OrganizationPlayer**, **LeagueAge** and
**SeasonRollover** to the CLAUDE.md glossary, and correct **FreeAgent**,
**LeaguePlayer** and **PlayerTransfer** for ended spots and per-league rows.

## Left to the builder

- Column types, index names, and the exact trigger wiring for the seat sync.
- How the "active league" is remembered on the web (cookie vs. local
  storage), following how the active team is done.
- Page layout details within the sketches above.
- Batch size and progress reporting for the rollover apply.

## Rollout notes

- Production is the only database. Confirm before applying each migration.
- No data changes for existing leagues until a platform admin attaches one
  to an organization; the backfill runs at that moment and only links rows.
