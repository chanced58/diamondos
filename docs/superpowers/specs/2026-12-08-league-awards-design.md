# League awards — design

Date: 2026-12-08 · Status: draft for review

A throwaway preview of the admin page and both public views, approved by the owner, lives at
`apps/web/src/app/demo/league-awards/` (uncommitted; delete before shipping). This document is
what to build for real.

## Why

League admins want to record their league's honors: who won the league each season, and awards
they define themselves (MVP, Cy Young, a team Sportsmanship award…). Today there is nowhere to put
them, and the public league page has no record of champions. Every season should have a League
Champion, entered by hand.

## Goals

- **League Champion** exists for every league, can't be deleted, is given to a **team**, and holds
  at most one team per season, entered by hand (never derived from standings or playoffs).
- League admins **define other awards**: a name, an optional description, and whether it goes to
  **a player or a team** (chosen when the award is created).
- Admins **assign winners** per award per season. An award may have **several winners** in a season
  (co-MVPs, a Gold Glove at each position). Each winner may carry a short note (".412, 9 HR").
- A player winner records **the team they played for that season** (players change teams).
- Winners may be current teams and players or **past ones from imported history**.
- The admin sees which past seasons are **missing a champion**.
- **Public display** on the league home page (a "Champions & Awards" section) and a new public
  **awards page** listing every season's champion and every award's winners.

## Non-goals

- Mobile screens. The mobile league home is unchanged (see Public display).
- Awards on league player pages or team pages (a later, easy lookup on the new tables).
- Voting, nominations, award images or trophies, organization-wide awards.
- Computing the champion from standings or playoff games.

## Anti-goals

- A wrong or half-entered champion showing publicly (a season with none shows nothing, never
  "Missing").
- Awards drifting from the real records: a winner must point at a real player or team row, so
  renames show through.
- Two admins editing at once silently overwriting each other.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | Two tables: `league_awards` (award types, League Champion as a built-in row per league) and `league_award_winners` | One model for every reader; the champion rule is still enforced by the database. Costs a migration and a service layer like Announcements & sponsors. |
| B | Like A, with the champion in its own table | "One per season" is a plain key, but every reader (admin, league home, awards page) needs two code paths. |
| C | One JSONB blob on `leagues` (like `leader_config`) | Fastest, but no foreign keys to players and teams, concurrent saves overwrite each other, and awards on player pages later are awkward. |

The owner picked **A**.

## Data model

Migration `supabase/migrations/20261218000000_league_awards.sql` (next free timestamp; check at
build time). RLS on, **no policies**: every read and write goes through service-role services, as
for `league_announcements`. Update `packages/database/src/types/supabase.ts` and add a CLAUDE.md
Database note and a **LeagueAward** glossary entry.

### `league_awards` — award types

| Column | Notes |
|---|---|
| `id` uuid pk | |
| `league_id` uuid not null → `leagues` on delete cascade | |
| `name` text not null | trimmed, 1–60 chars; unique per league case-insensitively (`unique (league_id, lower(name))`) |
| `description` text not null default `''` | ≤ 200 chars |
| `recipient` text not null | `'player'` or `'team'` |
| `is_champion` boolean not null default false | the built-in League Champion |
| `sort_order` integer not null | display order of the custom awards; the champion always shows first regardless |
| `created_by`, `created_at`, `updated_at` | `updated_at` trigger-maintained; used for edit conflicts |

Rules held by the database:

- At most one champion row per league (partial unique index on `league_id where is_champion`).
- A champion row has `recipient = 'team'` and `name = 'League Champion'`.
- Every league has its champion row: an `after insert on leagues` trigger creates it, and the
  migration backfills existing leagues.
- The champion row can't be deleted, renamed or have its recipient changed while its league exists
  (a guard trigger; it must still let `on delete cascade` from `leagues` through — cover with a
  pgTAP test).
- `recipient` can't change once the award has winners (guard trigger; the UI disables it too).
- At most `MAX_LEAGUE_AWARDS` = 30 custom awards per league (my call), checked by the insert
  function below.

### `league_award_winners`

| Column | Notes |
|---|---|
| `id` uuid pk | |
| `league_id` uuid not null → `leagues` on delete cascade | must equal the award's league (trigger) |
| `award_id` uuid not null → `league_awards` on delete cascade | |
| `award_is_champion` boolean not null | copied from the award by a before-insert trigger, so a partial unique index can hold "one champion per season" |
| `season` text not null | a league season name, e.g. "2025 Summer" (see Seasons) |
| `player_id` uuid null → `players` (on delete set null) | set at write time for a player award, null for a team award (trigger checks against `recipient` on insert and update) |
| `player_name` text not null default `''` | the player's "First Last" copied at every write, so the award still reads right if the player row is ever deleted |
| `team_id` uuid null → `teams`, `opponent_team_id` uuid null → `opponent_teams` (both on delete set null) | exactly one set at write time: the winning team, or the team the player played for that season |
| `team_name` text not null | the team's name copied at every write (same reason) |
| `note` text not null default `''` | ≤ 200 chars; shown publicly |
| `created_by`, `created_at`, `updated_at` | |

Foreign keys are `on delete set null` with name copies, not `restrict`, because the platform admin
"Remove team" action hard-deletes `teams` rows and a raw foreign-key error there would be worse
than an award that keeps showing the deleted team's name unlinked (my call). Readers show the live
name when the row still exists, else the copy. The write-time checks (exactly one team, player set
for a player award) apply on insert and update only, so a later delete can't violate them.

Uniqueness:

- One champion per season: `unique (award_id, season) where award_is_champion`.
- A player wins an award once per season: `unique (award_id, season, player_id) where player_id is not null`.
- A team wins a team award once per season: `unique (award_id, season, coalesce(team_id, opponent_team_id)) where player_id is null and coalesce(team_id, opponent_team_id) is not null`.

Winners are listed in the order they were added (`created_at`).

### `league_award_seasons` — seasons the admin added

The owner wants admins to record seasons InningLink has no data for (e.g. a 2015 champion).
`league_award_seasons` (`league_id` → `leagues` on delete cascade, `season` text 1–60 trimmed,
`created_by`, `created_at`; `unique (league_id, lower(season))`). An added season may be deleted
only while it has no winners (service check, `conflict`).

### Database functions (service role only)

- `insert_league_award(p_league_id, p_name, p_description, p_recipient, p_actor)`: under a
  per-league advisory lock, checks the limit (HINT `award_limit_reached`) and appends with the next
  `sort_order`, like `insert_organization_promotion`.
- `move_league_award(p_award_id, p_direction)`: swaps order under the same lock, like
  `move_league_promotion`.
- Setting a champion never overwrites another admin's entry (my call). **Enter champion** is a
  plain insert: when the season already has one, the unique index refuses it and the service
  answers `conflict` "Another admin just entered this season's champion. Reload to see it."
  **Change** is an update carrying `expectedUpdatedAt`, refused with `conflict` when the row changed
  since the form opened. **Clear** deletes with the same `expectedUpdatedAt` guard.

## Who may do what

- **Edit:** league admins and platform admins (`authorizeLeagueStaff` with `requireAdmin` and
  `allowPlatformAdmin`). League managers are refused and don't see the link (as with Announcements
  & sponsors). My call.
- **Plan:** any plan, Free included (owner's decision). No plan check anywhere.
- **Setup:** the league must have finished setup (`leagues.setup_completed_at`). Only the main
  League Admin page redirects to setup today, so the awards page redirects to `/league/setup` itself,
  and every write service refuses an unset-up league with `conflict` "Finish setting up the league
  first." (the platform admin league page renders the manager read-only for such a league). The
  public section and awards page simply show nothing until there are entries.

## Seasons

The seasons offered are, merged and newest first by `compareSeasonNames`:

1. the league's season list as the league home builds it (`loadSeasonView`: snapshot seasons, live
   and imported, plus `leagues.current_season`);
2. seasons the admin added (`league_award_seasons`), via an **Add earlier season** box on the
   By season tab (name, e.g. "2015 Summer"; refused when it matches an existing season
   case-insensitively);
3. any season that already has winners, so a season whose import was undone stays reachable to fix
   or remove its winners.

The service refuses a season not in that merged list (`invalid`). The missing-champion banner
covers every season in the list except the current one ("Season in progress"). Added seasons are
labeled "Added here" in the select and can be removed (✕) while they have no winners. The public
pages show winners for any stored season.

## Who can be picked

- **Teams** (champion and team awards, and a player's "team that season"), grouped "Teams in the
  league" and "Past teams":
  - the league's `league_members` teams (app teams and league-owned opponent teams, active or not);
  - its historical teams (`opponent_teams` with `league_id` = the league and `is_historical`);
  - any team on the league's snapshot rows for any season (`team_id` / `opponent_team_id` on
    `league_player_stat_snapshot` and `league_standings_snapshot`), so a team removed from the league
    (its `league_members` row is hard-deleted) can still be a past champion;
  - any team already on one of the league's winners, so editing an existing winner never breaks.

  League roster records (`linked_team_id`) are never offered. The service refuses any other team.
- **Players:** every non-guest player the league knows — the set the historical import's private
  `loadLeaguePlayers` (`lib/services/historical-import/`) accepts (`league_players`, active rosters
  of active member teams, players the league's imports know), plus any player on the league's
  snapshot rows and any player already on a winner. Factor that query out of the import service
  (it needs the import `service` key) into a shared loader rather than copying it. Loaded once for
  the page and searched in the browser by name, team or number (fine at league sizes; the builder
  may switch to a server search past ~2,000). The service refuses any other player. When a player
  is picked, "team that season" defaults to the team of their snapshot line for that season, else
  their current team; the admin can change it.
- A **combined** player (**LeaguePlayerCombine**) is shown under the kept player on the public
  pages, following the merge chain for that season (my call), so awards follow the combine.

## Admin page

`(app)/league/admin/awards` (`?leagueId=`), linked "Awards →" from League Admin's Home Page section
next to "Announcements & sponsors →", and rendered on the platform admin league page as
Announcements & sponsors is. Built from the approved preview:

- **By season** tab: season select (marks current and missing-champion seasons); the League
  Champion card first (Enter champion / Change / Clear, team picker, note); then one card per
  award in order, each listing winners (player #jersey · team — note, or team — note) with Edit and
  Remove, and Add winner / Add another winner. Duplicate winners are refused inline.
- **History** tab: table of seasons × champion and each award; a season name opens it in By season.
- **Award types** tab: League Champion first ("Built in", "Team award", no actions); custom awards
  with Player/Team badge and winner count, ▲ ▼ Edit Delete. Add/edit form: name, description, Given
  to (a player / a team; disabled once it has winners), common-name quick picks (MVP, Cy Young,
  Rookie of the Year, Gold Glove, Silver Slugger, Reliever of the Year, Batting Title, Comeback
  Player). Deleting asks first and names how many winners go with it.
- A banner at the top names past seasons missing a champion; each opens that season.

Edits carry the row's `updated_at` they opened (`expectedUpdatedAt`) and are refused with
`conflict` when it changed, as promotions do. Every action refreshes the page.

## Services

`apps/web/src/lib/services/league-admin/league-awards.ts`, each `(db, actorUserId, input: unknown) →
ServiceResult`, inputs validated with zod schemas in `packages/shared/src/validation/league-awards.ts`:

- `loadLeagueAwardsAdmin` — awards, winners, seasons (with current), team options, player options.
- `saveLeagueAward` (create through `insert_league_award`, or update), `deleteLeagueAward`,
  `moveLeagueAward`.
- `setLeagueChampion`, `clearLeagueChampion`.
- `saveAwardWinner` (create or update), `removeAwardWinner`.
- `addAwardSeason`, `removeAwardSeason`.

Server actions in `(app)/league/admin/awards/actions.ts` wrap them. No `/api/m/v1` routes (no mobile
UI). Database errors map to `conflict` (unique violations, HINTs above; serialization failures via
`concurrentWriteRefusal`) or `failed`, reported with `reportError` area `league.awards`.

## Public display

### League home section

- New section id `awards` ("Champions & Awards") in `ALL_SECTIONS`, right after `standings` (the
  array order is the page order), on by default, with a toggle in the existing Home Page section
  settings like the others. `withPromotionBlocks` puts the sponsors block right after standings, so
  the section lands after "Our sponsors"; leave that as is (my call).
- Shows the season the league page is showing when it has a champion or any winner; otherwise the
  newest season that has one, with the season named in the champion banner. It has **no season
  select of its own** — the page's Season picker drives it (my call; the preview had a separate one,
  which would fight the page's `?season=`).
- Content as previewed: the champion banner (turf), then award cards (clay) with each winner's
  name, team and note, then "All champions & awards →". Hidden entirely when the league has no
  entries.
- The mobile league home is unaffected: `loadLeagueHome` already passes only the section ids the
  app knows (`HOME_SECTIONS`), so `awards` never reaches older or current apps.

### Awards page

`/l/[slug]/awards`, loaded by `getLeagueAwardsData` (`lib/league-home/awards-load.ts`, service role,
same league lookup and `resolveVisibility` gate as `/l/[slug]/history`). League Champions table
(seasons with a champion, newest first, with notes), then one table per award in order (seasons
with winners only). Linked from the section and from `LeagueFooter` when the league has any entry.

### Names and links

- Player names link to the league player page (`playerHref`), team names to the team page
  (`teamHref`) for app teams; historical teams show unlinked — as the leaders do.
- Names follow the team page's public rule (my call), via the same `publicDisplayName`: signed-out
  viewers see every player as "First L."; signed-in viewers see full names. A player who opted out
  (`league_players.public_opt_out` for this league) still shows as "First L." to signed-out viewers
  but with no link to their player page, as on the team page. A player with no `league_players` row
  (import-only) counts as not opted out. (Leaving opted-out winners off entirely, as the leaders do,
  would make an award card read as unawarded.)
- **PlayersMayBeMinors** gates player pages only; it doesn't change award names.

## Testing

- pgTAP (`supabase/tests/database`): champion row created for a new league and backfilled; can't be
  deleted, renamed or retyped but goes with its league; one champion per season; recipient/player
  shape; duplicate winners refused; recipient locked once winners exist; limit and ordering
  functions; deleting a team or player keeps the winner with its name copy; added seasons unique
  per league.
- Jest: zod schemas; services (authorization, refused teams/players/seasons, conflicts); the pure
  helpers (which season the section shows, missing-champion seasons, history grouping, opt-out
  masking); the section toggle round-trips through `mergeWithThemeDefaults`.
- Existing guards still pass: `no-raw-colors`, the `APP_PATH_PREFIXES` disk-walk test (`/league`
  already covers the new admin page; `/l/...` stays public).

## Left to the builder

File layout within the existing patterns, exact copy, the player search mechanics, pgTAP structure,
whether the champion upsert lives in a SQL function or the service, and the timestamp of the
migration.

## Decisions from review

- Admins can add earlier seasons with no data in InningLink (owner).
- Awards work on any plan (owner).
- A champion entry is never silently overwritten (insert, or update with `expectedUpdatedAt`).
- Team and player references are `on delete set null` with name copies.
- Team options include snapshot and existing-winner teams, so removed teams stay pickable.
- Public names follow the team page's "First L." rule for signed-out viewers.
- Setup is checked by the awards page and every write service.
- The section sits after the sponsors block.
