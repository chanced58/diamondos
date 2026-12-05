# League history from imported game scores — design

Date: 2026-12-05
Status: draft, awaiting approval

## Intent

A league that ran on Home Team Online has years of game results there. On the
public league page, a visitor should be able to **pick a past year and see each
team's record for that season and the season's games and scores**.

The scores come from Home Team Online's game-by-game scores export
(sample: `msbl_summer_2009_scores.csv`). Today the historical import refuses
that file, and even if it accepted it, nothing shows imported history anywhere.

### The file

```
game_id,date,time,location,round,team,opponent,home_away,result,runs,hits,errors
1,2009-08-12,19:00,Storey Park,Playoffs,Athletics,Isotopes,away,L,9,14,7
1,2009-08-12,19:00,Storey Park,Playoffs,Isotopes,Athletics,home,W,10,12,1
2,2009-08-13,19:00,Storey Park,Playoffs,Brewers,Pirates,away,W,16,,
2,2009-08-13,19:00,Storey Park,Playoffs,Pirates,Brewers,home,L,4,,
```

- Two rows per game, one from each team's side, sharing `game_id`.
- `runs`, `hits`, `errors` are that row's team's; hits and errors are often blank.
- `round` tells regular season from playoffs. A full season's file carries every
  game, regular season included (the sample happens to hold only the playoffs).
- `game_id` restarts at 1 in each file.

### Why it fails today

- `classifyFile` (`packages/shared/src/integrations/historical/home-team-adapter.ts`)
  finds a team column but no W/L or record column, so the file is skipped:
  "No batting, pitching, roster or standings columns were recognized."
- `historical_team_game_stats` is one row per team-game, unique on
  `(batch_id, external_game_id)`; the commit does `on conflict do nothing`, so
  the second side of every game would be silently dropped.
- Runs allowed live on the other row; there are no columns for time, location,
  round, home/away, hits or errors; the opponent is free text, not a team.
- Nothing reads the historical tables yet.

## Decisions (made with the user)

1. **Records are counted from the imported games**, not from a standings file.
2. **Playoffs are separate.** Standings show the regular-season record only;
   playoff games are listed in their own section, grouped by round.
3. **One row per game.** The import pairs a game's two rows into one game in a
   new table (approach A below).
4. **A History page** at `/l/[slug]/history`, linked from the league page, with
   a season picker (approach below).

## Goals

- Home Team Online scores files are recognized, mapped and imported through the
  existing import wizard, alongside or instead of player stat files.
- Each game is stored exactly once, with both teams resolved through the
  wizard's team map.
- A public History page shows, per imported season: regular-season standings,
  regular-season results, playoff results by round.

## Non-goals

- Mobile. The mobile league home gets no History link or screen in this change.
- Player stats on the History page (imported player lines stay unread).
- Showing records from imported standings files (`historical_team_game_stats`
  keeps importing them unchanged; nothing shows them).
- Divisions in historical standings (imports carry none): one table.
- Editing an imported game. Fixing data means undoing the import and
  re-importing.
- Other source platforms.

## Anti-goals (a failure even if it works)

- A game counted twice, or a game's two sides disagreeing on the page.
- Playoff games changing a team's standing.
- The History page showing anything for a league whose page the viewer may not
  see.
- Any change to how the league page shows current seasons.
- The second team's row of each game being dropped without a word, as today.

## Approaches considered

**Storage**

- **A. One row per game in a new table (chosen).** The pure import build pairs
  the two rows into a game; the commit writes one row. Each game exists once;
  disagreements between the two rows are caught and shown at import time;
  readers need no pairing. Costs a migration and a new commit step.
- B. Two rows per game in `historical_team_game_stats`, with the key widened to
  include the team and columns added. Less schema, but every reader re-pairs
  rows and nothing settles which side is right when they disagree.

**Where it shows**

- **History page (chosen):** `/l/[slug]/history?season=…`, linked from the
  league page. Shows only what imports carry.
- League page season switch: imported years join the existing season list. One
  place, but leaders, spotlights and stat sections would be empty for those
  years and the list would mix app seasons and imported ones.

## Design

### 1. Import: a new file category, `game_scores`

- Add `'game_scores'` to `HistoricalCategory` (`types.ts`) and to the
  `import_category` Postgres enum (its own migration: `alter type … add value`
  can't be used in the transaction that adds it).
- **Classification** (`classifyFile`): unchanged for player stat files (AB/PA,
  IP/ERA/WHIP/ER win first). Then: a file with a team column, an opponent
  column and a runs column, and **no** W/L or record column, is `game_scores`.
  A file with W/L or a record stays `team_stats` (so the app's own per-game team
  export, `toHomeTeamTeamStatsCsv`, keeps round-tripping as before).
- **Aliases** (`GAME_SCORE_ALIASES`, returned by `aliasesFor('game_scores')`,
  so the wizard's existing mapping step works on it):

  | Field | Aliases (normalized) |
  |---|---|
  | externalGameId | gameid, game, gameno, gamenumber |
  | gameDate | date, gamedate |
  | gameTime | time, gametime, starttime |
  | location | location, field, venue, park |
  | round | round, gametype, stage |
  | teamName | team, teamname |
  | opponentLabel | opponent, opp, vs |
  | homeAway | homeaway, ha, side |
  | result | result, wl, outcome |
  | runs | runs, r, score |
  | hits | hits, h |
  | errors | errors, e |

  Required to build games: teamName, opponentLabel, and runs or result.
- The skip message for unrecognized files adds "game scores" to its list.

### 2. Import: pairing rows into games (pure, in `@baseball/shared`)

A new module `integrations/historical/game-score-import.ts`, run inside
`buildHistoricalImport` for `game_scores` files, returning `gameLines` next to
`playerLines` and `teamLines`, with issues in the existing `issues` list.

- **Grouping.** Rows group by `(fileName, externalGameId)`. Without a game id
  column, by `(fileName, gameDate, gameTime, unordered {team, opponent})`.
- **A pair** is exactly two rows where each row's team is the other's opponent
  (compared with `sourceTeamKey`). Otherwise the game is left out with a warning
  naming the file, game id and line numbers: one row only ("the other team's
  row is missing"), more than two rows, or names that don't cross-match.
- **Home and away** from `homeAway` (`home`/`h` and `away`/`a`/`visitor`/`v`,
  case-insensitive). If both rows say the same thing, neither says, or the
  column isn't mapped: the second row of the pair is home, the first away, with
  a warning on the game ("home and away unclear"). *(My call: the sample lists
  away first.)*
- **Unplayed games are skipped quietly.** A pair where neither row has runs or
  a result, or where a result reads postponed/cancelled (`ppd`, `postponed`,
  `cancel…`, `rain…`, `susp…`, case-insensitive), is left out with no warning
  and counted as "not played" in the review, apart from games left out for a
  problem.
- **Forfeits** count as a win and a loss with no score (the user's rule, as for
  league-game forfeits). A row is a forfeit when its result contains "forfeit"
  or is `F`, `FW` or `FL` (case-insensitive). The winner comes from the W/L in
  the result (`FW`/`W (forfeit)` wins, `FL` loses; a bare `F`/`Forfeit` takes
  the other row's W/L); if the pair can't say who won, the game is left out with
  a warning. Runs are stored null even if the file has them, and the game is
  marked `is_forfeit`. *(The exact spelling in Home Team Online files is
  unknown; this parse is my call.)*
- **Outcome.** When both sides' runs are present, runs decide: more runs wins,
  equal is a tie. The `result` column is then only checked: a row whose result
  (first letter W/L/T, case-insensitive) disagrees with the runs gives a warning,
  and the runs win. When either side's runs are blank, the result column
  decides (the two rows must agree: W/L or T/T, else the game is left out with a
  warning); the game is stored with null runs. With no runs and no usable
  result, the game is left out with a warning.
- **Hits and errors** are kept per side when present, null when blank.
- **Round and playoffs.** The round text is stored as given (trimmed). A game is
  a playoff game unless its round is blank or contains "regular"
  (case-insensitive). A full season's file uses `Regular Season` and
  `Playoffs` (confirmed by the user). The review step shows the counts.
- **Date and time.** `gameDate` through the existing `normalizeDate`; time as
  `HH:MM` 24-hour (accept `7:00 PM` forms too), null when unparseable, stored as
  local wall-clock time with no zone. A game whose date isn't in the wizard's
  season year gets a note, and is still imported into that season.
- **Teams.** Both the team and the opponent of every row go into the source
  team list (`addSourceTeam`), so the existing Teams step maps every team that
  appears, including teams that only show up as opponents.
- **Game id across files.** The stored external id is
  `<fileName>#<game_id>` so two score files in one import can't collide.
- **Opponents are league teams.** The user confirmed a season's file holds only
  games between league teams, so every opponent maps to a league or historical
  team and every regular-season game counts. Team and opponent names are both
  cleaned with `cleanSourceTeam` and compared with `sourceTeamKey`.
- **Counts for review:** games built, of which regular season, playoffs and
  forfeits; games not played; games left out.

### 3. Storage: `historical_games`

New migration. One row per imported game.

| Column | Type | Notes |
|---|---|---|
| id | uuid pk | |
| batch_id | uuid not null → import_batches on delete cascade | |
| league_id | uuid not null → leagues on delete cascade | |
| season_year | smallint not null | from the wizard's season |
| season_label | text | from the wizard's season |
| external_game_id | text | `<file>#<game_id>` |
| game_date | date | |
| game_time | time | local wall clock, no zone |
| location | text | |
| round | text | as in the file |
| is_playoff | boolean not null | |
| home_team_id / home_opponent_team_id | uuid → teams / opponent_teams | exactly one set (check), as `chk_htgs_subject_team` |
| away_team_id / away_opponent_team_id | uuid → teams / opponent_teams | exactly one set (check) |
| home_source_label / away_source_label | text not null | names as in the file |
| home_runs, away_runs | smallint | null when the file had none |
| home_hits, away_hits, home_errors, away_errors | smallint | null when blank |
| outcome | text not null check in ('home','away','tie') | a forfeit is never a tie (check) |
| is_forfeit | boolean not null default false | runs null when true (check) |
| imported_at | timestamptz default now() | |

- Unique `(batch_id, external_game_id)` where not null; index
  `(league_id, season_year)`; index `(batch_id)`.
- RLS like the other historical tables (league members and staff read; writes
  only through the security-definer functions). The History page reads with the
  service role, as the league page does.
- **Commit:** a new `fn_commit_historical_games(p_batch_id, p_actor, p_rows)`
  modelled on `fn_commit_historical_team_stats` (same checks:
  `can_manage_league_import`, `historical_import_check_league_ready`,
  `historical_import_check_team` for each side; delete the batch's rows first).
  It does **not** use `on conflict do nothing`: a duplicate is a bug and should
  fail the commit. `fn_commit_historical_import` gains `p_game_rows jsonb
  default '[]'` and calls it in the same transaction; drop the old signature.
  `categories` includes `game_scores` when there are game rows.
- **Undo:** `fn_rollback_import_batch` also deletes the batch's
  `historical_games`.
- **Re-import warning:** the review step's existing already-imported check also
  counts the league's `historical_games` for the same season year, so
  importing the same season twice is warned about. Duplicates are not refused;
  undo fixes them.
- Migrations must be applied to production before the web code is merged (merge
  auto-deploys). Add a line to CLAUDE.md's Database section.

### 4. The wizard

Uses the existing steps; changes are small:

- Upload step: a scores file shows as "Game scores" with its own mapping.
- Mapping step: the `game_scores` fields above in the dropdown.
- Teams step: unchanged; it now also lists opponent-only teams.
- Players step: skipped when the import has no player stat files.
- Review step: the game counts (regular season, playoffs, left out) and the
  pairing warnings in the existing issues list.
- Import history: a completed batch shows its game count.

### 5. The History page

- Route: `apps/web/src/app/l/[slug]/history/page.tsx` (public, Light, like the
  rest of `/l/[slug]`; no `THEMED_PATH_PREFIXES` change).
- Loader: `getLeagueHistoryData(slug, isAuthed, seasonParam)` in
  `apps/web/src/lib/league-home/history-load.ts`, service-role client, same
  league lookup and `resolveVisibility` gate as `getLeagueHomeData` (blocked →
  same blocked view; unknown slug → 404).
- **Seasons** are the distinct `(season_year, season_label)` pairs of the
  league's `historical_games`, newest year first. The picker shows the label
  (e.g. "Summer 2009"), falling back to the year. `?season=` takes a key for one
  pair; missing or unknown → the newest. A league with no imported games: the
  page says there's no history yet.
- **Standings** (regular-season games only): Team, GP, W, L, T, PCT, GB, RF,
  RA, DIFF. PCT and GB follow the existing league standings rules
  (`apps/web/src/lib/services/league/league-standings.ts`). Order: PCT, then
  wins, then run differential, then name. A game with null runs (a forfeit, or a
  result-only game) counts for W/L/T but not RF/RA. Result rows show "Forfeit"
  in place of a score. If the season has no regular-season games: "No regular-season
  games were imported for this season."
- **Regular season results**, by date then time: date, time, away team, away
  runs, home team, home runs, location; R/H/E shown when hits or errors exist.
  Winner bold.
- **Playoffs**: one group per round, rounds ordered by their first game's date,
  games by date and time inside a round, same row layout.
- Team names: the mapped team's or opponent team's current name, falling back to
  the source label. No links to team pages (those show current seasons).
- **Link from the league page:** a "History" link on `/l/[slug]`, shown only
  when the league has at least one imported game. Placement is the builder's
  call within the existing header or season-switch area.

### 6. Tests

- Shared: classification (scores file → `game_scores`; per-game team export
  still `team_stats`), aliases, pairing (pair, missing side, three rows,
  names that don't cross, home/away unclear, runs vs result disagreement,
  result-only game, ties, blank hits/errors, round → playoff split, time
  parsing, two files with the same game ids). Use the sample file as a fixture
  in `__fixtures__/`.
- Database (pgTAP): commit writes one row per game and enforces the team
  checks; undo removes them; a non-admin is refused.
- Web: loader (season list, default season, visibility, standings math with
  ties and null runs, playoff grouping); page render; the league page link
  appears only with history.

### 7. Docs

- CLAUDE.md: extend **HistoricalImport** (game scores files, pairing,
  `historical_games`), add a **LeagueHistory** glossary entry for the page, and
  a Database-section line for the migrations.

## Left to the builder

- Exact layout and styling of the History page and the link's placement, within
  the existing league page components and theming rules.
- Module and component names beyond those named above.
- How the review step lays out the new counts.
