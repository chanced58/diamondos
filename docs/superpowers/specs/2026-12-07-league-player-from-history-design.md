# Add a league player from imported history — design

## Intent

On League Players (`/league/admin/players`), **+ Add Player** always creates a new
`players` row. A player who appears in the league's imported history (an
**HistoricalImport** "(new)" player: inactive, `team_id` null, no
`league_players` row) can't be picked, so a returning player gets a second record
and their imported seasons and live games split across two player pages until an
admin combines them (**LeaguePlayerCombine**). Picking the imported record instead
registers *that* record, so history and new games share one identity.

## Goals

- In the Add Player dialog, a league admin can switch to **From league history**,
  search the league's imported players by name, pick one, and register them in the
  league as a free agent or on a team.
- The picked record is reused: same `players.id`, so imported stats and future
  games line up on one player page with no combine.
- League Players shows the league's imported players as their own list, separate
  from the players active in the league now (added 2026-12-07 at review).

## Non-goals

- Mobile League admin's Add Player (the service is shared, so a route can follow).
- Suggesting an imported match while typing a new player's name (possible later).
- Changing imports, snapshots or the combine feature.

## Approaches

1. **History tab + search (picked).** A `New player | From league history` switch
   in the dialog; the history side searches imported players, each showing their
   last imported team and season; picking one fills the form.
2. Suggest while typing: one form, "use this imported player instead?" on a name
   match. Catches unnoticed duplicates but doesn't let the admin browse.
3. Both. More work; 2 can be added on top of 1 later.

## Design

**Who is offered.** Players with a non-null `player_id` on this league's
`historical_player_game_stats`, not guest-only, with no `league_players` row in
this league and no active `player_team_memberships` row on any team (those are
already someone's roster; they'd be assigned through Trade). Each carries name,
jersey (the player's, else the newest imported row's), and last team/season from
the newest imported row (`season_year`, then `game_date`): the team's or
historical team's current name, else `source_team_label`.

Each also carries the distinct imported season names it played
(`importedSeasonName`, newest first).

**Service** (`lib/services/league-admin/league-players.ts`):
- `listHistoricalLeaguePlayers(db, actor, { leagueId })` — league staff read
  (managers too, as with the active list); reads paged past the row cap; sorted by
  last, first name.
- `registerHistoricalLeaguePlayer(db, actor, input)` — league admins only; input
  `{ leagueId, playerId, jerseyNumber?, dateOfBirth?, primaryPosition?, teamId? }`
  (`registerHistoricalLeaguePlayerSchema` in `@baseball/shared`). Name is not
  editable here (it's the imported record's; Edit on the player page changes it).
  Calls the RPC below; same error mapping as create (jersey 23505 → conflict).

**Database** — migration `20261216000000_register_historical_league_player.sql`:
`fn_register_historical_league_player(p_league_id, p_player_id, p_date_of_birth,
p_jersey_number, p_primary_position, p_team_id, p_actor)`, security definer,
service role only (as `20261021045944` did for the others). Under a lock on the
player row it checks: actor is league admin (`FORBIDDEN`); player is in this
league's imported stats (`NOT_IN_LEAGUE_HISTORY`); not guest-only; not already
combined into another player for all seasons (`MERGED_INTO_PLAYER`, review fix; the
list leaves those out too); not registered (`ALREADY_IN_LEAGUE`); not registered in another league
(`REGISTERED_IN_OTHER_LEAGUE`, PR review fix in `20261216000001`: the `players` row is
shared, and the list leaves those out too); no active membership (`ALREADY_ON_TEAM`); team,
when given, is an active member (`TEAM_NOT_IN_LEAGUE`). It then sets
`is_active = true`, the given jersey (null = none: the form shows the record's, so
clearing it means no number — review fix), the given DOB/position (nulls keep the
record's)
and `team_id`, inserts `league_players`, and when a team is given the membership
and an `initial_assignment` **PlayerTransfer** — the same writes
`fn_create_league_player` makes.

**League Players tabs** (`LeaguePlayersTable.tsx`, data from `page.tsx`): two
tabs, **Active (N)** — today's table and filters, unchanged — and **League history
(M)**, the offered players above: Player, #, Last team, Seasons, and for league
admins an **Add** button that opens the dialog on the history side with that
player picked. The search box filters the history list by name or jersey; the
team, division and free-agent filters apply to Active only. Once added, a player
leaves the history list and appears under Active (the page refreshes). "Active"
means registered in the league, as the page lists today; it is not filtered by
season.

**UI** (`AddLeaguePlayerDialog.tsx`): a two-option switch at the top. "From league
history" takes the same list as a prop (loaded by the page) and shows a search box over it with
rows "First Last #J — Team, Season". Picking a row shows the chosen player (name
read-only, "Change" to pick again) and the jersey / DOB / position / team fields
prefilled where known; **Add Player** calls the register action. Empty list:
"No imported players are waiting to be added."

**Tests:** service tests for authorization, filtering (registered, guest-only,
on-a-roster excluded), last team/season, and RPC error mapping; schema tests;
a pgTAP test for the function's checks and writes.

## Left to the builder

Exact copy and list styling. Lists are filtered client-side (one league's
players).
