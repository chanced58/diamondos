# GameChanger game import — design

Date: 2026-12-19
Status: draft for review

## Intent

Some teams score games in GameChanger. A coach should be able to take the
export of one game scored there and fill that game in InningLink: the result
and every player's batting, pitching and fielding line. The imported game
should then count everywhere a game scored in InningLink counts: season and
career stats, roster and player pages, the league snapshot (standings,
leaders, league player pages), the box score, the phones, and pitch-count
rest rules and the bullpen planner.

This is a per-game import into a game already on the team's InningLink
schedule. It is not the league historical import (**HistoricalImport**),
which brings a league's past seasons in from Home Team Online, a different
vendor.

## Decided with the product owner

- **What it imports:** the game result and per-game box score lines, from
  GameChanger's team Stats page filtered to one game, then Export (a CSV).
- **Which games:** a team's own games and league games. The coach selects
  the game from their team's InningLink schedule as part of the import (the
  file names no date, opponent or game).
- **Pitch counts count:** an imported pitcher's pitch count feeds pitch-count
  rest rules and the bullpen planner.
- **Approach:** imported lines are stored as summary events in the game's
  event log (below), so every stat reader picks them up through the shared
  stat functions.
- **Unmatched players:** the coach matches each file row to a roster player
  or adds the player to the roster from the file's name and number.
- **Existing data:** importing again replaces the earlier import of that
  game. A game already scored in InningLink (plays recorded) is refused.
- **Platform:** web only. Phones show the imported results and stats
  through their normal sync but don't run the import.
- **League and paired games: own side only.** An imported book counts for
  the importing team's players and the score, never for the other team's
  players. The other team's players come from their own book, or have no
  lines. Score checks against the other team's book compare R/H/E totals
  only. An import is refused while the league game has a hand-entered
  result.
- **Plays that arrive after an import are refused and held.** The database
  refuses plays for an imported game; the phone keeps them, says why, and
  uploads them if the coach removes the import.
- **Former players are offered for matching.** Matching to one credits
  their record without putting them back on the roster.

## Goals

- One game's GameChanger export becomes that game's result and lines in a
  few clicks, with a review step that shows what will be saved.
- Imported games count in every stat InningLink shows, through the shared
  stat functions rather than per-page special cases (the few readers that
  find a player's games by event type learn the new types).
- Mistakes are recoverable: the coach can import again or remove the import.

## Non-goals

- Season-total imports, play-by-play imports, or a GameChanger API
  connection (GameChanger has no public API; this is a file upload).
- The opponent's players. The file has only this team's players; the
  opponent's side is only its score and hits (what this team's pitchers
  allowed).
- Runs by inning. The file has none; the line score shows R/H/E totals only.
- Pitch-level stats for imported games: spray charts, pitch type and
  location, QAB%, hard-hit%, the play feed, MaxPreps per-play export. These
  stay empty for an imported game.
- Importing on mobile (phones only hold plays refused by an import, below).
- Tournament games (see Constraints).

## Anti-goals (a failure even if it works)

- Imported lines mixed into a game that has real plays recorded, so its
  stats are counted twice or contradict each other.
- Invented plays: no pitch-by-pitch events are made up from totals.
- An imported game that shows a result on one page and nothing on another
  (the reason for the summary-event approach).
- A wrong pitcher getting the pitch count because a row was matched to the
  wrong player without the coach seeing it.

## What already exists

- **The file reader** (built, committed on
  `claude/gamechanger-data-import-reqs-a7299a`):
  `parseGameChangerGameExport` in
  `packages/shared/src/integrations/gamechanger/game-export.ts`. It reads
  the two header rows by section (Batting, Pitching and Fielding reuse
  names like H, R and SO), returns each player's jersey number, name and
  batting, pitching and fielding counts plus the team's side of the result
  (runs for and against, hits for and against, errors, defensive outs), and
  warnings. It refuses a multi-game export, a non-GameChanger file and a
  file missing a column the result comes from. Run on the sample file
  (Trash Pandas, Summer 2026) it reads 9 players, an 8–9 result and no
  warnings.
- **Stats come from replaying events.** `deriveBattingStats`,
  `derivePitchingStats`, `deriveFieldingStats` and `computeLineScore`
  (`@baseball/shared`) are called by about 13 readers: the team Stats page
  (`loadTeamSeasonStats`), roster and player pages, career stats, league
  stats, team comparison, the per-game box score (`load-game-stats.ts`),
  tournament stats, dual-scorekeeper reconciliation and the league snapshot
  builders. Event fetchers take every `EventType` value plus `game_reset`
  (`RELEVANT_EVENT_TYPES`, `SNAPSHOT_EVENT_TYPES`), so a new `EventType`
  reaches them without changing the fetchers.
- **Finishing a game** (`finalizeGame`, `lib/games/finalize.ts`): records
  `game_end`, sets the row `completed` with the score from
  `computeLineScore` (`result_source` cleared), then runs
  `refreshLeagueGame` for a league game or dual-scorekeeper reconciliation
  and the league snapshot otherwise.
- **Resetting a game** (`resetGame`, `lib/services/games/reset-game.ts`):
  appends a `game_reset` event (replays count only events after the last
  one) and puts the row back to `scheduled`.
- **Pitch counts** live in `pitch_counts` (one row per game and pitcher:
  `game_date`, `pitch_count`, `season_id` NOT NULL), written today by the
  `pitch-count-calculator` edge function from `pitch_thrown` events (its
  trigger is currently disabled). The Stats page rest status and the
  bullpen planner read it. Catcher workload lives in `catcher_innings`
  (same shape, `innings_caught`).
- **Roster adds** go through `addRosterPlayers` / `add_roster_players`
  (**RosterEntry**), which also registers new players in each active
  league.
- Team Admin → Integrations shows a "GameChanger — Available in a later
  release" card.

## Approaches considered

1. **Summary events (chosen).** Each imported line is an event in the
   game's own `game_events` log. The shared stat functions learn to count
   them, so every reader, the league snapshot and the phones get imported
   games with no per-page changes. Replace and remove reuse `game_reset`.
   Trade-off: the event log then holds summaries as well as plays, and the
   shared stat functions need careful changes and tests.
2. **Separate tables** (like the league's hand-entered results,
   **ManualResult**). Clean to replace or delete, but every one of the 13+
   readers and the phones must add the lines in, and any reader that's
   missed shows the game as empty. Rejected for that reason.
3. **Synthesizing plays from totals.** Rejected: the order of plays can't be
   known from a box score, and invented pitches would corrupt pitch counts
   and every play-level stat.

## Design

### Events

Two new `EventType` values (my call on names):

- `imported_game_summary` — one per import. Payload: `source: 'gamechanger'`,
  `importId` (uuid, shared by every event of the import), `fileName`,
  `ourSide: 'home' | 'away'` (from the game row when imported, so replays
  never need the row), our runs, hits and errors, the opponent's runs and
  hits (what our pitchers allowed), defensive outs, and the importing
  user's id.
- `imported_player_line` — one per player row. Payload: `importId`,
  `playerId` (the matched roster player), the file's jersey number and
  name as written, and the reader's batting, pitching and fielding lines
  (each optional, as the reader returns them).

An import writes, in order: `game_start` (payload marks it imported:
`{ imported: 'gamechanger', importId }`, no lineups, tracking off),
the summary, the player lines, then `game_end` with the final score.
Older app builds ignore event types they don't know.

### Stat functions (`@baseball/shared`)

- `deriveBattingStats` adds each `imported_player_line`'s batting counts
  to that player and counts one game appeared per game, as for live play.
  PA, AB, H, 2B, 3B, HR, R, RBI, BB, SO, HBP, SF, SAC (sacrifice hits), SB
  map to existing fields; other counts (CS, LOB, GIDP, ROE…) are kept on
  the event and surface only where a stat already exists for them.
- `derivePitchingStats` adds outs, H, R, ER, BB, SO, HBP, HR, WP, BK,
  batters faced and pitches, and the decision (W, L, SV) where the stats
  type carries decisions.
- `deriveFieldingStats` adds PO, A, E, DP, TP, PB and the outs played at
  each position.
- `computeLineScore` reads `imported_game_summary`: runs, hits and errors
  per side from the summary, and no per-inning runs. The box score shows
  R/H/E only for an imported game.
- Readers that find a player's games by event type also learn
  `imported_player_line`: career stats (`getCareerEventsForUser`,
  `packages/database/src/queries/player-profiles.ts`, which today looks at
  `game_lineups` and game-start, substitution and pitching-change events)
  and any other the builder finds by searching for those event lists.
- Every change is covered by tests, including a game whose log has a
  `game_reset` followed by a new import (only the last counts).
- Pitch-level readers (spray chart, pitch type and location, QAB%,
  hard-hit%, play feed, MaxPreps export) ignore the new types.

### Which games can be imported

The game's team row (`games.team_id` = the coach's team), not a tournament
game, and either:

- `scheduled`, with no effective events; or
- `completed` from an earlier import (its effective events are an import);
  importing again replaces it.

Refused with a clear message: a game in progress, a game with plays
recorded in InningLink, a tournament game, and a league game with a
hand-entered result (**ManualResult**; "Remove the hand-entered result
first"), since a scorebook would otherwise silently replace it. A league
game whose row shows a result written from the other team's book
(`result_source = 'paired'`) can be imported; see the next section.

### League games and paired games: own side only

Today the home team's book is canonical for both teams' player lines
(`selectResultSource`, `@baseball/shared` `league-game-result.ts`), and a
team with no book reads the other team's book translated for its side
(`paired-book.ts`). An imported book holds only the importing team's
players, so it must speak only for that side:

- **Score:** an imported book gives the game's score like any book. When
  both teams have books, the score check (`reconcileScoreLogs`) compares
  R/H/E totals only (the import has no innings) and never lists the
  opponent's players as differences. Settling a score difference works as
  today.
- **Player lines:** each team's players are credited from that team's own
  book when it is an import, never from an import by the other team. So:
  the importing team's players always come from its import; the other
  team's players come from the other team's own book when it has one
  (live or imported), whichever side is home; with no book of its own, the
  other team's players have no lines (its row still shows the result).
- This changes `selectResultSource` (a per-side source when a book is an
  import), the scheduled snapshot's side stats
  (`league-snapshot/scheduled/side-stats.ts`), `refreshLeagueGame` and
  `reconcileScoreLogs`, and the dual-scorekeeper reconciliation for paired
  games outside **SchedulesGames** leagues. Two live books keep today's
  home-canonical rule unchanged.

### Writing an import

One service-role SQL function (my call; name e.g. `import_game_box_score`)
does the write in one transaction, under a lock on the `games` row:

1. Recheck eligibility (status and effective events) under the lock, so a
   scorer starting the game at the same moment can't be mixed in.
2. If the game holds an earlier import, append `game_reset` first.
3. Append the import's events with the next sequence numbers.
4. Set the row `completed`, `completed_at`, `home_score` / `away_score` from
   the summary by `ourSide`, `result_source` null.
5. Replace this game's `pitch_counts` rows: one per pitcher with pitches,
   `game_date` = the game's local date in its zone (`gameLocalDate` rule),
   `season_id` from the game.
6. Replace this game's `catcher_innings` rows from the outs played at C.

After the transaction the web service runs the same follow-up as
`finalizeGame`: `refreshLeagueGame` for a league game, otherwise
dual-scorekeeper reconciliation and the league snapshot rebuild
(best-effort, reported to the ErrorLog, never failing the import).

A game with no season (`season_id` null) still imports, but no pitch count
or catcher innings can be saved (`season_id` is NOT NULL); the review step
says so before the coach confirms.
(Superseded by `20261231120000`: both are saved with `season_id` null, and the
review step no longer says so.)

### Plays that arrive after an import

A phone can score a game offline and upload later, numbering its events
itself. So the database guards the log, not just the import:

- A guard trigger on `game_events` refuses inserting any event other than
  `game_reset` into a game whose effective log (after its last
  `game_reset`) is an import (P0001 HINT `game_imported`). It runs before
  the unique `(game_id, sequence_number)` check, so a colliding sequence
  number is answered with the same refusal, not a failed upload.
- The mobile push treats the refusal like the existing held events
  (**ClockHeldEvent (mobile)**): the refused game's events stay unsynced and
  are retried every cycle, every other game uploads, and the scorer and the
  game screen show "N plays waiting · this game was imported from
  GameChanger". Once the coach removes the import (a `game_reset`), the held
  plays upload on the next cycle. The builder checks the phone's sequence
  numbering after a reset so they don't collide with the reset's number.
- The phone never opens the scorer for a completed imported game.

This is the one mobile change in v1.

### Removing an import

"Remove import" on the game page appends `game_reset`, puts the row back to
`scheduled` with scores cleared, deletes the game's `pitch_counts` and
`catcher_innings` rows, and runs the same follow-up. Same rights as
importing.

### Who may import

Head coaches, assistant coaches and athletic directors of the game's team
(the rule `resetGame` uses, `authorizeGameCoach`). My call: scorekeepers
are left out, since an import replaces and removes results. League staff
and platform admins use the existing hand-entered result for league games.
On every plan (my call: it is data entry, like scoring).

### Player matching

Each file row must end matched to a player of the team, or added to the
roster. The players offered are the active roster plus former players
(records with an ended membership on this team or `team_id` on it but
inactive), marked "no longer on the team"; matching to a former player
credits their record and does not reactivate them or change the roster. Suggestions, in order: the same jersey number and
last name; the same first and last name; else the best name match from the
existing matcher (`player-matching.ts`), shown as a suggestion, never
applied without the coach seeing it. The coach can change any match, pick
any roster player, or choose "Add to roster" (first name, last name and
jersey number from the file, editable). Two rows can't be matched to the
same player. Added players are created at import time through the
existing roster add (`addRosterPlayers`), so they join the team's league
player lists the usual way. Guest players are not offered (my call for
v1).

### Screens (web)

Entry points:

- **Team Admin → Integrations:** the GameChanger card becomes live:
  "Import a game from GameChanger" opens the import, starting with the game
  picker.
- **A game's page:** "Import from GameChanger" for coaches on an eligible
  game opens the import with that game chosen.

Steps on one page (`/teams/[teamId]/import/gamechanger`, game preselected
with `?gameId=`):

```
1  Game      Pick from your schedule: date · opponent · status
             (eligible games first, newest first; ineligible ones greyed
             with the reason)
2  File      Upload the CSV. How to export: Stats page → pick the game →
             Export.
3  Review    Trash Pandas 8, Bulldogs 9 · Loss (you were away)   [example]
             Hits 14–16 · Errors 3 · No runs by inning in this file
             Warnings from the file, if any
             Players: file row → roster player [change] / Add to roster
             Pitch counts that will count toward rest rules
             (or: "This game has no season, so pitch counts can't be saved")
4  Import    Saves, then opens the game page
```

The file is parsed on the server on upload and again on import (no file
is stored; at most 1 MB). The review shows the opponent's name from the
game, and which side we were from the game's location.

After import the game page shows "Imported from GameChanger on <date> by
<name>" with **Import again** and **Remove import**.

### Services and errors

A service in `apps/web/src/lib/services/games/` (`previewGameChangerImport`,
`commitGameChangerImport`, `removeGameImport`) with the usual
`(db, actorUserId, input) → ServiceResult` shape and zod input in
`packages/shared/src/validation/`, behind server actions. Commit sends the
file text, the game id, and the match decisions; it re-parses and refuses
(`conflict`) if the game changed since the preview (its `updated_at`).
Failures report to the ErrorLog as area `games.import`. No `/api/m/v1`
route in v1.

### Mobile

No new screens. Phones sync the import's events and the completed row like
any game, and the shared stat functions count them. Plays refused because a
game was imported are held as described above. Builds from before this change ignore the new
event types, so their own replays of an imported game show no lines; the
score comes from the games row.

### Docs

Add a **GameChangerImport** entry to the CLAUDE.md glossary, fix the
comments that call Home Team Online "GameChanger" (migration
`20260601000001_historical_import_core.sql`, `home-team-export.ts`), and
add the migration note to the Database section.

## Constraints

- `game_events` is append-only: replace and remove go through `game_reset`,
  never UPDATE or DELETE.
- Production is the only Supabase environment; the migration is applied
  before merging the web code (merging to main deploys).
- Tournament games are left out of v1: their lineups freeze at the start
  and their event triggers check lineup state, which an import has none of.
- Light theme stays unchanged; the new page uses the themed classes.

## Left to the builder

- Exact payload field names and the zod schemas.
- How `computeLineScore` and the reconciliation (`reconcileScoreLogs`) treat
  a book with no per-inning runs: compare totals only, never flag missing
  innings as differences.
- Whether the stats types already carry pitcher decisions, CS and the other
  extra counts, and wiring them where they exist.
- The SQL function's name and signature, and its pgTAP tests.
- Copy for refusals and warnings, following the existing tone.

## Open question to confirm with a real file

In a game with two pitchers, does GameChanger's Totals row count pitching
games as 1 or 2? The reader accepts either; a two-pitcher export would
confirm it.
