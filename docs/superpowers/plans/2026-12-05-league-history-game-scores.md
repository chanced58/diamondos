# League History from Imported Game Scores Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Import Home Team Online game-by-game scores files as one row per game, and show a past season's standings, results and playoffs on a public History page.

**Architecture:** A new `game_scores` import category: the pure shared build pairs a game's two rows into one `ImportedGame`; the commit writes them to a new `historical_games` table inside the existing one-transaction import commit. A public `/l/[slug]/history` page reads that table with the service role (league visibility rules apply) and computes standings from regular-season games with a pure helper.

**Tech Stack:** TypeScript, `@baseball/shared` (pure import code, jest), Supabase Postgres migrations + pgTAP, Next.js 14 App Router (server components), jest + React Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-05-league-history-game-scores-design.md` — read it first; this plan does not repeat its rules.

## Global Constraints

- Never edit `game_events`; nothing here touches it.
- Migrations: `20261210000000_import_category_game_scores.sql` (enum value only, its own file) and `20261210000001_historical_games.sql`. They must be applied to production **before** the web code merges (merge auto-deploys). Ask the user prod vs dev before applying (memory: confirm DB target).
- Hand-edit `packages/database/src/types/supabase.ts` for the new table, enum value and function signature (no local Docker).
- `/l/[slug]/*` is a public route: always Light, no `THEMED_PATH_PREFIXES` change; follow the classes the existing `/l/[slug]/_components` use.
- Commit messages: Conventional Commits, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `fn_commit_historical_import` keeps working for callers that don't send game rows (new param defaults to `'[]'`), so the migration can land before the web deploy.
- The sample `msbl_summer_2009_scores.csv` sits untracked at the repo root; copy its contents into a fixture and never commit the root file.

## Review Focus

1. **Team names that differ only in case, spacing or an asterisk** between the team and opponent columns ("Isotopes " / "isotopes*") must still pair. → Task 2 test `pairs rows whose names differ only in case, spaces or an asterisk`.
2. **Two source teams put on the same destination team**, and a game whose home and away land on the same team (a mapping mistake): the commit refuses that game's import with a message naming the teams; two source names on one team in *different* games merge into one standings row. → Task 4 test `refuses a game whose two teams were put on the same team`; Task 6 test `merges two source names mapped to one team`.
3. **Importing the same season twice** warns in review (counts `historical_games` too). → Task 4 test `counts earlier imported games as already imported`.
4. **Games with no date or no time** sort after dated/timed games, not first. → Task 6 test `sorts games without a date or time last`.
5. **A season with only playoff games** (the sample file) shows the empty-standings message and the playoffs, not an empty page. → Task 6 test `returns no standings rows for a playoffs-only season`, Task 7 test `shows the no-regular-season message`.

---

### Task 1: `game_scores` category, classification, aliases, row normalizer

**Files:**
- Modify: `packages/shared/src/integrations/historical/types.ts`
- Modify: `packages/shared/src/integrations/historical/home-team-adapter.ts` (`classifyFile` ~246, `aliasesFor`/`fieldOptions` ~295, skip message ~321)
- Modify: `packages/shared/src/validation/historical-import.ts:15`
- Create: `packages/shared/src/integrations/historical/__fixtures__/game-scores.ts` (export `MSBL_2009_PLAYOFF_SCORES_CSV`, the sample file's 15 lines verbatim)
- Test: `packages/shared/src/integrations/historical/__tests__/home-team-adapter.test.ts`

**Interfaces:**
- Produces:
  - `HistoricalCategory = 'rosters' | 'player_stats' | 'team_stats' | 'game_scores'`; `HISTORICAL_CATEGORIES` and `historicalCategorySchema` include it.
  - ```ts
    export interface NormalizedGameScoreRow {
      externalGameId: string | null;
      teamName: string;        // cleanSourceTeam(...).team
      opponentName: string;    // cleanSourceTeam(...).team
      gameDate: string | null; // normalizeDate
      gameTime: string | null; // 'HH:MM' 24h
      location: string | null;
      round: string | null;    // trimmed, '' → null
      homeAway: 'home' | 'away' | null;
      result: string | null;   // trimmed raw text, '' → null
      runs: number | null;
      hits: number | null;
      errors: number | null;
    }
    ```
  - `HistoricalImportAdapter.normalizeGameScore(row: Record<string,string>, mapping: ColumnMapping): NormalizedGameScoreRow | null` (null when team or opponent is blank).
  - `export function parseGameTime(value: string | undefined): string | null` in `home-team-adapter.ts`.

- [ ] **Step 1: Write the failing tests** in `home-team-adapter.test.ts`:
  - `classifies a game scores file as game_scores` — `detectAndParse([{ name: 'msbl_summer_2009_scores.csv', bytes: MSBL_2009_PLAYOFF_SCORES_CSV }])` → `files[0].category === 'game_scores'`, `statKind === null`, 14 rows.
  - `keeps the per-game team export as team_stats` — `toHomeTeamTeamStatsCsv(...)` output still classifies `team_stats`.
  - `proposes the game score mapping` — `autoDetectMapping(columns, homeTeamAdapter.aliasesFor('game_scores', null))` maps `game_id→externalGameId, date→gameDate, time→gameTime, location→location, round→round, team→teamName, opponent→opponentLabel, home_away→homeAway, result→result, runs→runs, hits→hits, errors→errors`.
  - `normalizes a game score row` — first sample row → `{ externalGameId: '1', teamName: 'Athletics', opponentName: 'Isotopes', gameDate: '2009-08-12', gameTime: '19:00', location: 'Storey Park', round: 'Playoffs', homeAway: 'away', result: 'L', runs: 9, hits: 14, errors: 7 }`; a row with blank hits/errors gives `hits: null, errors: null`.
  - `reads home and away spellings` — `H`, `home`, `Home` → `'home'`; `A`, `away`, `V`, `visitor` → `'away'`; `x` → `null`.
  - `parses game times` — `'19:00'→'19:00'`, `'7:00 PM'→'19:00'`, `'7:05pm'→'19:05'`, `'12:00 AM'→'00:00'`, `'noon'→null`, `''→null`.
  - `names game scores in the skip message` — an unrecognized file's reason contains `game scores`.

- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- home-team-adapter` → the new tests FAIL.

- [ ] **Step 3: Implement.**
  - `GAME_SCORE_ALIASES` exactly as the spec's alias table; `aliasesFor('game_scores')` returns it, `fieldOptions('game_scores')` its keys. Note the alias table maps the opponent column to `opponentLabel` (the wizard's existing label), and `normalizeGameScore` reads it into `opponentName`.
  - `classifyFile`: after the player-stats branch, `if (hasTeam && hasOpponent && hasRuns && !hasRecord) → game_scores`, where `hasOpponent` = any opponent alias header, `hasRuns` = `runs`/`r`/`score` or `result`. Keep `team_stats` for team + record.
  - Skip reason becomes `'No batting, pitching, roster, standings or game scores columns were recognized.'`

- [ ] **Step 4: Run** the same command → PASS; also `pnpm --filter @baseball/shared type-check`.

- [ ] **Step 5: Commit** `feat(import): recognize Home Team Online game scores files`.

---

### Task 2: Pair rows into games and add them to the import build

**Files:**
- Create: `packages/shared/src/integrations/historical/game-score-import.ts`
- Modify: `packages/shared/src/integrations/historical/player-stat-import.ts` (`SourceTeamSummary`, `addSourceTeam`, `HistoricalImportBuild`, `buildHistoricalImport` file loop, `buildHistoricalImport`'s "no rows" callers untouched)
- Modify: `packages/shared/src/integrations/historical/index.ts` (export the new module)
- Test: `packages/shared/src/integrations/historical/__tests__/game-score-import.test.ts`, `.../player-stat-import.test.ts`

**Interfaces:**
- Consumes: `NormalizedGameScoreRow`, `normalizeGameScore` (Task 1); `ImportIssue`, `sourceTeamKey`, `ParsedImportFile`, `HistoricalSeasonContext`.
- Produces:
  ```ts
  export interface ImportedGameSide {
    sourceTeam: string; sourceTeamKey: string;
    runs: number | null; hits: number | null; errors: number | null;
  }
  export interface ImportedGame {
    externalGameId: string;           // `${fileName}#${game_id}`, or `${fileName}#${date}|${time}|${keyA}|${keyB}` (keys sorted) without a game id column
    seasonYear: number; seasonLabel: string | null;
    gameDate: string | null; gameTime: string | null;
    location: string | null; round: string | null;
    isPlayoff: boolean; isForfeit: boolean;
    outcome: 'home' | 'away' | 'tie';
    home: ImportedGameSide; away: ImportedGameSide;
    sourceFile: string;
  }
  export interface GameCounts { regularSeason: number; playoffs: number; forfeits: number; notPlayed: number; leftOut: number; }
  export function isPlayoffRound(round: string | null): boolean;
  export function buildGameScores(
    file: ParsedImportFile,
    rows: (NormalizedGameScoreRow | null)[],   // parallel to file.rows
    season: HistoricalSeasonContext,
  ): { games: ImportedGame[]; counts: GameCounts; issues: ImportIssue[] };
  ```
  - `SourceTeamSummary` gains `games: number`.
  - `HistoricalImportBuild` gains `gameLines: ImportedGame[]` and `gameCounts: GameCounts` (all zero with no scores files).

- [ ] **Step 1: Write the failing tests** in `game-score-import.test.ts` (build rows with `homeTeamAdapter.normalizeGameScore` over parsed CSV text, like the other tests):
  - `pairs the sample file into seven playoff games` — fixture → 7 games; game `msbl_summer_2009_scores.csv#1`: home Isotopes 10/12/1, away Athletics 9/14/7, `outcome 'home'`, `isPlayoff true`, `round 'Playoffs'`, `gameTime '19:00'`; game #2 has null hits/errors; counts `{ regularSeason: 0, playoffs: 7, forfeits: 0, notPlayed: 0, leftOut: 0 }`.
  - `treats Regular Season and blank rounds as regular season` — `isPlayoffRound('Regular Season') === false`, `isPlayoffRound(null) === false`, `isPlayoffRound('regular') === false`, `isPlayoffRound('Playoffs') === true`, `isPlayoffRound('Championship') === true`.
  - `pairs rows whose names differ only in case, spaces or an asterisk` — `Isotopes ` vs opponent `isotopes*` pair.
  - `leaves out a game whose other row is missing` — 1 row → 0 games, `leftOut 1`, one `warning` mentioning the game id and "missing".
  - `leaves out a game with three rows` and `leaves out rows whose names don't cross-match` — warnings, `leftOut`.
  - `takes the second row as home when home and away are unclear` — both `home` → second row home, one warning containing `home and away unclear`.
  - `decides by runs and warns when the result disagrees` — runs 5–3 with results `L`/`W` reversed → outcome by runs, one warning.
  - `records a tie on equal runs` — 4–4 → `'tie'`.
  - `uses the result when runs are blank` — no runs, `W`/`L` → outcome from result, runs null; `W`/`W` → left out with warning.
  - `counts a forfeit as a win and loss with no score` — `FW`/`FL` with runs 7–0 → `isForfeit true`, runs null on both sides, winner by FW; `Forfeit`/`L` → the Forfeit row wins (takes the other row's W/L inverse); `F`/`F` → left out with warning; counts `forfeits` increments.
  - `skips unplayed games quietly` — both rows no runs and no result → no game, `notPlayed 1`, no issue; `PPD`, `Postponed`, `Cancelled`, `Rainout`, `Suspended` → same.
  - `keeps game ids from two files apart` — two files each with game_id 1 → two games, distinct `externalGameId`.
  - `pairs by date, time and teams without a game id column`.
  - `notes a game outside the season year` — 2010 date in a 2009 season → `note`, game still built.
  In `player-stat-import.test.ts`:
  - `adds game scores to the build and lists opponent-only teams` — a scores file where team X appears only in the opponent column → `build.sourceTeams` includes X with `games` ≥ 1; `build.gameLines.length` and `build.gameCounts` match.

- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- game-score-import player-stat-import` → FAIL.

- [ ] **Step 3: Implement** `buildGameScores` per the spec's "pairing rows into games" section (grouping, pair test with `sourceTeamKey`, home/away, unplayed, forfeits, outcome, hits/errors, round, date note). Result reading, case-insensitive on the trimmed text:
  ```
  contains 'forfeit' or matches /^f[wl]?$/  → forfeit (FW/'W…forfeit' win, FL/'L…forfeit' loss, else unknown side)
  /^(ppd|postponed|cancel|rain|susp)/       → not played
  first letter W / L / T                    → win / loss / tie
  otherwise                                 → unknown
  ```
  Issues use `playerName: null`, `line` = the row's spreadsheet line (`file.lines[i]`), severity `warning` for left-out/disagreements/unclear home, `note` for the date outside the season. In `buildHistoricalImport`, for `file.category === 'game_scores'`: normalize rows, call `buildGameScores`, append games/issues, sum counts, and `addSourceTeam(teams, side.sourceTeam, false).games += 1` for both sides of every built game.

- [ ] **Step 4: Run** the tests → PASS; `pnpm --filter @baseball/shared type-check`.

- [ ] **Step 5: Commit** `feat(import): pair game score rows into games`.

---

### Task 3: Database — enum value, `historical_games`, commit and undo

**Files:**
- Create: `supabase/migrations/20261210000000_import_category_game_scores.sql` (`alter type public.import_category add value if not exists 'game_scores';` only)
- Create: `supabase/migrations/20261210000001_historical_games.sql`
- Create: `supabase/tests/database/historical-games.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (new table Row/Insert/Update, enum at ~6338 and ~6629, `fn_commit_historical_import` Args gains optional `p_game_rows`, new `fn_commit_historical_games`)
- Modify: `CLAUDE.md` (Database section: one bullet for these two migrations, "apply before deploying the web code that sends game rows")

**Interfaces:**
- Produces (SQL):
  - Table `public.historical_games` with the spec's columns, plus checks: exactly one of `home_team_id`/`home_opponent_team_id`, same for away; `outcome in ('home','away','tie')`; `not (is_forfeit and outcome = 'tie')`; `not is_forfeit or (home_runs is null and away_runs is null)`; home and away destinations differ (`coalesce(home_team_id, home_opponent_team_id) <> coalesce(away_team_id, away_opponent_team_id)`). Unique `(batch_id, external_game_id)` where not null; indexes `(league_id, season_year)`, `(batch_id)`. RLS enabled with a select policy shaped like `htgs_select` (`20260601000002_historical_stats_tables.sql`); no write policy (unlike `htgs_admin_write`): writes go only through the functions.
  - `fn_commit_historical_games(p_batch_id uuid, p_actor uuid, p_rows jsonb) returns jsonb` → `{"inserted": n}`; security definer; same guards as `fn_commit_historical_team_stats` (batch exists, `can_manage_league_import`, `historical_import_check_league_ready`, `historical_import_check_team` per side), deletes the batch's games first, plain `insert` (no `on conflict`). Reads row keys: `externalGameId, seasonYear, seasonLabel, gameDate, gameTime, location, round, isPlayoff, isForfeit, outcome, homeTeamId, homeOpponentTeamId, homeSourceLabel, homeRuns, homeHits, homeErrors, awayTeamId, awayOpponentTeamId, awaySourceLabel, awayRuns, awayHits, awayErrors`. Grant execute to `service_role` only, as the other commit functions.
  - `drop function public.fn_commit_historical_import(uuid, uuid, jsonb, jsonb, jsonb);` then recreate it from `20261208000001` with `p_game_rows jsonb default '[]'::jsonb` as the **last** parameter: calls `fn_commit_historical_games` when non-empty, else deletes the batch's games; adds `'games', v_games->'inserted'` to `counts` and `'games'` to the returned object. Re-grant as before.
  - `fn_rollback_import_batch` recreated with `delete from public.historical_games where batch_id = p_batch_id;`.

- [ ] **Step 1: Write the failing pgTAP test** `historical-games.test.sql` (setup pattern from `historical-import-portal.test.sql`, own UUID prefix `e1…`): a set-up league with an admin, two league teams, one historical opponent team, a previewed batch. Tests:
  - `commit writes one row per game` — `fn_commit_historical_import(batch, admin, '[]', '[]', '{"categories":["game_scores"]}', '[<2 games>]')` → 2 rows, batch `completed`, `counts->>'games' = '2'`, `confirmed_categories` contains `game_scores`.
  - `a game against the same team on both sides is refused` (`throws_ok`, 23514).
  - `a forfeit with runs is refused` (23514).
  - `a duplicate game id fails the whole commit` (`throws_ok` 23505; no rows, batch not completed).
  - `a team outside the league is refused` (from `historical_import_check_team`).
  - `a league manager may not commit` (42501).
  - `undo removes the games` — `fn_rollback_import_batch` → 0 rows, status `rolled_back`.
  - `the old five-argument call still works` — commit without `p_game_rows` succeeds.
- [ ] **Step 2: Write the two migrations.**
- [ ] **Step 3: Run** the database tests the way CI does (`.github/workflows/ci.yml` `database` job). Without local Docker, push the branch and read the CI `database` job; Expected: all pass.
- [ ] **Step 4: Update `supabase.ts` and CLAUDE.md**; run `pnpm type-check` → PASS.
- [ ] **Step 5: Commit** `feat(db): historical_games table and game score commit`.

---

### Task 4: Import service — preview counts, commit game rows

**Files:**
- Modify: `apps/web/src/lib/services/historical-import/historical-import.ts` (`PreviewResult` ~103, `CommitResult` ~115, analyze `fieldOptions` ~910, `previewHistoricalImport` ~940-976, `commitHistoricalImport` ~1151-1290)
- Test: `apps/web/src/lib/services/historical-import/__tests__/historical-import.test.ts`

**Interfaces:**
- Consumes: `build.gameLines`, `build.gameCounts` (Task 2); SQL `p_game_rows` keys (Task 3).
- Produces: `PreviewResult.gameCounts: GameCounts`; `CommitResult.games: number`; analyze `fieldOptions.game_scores`.

- [ ] **Step 1: Write the failing tests** (follow the file's existing mock-db style):
  - `returns game counts in the preview`.
  - `counts earlier imported games as already imported` — `historical_games` rows for the same league, year and label in another batch add to `alreadyImportedLines`.
  - `sends one game row per game with both teams resolved` — the `fn_commit_historical_import` rpc receives `p_game_rows` with `homeTeamId`/`homeOpponentTeamId` from the team map and the source labels; `categories` includes `game_scores`; result `games` from the rpc's `games`.
  - `commits a scores-only import` — no player or team lines but games → not refused as "no rows".
  - `refuses a game whose two teams were put on the same team` — `invalid` with message `'<Away> and <Home> were put on the same team. Choose different teams for them.'`, no rpc call.
- [ ] **Step 2: Run** `pnpm --filter web test -- historical-import.test` → FAIL.
- [ ] **Step 3: Implement.** `countEarlier` accepts `'historical_games'` too (same filters). Game rows map `teamFor(game.home.sourceTeamKey)` to `homeTeamId`/`homeOpponentTeamId` (and away), labels from `side.sourceTeam`. "No rows" check includes `build.gameLines.length`. `CommitResult.games = written.games ?? 0`.
- [ ] **Step 4: Run** → PASS; `pnpm type-check`.
- [ ] **Step 5: Commit** `feat(import): preview and commit imported games`.

---

### Task 5: Wizard — game scores files, counts, skip Players when there are none

**Files:**
- Modify: `apps/web/src/app/(app)/league/admin/import/ImportWizardClient.tsx` (`FIELD_LABELS` ~79, `fileKindLabel` ~156, `loadPlayers` ~343, review `Back` ~590, Teams summary ~1056, review facts ~1281, done ~1432, history table ~1488)
- Test: `apps/web/src/app/(app)/league/admin/import/__tests__/ImportWizardClient.test.tsx`

**Interfaces:**
- Consumes: `PreviewResult.gameCounts`, `SourceTeamPreview.games`, `CommitResult.games`, `ImportBatchSummary.counts.games`.

- [ ] **Step 1: Write the failing tests:**
  - `labels a scores file Game scores` in the columns step.
  - `goes from Teams straight to Review when the import has no players` — preview with `totals.players === 0`: clicking Next on Teams shows Review and `previewImportPlayersAction` is not called; Back on Review returns to Teams.
  - `shows game counts in review` — facts `Games` = `"45 (38 regular season, 7 playoffs)"`, plus `Not played` and `Left out` facts when non-zero, and `Forfeits` when non-zero.
  - `shows a source team's games on the Teams step` — "`3 games`".
  - `reports imported games when done` — "`7 games imported`".
- [ ] **Step 2: Run** `pnpm --filter web test -- ImportWizardClient` → FAIL.
- [ ] **Step 3: Implement.** Labels: `gameTime: 'Time'`, `location: 'Location'`, `round: 'Round'`, `homeAway: 'Home/away'`, `result: 'Result'`, `runs: 'Runs'`, `hits: 'Hits'`, `errors: 'Errors'` (`opponentLabel`, `gameDate`, `externalGameId`, `teamName` already labeled — check and reuse). History table gets a `Games` column from `counts.games`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(import): game scores in the import wizard`.

---

### Task 6: History data — pure standings and loader

**Files:**
- Create: `apps/web/src/lib/league-home/history.ts` (pure)
- Create: `apps/web/src/lib/league-home/history-load.ts` (`server-only`, service role)
- Modify: `apps/web/src/lib/league-home/load.ts` (`LeagueHomeData` gains `hasHistory: boolean`, from a `head: true` count of the league's `historical_games`)
- Test: `apps/web/src/lib/league-home/__tests__/history.test.ts`, `.../load.test.ts` (only if a helper there changes)

**Interfaces:**
- Produces (`history.ts`):
  ```ts
  export interface HistorySide { key: string; name: string; runs: number | null; hits: number | null; errors: number | null; }
  export interface HistoryGame {
    id: string; gameDate: string | null; gameTime: string | null; location: string | null;
    round: string | null; isPlayoff: boolean; isForfeit: boolean; outcome: 'home' | 'away' | 'tie';
    home: HistorySide; away: HistorySide;
  }
  export interface HistoryStandingRow {
    key: string; name: string; gamesPlayed: number; wins: number; losses: number; ties: number;
    pct: number; gamesBack: number | null; rf: number; ra: number; diff: number;
  }
  export interface HistorySeason { key: string; year: number; label: string; }
  export function historySeasons(rows: { season_year: number; season_label: string | null }[]): HistorySeason[];
  export function pickHistorySeason(seasons: HistorySeason[], param?: string): HistorySeason | null;
  export function sortGames(games: HistoryGame[]): HistoryGame[];
  export function buildHistoryStandings(games: HistoryGame[]): HistoryStandingRow[];
  export function groupPlayoffRounds(games: HistoryGame[]): { round: string; games: HistoryGame[] }[];
  ```
  - Season key: `label ? `${year}-${label}` : String(year)`; display label: `label ?? String(year)`; newest year first, then label.
  - `pct = wins / (wins + losses + ties)` (0 with no games), as `buildStandings`. `gamesBack` = `((leader.wins - wins) + (losses - leader.losses)) / 2`, `null` for the first row. Order: pct desc, wins desc, diff desc, name (`Intl.Collator('en')`).
  - Side `key` = team id or opponent team id; `name` = that team's current name, else the source label.
- Produces (`history-load.ts`):
  ```ts
  export type LeagueHistoryData =
    | { notFound: true }
    | { blocked: true; league: { name: string } }
    | { league: { name: string; logoUrl: string | null }; seasons: HistorySeason[]; season: HistorySeason | null;
        standings: HistoryStandingRow[]; regularSeason: HistoryGame[]; playoffs: { round: string; games: HistoryGame[] }[] };
  export async function getLeagueHistoryData(slug: string, isAuthed: boolean, seasonParam?: string): Promise<LeagueHistoryData>;
  ```
  League lookup, `resolveVisibility` and logo exactly as `getLeagueHomeData`; then read the league's `(season_year, season_label)` pairs, pick the season, read its games, then team names from `teams` and `opponent_teams` by the distinct ids (two `in` queries). Read errors log `[league-history] … league=<id>` and throw the generic failure, as the home loader does.

- [ ] **Step 1: Write the failing tests** in `history.test.ts`:
  - `lists seasons newest first with their labels`; `picks the requested season, else the newest`; `returns null with no seasons`.
  - `counts regular-season games only` — a playoff game changes no row.
  - `computes pct, games back and run differential` — values for a 3-team set, ties included.
  - `counts a forfeit or a game without runs in the record but not in runs` .
  - `merges two source names mapped to one team` — two games, same key, different source labels → one row.
  - `orders by pct, then wins, then differential, then name`.
  - `returns no standings rows for a playoffs-only season`.
  - `groups playoffs by round in order of each round's first game`.
  - `sorts games without a date or time last`.
- [ ] **Step 2: Run** `pnpm --filter web test -- league-home/__tests__/history` → FAIL.
- [ ] **Step 3: Implement** `history.ts`, then `history-load.ts` and `hasHistory`.
- [ ] **Step 4: Run** → PASS; `pnpm type-check`.
- [ ] **Step 5: Commit** `feat(league): history standings and loader`.

---

### Task 7: History page and the league page link

**Files:**
- Create: `apps/web/src/app/l/[slug]/history/page.tsx` (`dynamic = 'force-dynamic'`, `generateMetadata` like `stats/page.tsx` with title `` `${name} — History` ``)
- Create: `apps/web/src/app/l/[slug]/history/_components/HistorySeasonPicker.tsx`, `HistoryStandingsTable.tsx`, `GameList.tsx`
- Modify: `apps/web/src/app/l/[slug]/page.tsx` (standings section footer, next to "Full league stats →")
- Test: `apps/web/src/app/l/[slug]/history/_components/__tests__/GameList.test.tsx`, `HistoryStandingsTable.test.tsx`

**Interfaces:**
- Consumes: `getLeagueHistoryData`, `HistoryGame`, `HistoryStandingRow`, `HistorySeason`, `LeagueHomeData.hasHistory` (Task 6).

- [ ] **Step 1: Write the failing tests:**
  - `GameList`: `shows away at home with scores and bolds the winner`; `shows Forfeit in place of a score`; `shows R H E only when the game has hits or errors`; `shows the time and location when present`.
  - `HistoryStandingsTable`: `shows the columns Team GP W L T PCT GB RF RA DIFF` with PCT as `.667` and GB `—` for the leader; `shows the no-regular-season message` ("No regular-season games were imported for this season.") with no rows.
- [ ] **Step 2: Run** `pnpm --filter web test -- history/_components` → FAIL.
- [ ] **Step 3: Implement.** Page: blocked view as `stats/page.tsx` with `redirectTo=/l/<slug>/history`; no seasons → "No history has been imported for this league yet."; otherwise league name and "History" heading, the season picker (links `?season=<encoded key>`, like Hero's season switch), Standings, "Regular season", then one "Playoffs — <round>" group per round (omit headings for empty sections, except the standings message). League page: `{data.hasHistory && <a href={`/l/${params.slug}/history`} …>League history →</a>}` beside "Full league stats →".
- [ ] **Step 4: Run** → PASS; `pnpm lint`, `pnpm type-check`.
- [ ] **Step 5: Commit** `feat(league): public league history page`.

---

### Task 8: Docs, full verification, review

**Files:**
- Modify: `CLAUDE.md` (glossary: extend **HistoricalImport** — game scores files, pairing, `historical_games`, the wizard's Players skip; add **LeagueHistory** — `/l/[slug]/history`, `getLeagueHistoryData`, regular-season standings counted from imported games, playoffs by round, the league page link)

- [ ] **Step 1: Update CLAUDE.md.**
- [ ] **Step 2: Run** `pnpm test`, `pnpm type-check`, `pnpm lint` → all pass (note `format:check` can't run locally; CI runs it).
- [ ] **Step 3: Run** `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`; fix real findings, commit each fix.
- [ ] **Step 4: Commit** `docs: league history and game score imports`.

---

### Task 9: Apply the migrations (needs the user's go-ahead)

- [ ] **Step 1:** Ask the user to confirm the target (production) before applying.
- [ ] **Step 2:** Apply `20261210000000` then `20261210000001` with the Supabase MCP `apply_migration`, then reconcile `supabase_migrations.schema_migrations.version` to the file timestamps (memory: migration bookkeeping).
- [ ] **Step 3:** Verify: `select count(*) from historical_games;` runs, `'game_scores' = any(enum_range(null::import_category)::text[])` is true, and `fn_commit_historical_import` has six arguments.
- [ ] **Step 4:** Only then open/merge the PR.
