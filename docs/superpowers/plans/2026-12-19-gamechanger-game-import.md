# GameChanger Game Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A coach imports one GameChanger-scored game (its result and every player's batting, pitching and fielding line) into a game on their InningLink schedule, and it counts everywhere a scored game counts, including pitch-count rest rules.

**Architecture:** Imported lines are appended to the game's own `game_events` log as two new event types (`imported_game_summary`, `imported_player_line`) that the shared stat functions count, so every stats reader picks them up. One service-role SQL function writes an import (or removes one) atomically under the game row's lock, with a guard trigger that refuses later plays for an imported game. League games credit each team only from its own book when one book is an import.

**Tech Stack:** TypeScript, `@baseball/shared` (jest), Next.js 14 server actions (jest), Supabase Postgres (plpgsql, pgTAP), Expo/WatermelonDB sync (jest).

**Spec:** `docs/superpowers/specs/2026-12-19-gamechanger-game-import-design.md` (read it with this plan). The file reader `parseGameChangerGameExport` already exists in `packages/shared/src/integrations/gamechanger/game-export.ts`.

## Global Constraints

- `game_events` is append-only: never UPDATE or DELETE it; replace and remove go through a `game_reset` event.
- Event type strings: `imported_game_summary`, `imported_player_line`; payload `source` is `'gamechanger'`.
- Importers: head coach, assistant coach, athletic director of the game's team (`authorizeGameCoach`); every plan; web only.
- Refused games: in progress, plays recorded in InningLink, tournament games, league games with a hand-entered result.
- No file is stored; uploads are at most 1 MB (`GAMECHANGER_MAX_FILE_BYTES = 1_000_000`).
- Pitch counts and catcher innings are written only when the game has a `season_id`.
- Imported lines add no pitch-level data: no `totalPitches`, `strikes`, `balls`, `totalPAs`, QAB or hard-hit counts (their rates must not move).
- Production is the only database: confirm with the user before applying the migration, apply it before the web code merges, then reconcile `schema_migrations.version` to the file's timestamp.
- Light theme unchanged; new web UI uses themed classes only (the `no-raw-colors` tests).
- Conventional Commits, one commit per task, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Two roster players share the file row's name (or the row has no jersey number): no automatic match; the coach must choose. Test in Task 8.
2. A neutral-site game: our side comes from `weAreHome(location_type, neutral_home_team)`, so the score lands on the right side. Test in Task 9.
3. Importing again: only the newest import counts in every replay (reset, then the new events). Tests in Tasks 2 and 3.
4. A game with no season: the import still saves, with no pitch counts, and the preview says so. Test in Task 9.
5. A phone uploads old plays for an imported game: refused with `game_imported`, held, and every other game still uploads. Tests in Tasks 7 and 11.

---

### Task 1: Import event types and builders (shared)

**Files:**
- Modify: `packages/shared/src/types/game-event.ts` (add to `EventType`)
- Create: `packages/shared/src/integrations/gamechanger/import-events.ts`
- Modify: `packages/shared/src/integrations/gamechanger/index.ts` (export it)
- Test: `packages/shared/src/integrations/gamechanger/__tests__/import-events.test.ts`

**Interfaces:**
- Consumes: `GameChangerGameExport`, `GameChangerBattingLine`, `GameChangerPitchingLine`, `GameChangerFieldingLine` (game-export.ts); `filterResetAndReverted` (`utils/event-filters.ts`).
- Produces:
  - `EventType.IMPORTED_GAME_SUMMARY = 'imported_game_summary'`, `EventType.IMPORTED_PLAYER_LINE = 'imported_player_line'`
  - `interface ImportedGameSummaryPayload { source: 'gamechanger'; importId: string; fileName: string; ourSide: 'home' | 'away'; ourRuns: number; ourHits: number; ourErrors: number; opponentRuns: number; opponentHits: number; defensiveOuts: number; importedBy: string }`
  - `interface ImportedPlayerLinePayload { importId: string; playerId: string; sourceJerseyNumber: string | null; sourceName: string; batting: GameChangerBattingLine | null; pitching: GameChangerPitchingLine | null; fielding: GameChangerFieldingLine | null }`
  - `interface ImportEventDraft { eventType: string; inning: number; isTopOfInning: boolean; payload: Record<string, unknown> }`
  - `buildGameChangerImportEvents(input: { importId: string; fileName: string; ourSide: 'home' | 'away'; importedBy: string; parsed: GameChangerGameExport; playerIdByLine: ReadonlyMap<number, string> }): ImportEventDraft[]`
  - `importedGameSummary(events: Record<string, unknown>[]): (ImportedGameSummaryPayload & { importedAt: string }) | null` — the effective log's summary (after the last `game_reset`), `importedAt` from its `occurred_at`.
  - `isImportedBook(events: Record<string, unknown>[]): boolean` — `importedGameSummary(events) !== null`.
  - `importScores(summary: Pick<ImportedGameSummaryPayload, 'ourSide' | 'ourRuns' | 'opponentRuns'>): { homeScore: number; awayScore: number }`

- [ ] **Step 1: Write the failing tests** in `import-events.test.ts`, using `GAMECHANGER_GAME_EXPORT` parsed and a `playerIdByLine` map of lines 3–11 to fixed uuids:
  - `'builds game start, the summary, one line per player and game end, in that order'`: event types are `['game_start', 'imported_game_summary', ...9 × 'imported_player_line', 'game_end']`; `game_start.payload` equals `{ imported: 'gamechanger', importId }`.
  - `'puts the result on our side'`: with `ourSide: 'away'`, the summary payload has `ourRuns: 8, opponentRuns: 9, ourHits: 14, opponentHits: 16, ourErrors: 3, defensiveOuts: 24`, and `game_end.payload` is `{ homeScore: 9, awayScore: 8 }`; with `ourSide: 'home'` it is `{ homeScore: 8, awayScore: 9 }`.
  - `'ends the game in the last inning played'`: `game_end.inning === 8` (`Math.max(1, Math.ceil(defensiveOuts / 3))`).
  - `'throws when a player row has no matched player'`: a map missing line 4 throws `'No player matched for row 4.'`.
  - `'finds the summary of the effective log only'`: `importedGameSummary` returns null for `[summary, game_reset]` rows and the second summary for `[summary1, game_reset, summary2]`; `isImportedBook` agrees.
- [ ] **Step 2: Run** `cd packages/shared && npx jest src/integrations/gamechanger/__tests__/import-events.test.ts` — expect FAIL (module not found).
- [ ] **Step 3: Implement** the enum values and `import-events.ts`. Player lines in file order; `sourceName` is `"First Last"`. Event rows passed to `importedGameSummary` are snake_case DB rows (`event_type`, `payload`, `occurred_at`, `game_id`, `sequence_number`), as `filterResetAndReverted` expects. Check that readers of a `game_start` payload (`grep -rn "GAME_START\|'game_start'" packages/shared/src apps/web/src/lib apps/mobile/src`) tolerate one with no lineup or tracking fields; fix any that would throw.
- [ ] **Step 4: Run** the test file, then `npx jest` and `npx tsc --noEmit` in `packages/shared` — all pass.
- [ ] **Step 5: Commit** `feat(shared): GameChanger import event types and builders`.

### Task 2: Stat functions count imported lines (shared)

**Files:**
- Modify: `packages/shared/src/utils/batting-stats.ts`, `pitching-stats.ts`, `fielding-stats.ts`
- Test: `packages/shared/src/utils/__tests__/imported-line-stats.test.ts`

**Interfaces:**
- Consumes: `EventType.IMPORTED_PLAYER_LINE`, `ImportedPlayerLinePayload` (Task 1).
- Produces: no new exports; `deriveBattingStats`, `derivePitchingStats`, `deriveFieldingStats` count `imported_player_line` events.

Mapping (copy exactly):
- Batting: `plateAppearances += pa`, `atBats += ab`, `hits += h`, `doubles += doubles`, `triples += triples`, `homeRuns += hr`, `runs += r`, `rbi += rbi`, `walks += bb`, `strikeouts += so`, `hitByPitch += hbp`, `sacrificeFlies += sf`, `sacrificeHits += sac`, `stolenBases = (stolenBases ?? 0) + sb`; `gamesAppeared` once per game (`markAppeared`). Track imported PA per player; before the final `finalizeBattingRates` loop set `qabPlateAppearances = (qabPlateAppearances ?? plateAppearances) - importedPA` for players with imported PA, so `qabPct` covers live PAs only.
- Pitching: `inningsPitchedOuts += outs`, `hitsAllowed += h`, `runsAllowed += r`, `earnedRunsAllowed += er`, `walksAllowed += bb`, `strikeouts += so`, `hitBatters += hbp`, `wildPitches += wp`; `gamesAppeared` once per game. Nothing else.
- Fielding: `putouts += po`, `assists += a`, `errors += e`; `gamesAppeared` once per game.
- A null section adds nothing (and does not mark the player as appearing in that reducer).

- [ ] **Step 1: Write the failing tests** with event rows built by `buildGameChangerImportEvents` from the fixture (snake_case rows with `game_id`, `sequence_number`):
  - `'credits an imported batting line'`: Alex Adams (line 3) gets `{ plateAppearances: 6, atBats: 6, hits: 5, runs: 3, stolenBases: 1, gamesAppeared: 1 }` and `avg` 5/6.
  - `'keeps imported plate appearances out of the QAB rate'`: a player with a live QAB PA in game A and an imported line in game B has `qabPct` equal to the live-only rate.
  - `'credits an imported pitching line without pitch-level counts'`: Adams pitching `{ inningsPitchedOuts: 24, hitsAllowed: 16, runsAllowed: 9, earnedRunsAllowed: 6, walksAllowed: 2, strikeouts: 3, wildPitches: 1, totalPitches: 0, strikes: 0, totalPAs: 0 }`.
  - `'credits imported fielding'`: Diaz (line 6) `{ putouts: 16, assists: 1, errors: 0 }`.
  - `'counts only the newest import after a reset'`: two imports separated by a `game_reset` row, the second with Adams' hits changed to 2 in its payload, run through `filterResetAndReverted` then `deriveBattingStats`: Adams has `hits: 2`, `gamesAppeared: 1`.
- [ ] **Step 2: Run** `npx jest src/utils/__tests__/imported-line-stats.test.ts` — FAIL.
- [ ] **Step 3: Implement** in each reducer's per-event loop a branch for `EventType.IMPORTED_PLAYER_LINE` (resolve `payload.playerId`, skip excluded guests as the batting reducer already does).
- [ ] **Step 4: Run** `npx jest` and `npx tsc --noEmit` in `packages/shared` — all pass (existing reducer tests unchanged).
- [ ] **Step 5: Commit** `feat(shared): stat reducers count imported GameChanger lines`.

### Task 3: Line score reads the import summary (shared)

**Files:**
- Modify: `packages/shared/src/utils/line-score.ts`
- Test: `packages/shared/src/utils/__tests__/line-score-imported.test.ts`

**Interfaces:**
- Consumes: `EventType.IMPORTED_GAME_SUMMARY`, `ImportedGameSummaryPayload`.
- Produces: `computeLineScore` sets totals from an `imported_game_summary` event: our side's runs/hits/errors = `ourRuns/ourHits/ourErrors`, the other side's runs/hits = `opponentRuns/opponentHits`, errors 0; `homeRunsByInning` and `awayRunsByInning` stay `[]`.

- [ ] **Step 1: Write the failing tests:**
  - `'takes the totals from an imported summary when we were away'`: `{ awayRuns: 8, homeRuns: 9, awayHits: 14, homeHits: 16, awayErrors: 3, homeErrors: 0, awayRunsByInning: [], homeRunsByInning: [] }`.
  - `'takes the totals when we were home'`: mirrored.
  - `'uses only the newest import after a reset'` (rows through `filterResetAndReverted`).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the branch in `computeLineScore`.
- [ ] **Step 4: Run** `npx jest` in `packages/shared` — pass.
- [ ] **Step 5: Commit** `feat(shared): line score from an imported game summary`.

### Task 4: League result credits each side from its own book when one is an import (shared)

**Files:**
- Modify: `packages/shared/src/utils/league-game-result.ts`, `packages/shared/src/utils/reconcile-scorelogs.ts`
- Test: `packages/shared/src/utils/__tests__/league-game-result-imported.test.ts`, `reconcile-scorelogs-imported.test.ts`

**Interfaces:**
- Consumes: `isImportedBook` (Task 1).
- Produces:
  - `BookState` gains `imported: boolean` (exported as `interface BookState`).
  - `ResultSource` gains `{ kind: 'per_side'; scoreFrom: Side; playerLinesFrom: { home: Side | null; away: Side | null } }`.
  - `selectResultSource` rules when at least one counting book is `imported`:
    - `playerLinesFrom[T]` = T's own book when it counts; else the other book if it counts and is not imported; else `null`.
    - `scoreFrom` = the only counting book, or with two counting books the existing `dualSource` score choice (`'home'` unless the away final score was taken).
    - Two counting live books keep returning `dual` exactly as today; one live book keeps `single`.
  - `reconcileScoreLogs`: when `isImportedBook` is true for either side, push only `final_score` conflicts and team-hits conflicts; skip per-inning runs, errors and every player diff.

- [ ] **Step 1: Write the failing tests:**
  - `selectResultSource` table: (home imported only) → `per_side`, `scoreFrom: 'home'`, `playerLinesFrom: { home: 'home', away: null }`; (home imported, away live) → `{ home: 'home', away: 'away' }`, `scoreFrom: 'home'`; (away imported, home live) → `{ home: 'home', away: 'away' }`; (home live only) → `single` home, unchanged; (both live) → `dual`, unchanged; (away imported, home live, away final score taken) → `scoreFrom: 'away'`.
  - `reconcileScoreLogs`: an imported home book (8–9) against a live away book with the same final score and different per-inning runs and player lines → `inAgreement: true`; with away final 8–10 → exactly one `final_score` conflict.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Every caller that builds `BookState` must now pass `imported` (Task 5 updates the web callers; `tsc` will list them).
- [ ] **Step 4: Run** `npx jest` and `npx tsc --noEmit` in `packages/shared` — pass.
- [ ] **Step 5: Commit** `feat(shared): an imported book speaks only for its own team`.

### Task 5: League refresh, scheduled snapshot and career query handle imports (web, database package)

**Files:**
- Modify: `apps/web/src/lib/league-snapshot/scheduled/recompute-scheduled.ts` (`bookState`, `resolveGameContribution`)
- Modify: `apps/web/src/lib/league-games/refresh.ts` (`bookState` call sites, score side at line ~176)
- Modify: the book loader feeding `LeagueGameBook` / `TeamRow` (add `imported`, from `isImportedBook` over the book's events)
- Modify: `packages/database/src/queries/player-profiles.ts` (`ENTRY_EVENT_TYPES` gains `EventType.IMPORTED_PLAYER_LINE`)
- Test: `apps/web/src/lib/league-snapshot/scheduled/__tests__/` (extend the existing `resolveGameContribution` tests), `apps/web/src/lib/league-games/__tests__/` (extend refresh tests), `packages/database` career test if one exists, else a unit test of the event list.

**Interfaces:**
- Consumes: `BookState.imported`, `ResultSource['per_side']` (Task 4).
- Produces: `resolveGameContribution` handles `per_side`: `result` from `bookRuns(game, scoreFrom)`; `playerLines[T]` = `bookLines(game, playerLinesFrom[T], …)[T]` or empty lines when null; `teamLines` = `playerLines`.

- [ ] **Step 1: Write the failing tests:** `'credits the away team from its own live book when the home book is an import'` (away player lines equal the away book's own lines, home lines from the import); `'gives the other team no lines when only an import exists'`; refresh writes the score from the import when it is the only book; career entry types include `imported_player_line`.
- [ ] **Step 2: Run** `cd apps/web && npx jest <those files>` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx jest` (web, the touched folders) and `pnpm type-check` — pass.
- [ ] **Step 5: Commit** `feat(league): league games credit imported books per side`.

### Task 6: Shared validation, eligibility and refusal hint

**Files:**
- Create: `packages/shared/src/validation/gamechanger-import.ts` (export from `validation/index.ts`)
- Create: `packages/shared/src/utils/game-import-refusal.ts` (export from `utils/index.ts`)
- Test: `packages/shared/src/validation/__tests__/gamechanger-import.test.ts`, `packages/shared/src/utils/__tests__/game-import-refusal.test.ts`

**Interfaces:**
- Produces:
  - `GAMECHANGER_MAX_FILE_BYTES = 1_000_000`
  - `gameChangerPreviewInputSchema`: `{ teamId: uuid, gameId: uuid, fileName: string(1..200), fileText: string(1..GAMECHANGER_MAX_FILE_BYTES) }`
  - `gameChangerMatchDecisionSchema`: discriminated on `kind`: `{ line: int ≥ 3, kind: 'existing', playerId: uuid }` | `{ line, kind: 'new', newPlayerId: uuid, firstName: string(1..60), lastName: string(1..60), jerseyNumber: int 0..99 | null }`
  - `gameChangerCommitInputSchema`: preview fields + `{ expectedUpdatedAt: string, importId: uuid, decisions: array(decision) }`, refusing a repeated `line`, a repeated `playerId` ("Two rows can't be matched to the same player.") and a repeated `newPlayerId`.
  - `gameImportRemoveInputSchema`: `{ gameId: uuid, expectedUpdatedAt: string }`
  - `GAME_IMPORTED_HINT = 'game_imported'`; `isGameImportedRejection(error: unknown): boolean` (code `P0001` and hint `GAME_IMPORTED_HINT`)
  - `gameImportRefusal(game: { status: string; tournamentId: string | null }, log: { hasPlays: boolean; isImport: boolean }, hasManualResult: boolean): string | null` with exact copy:
    - in progress → `"This game is in progress. Finish or reset it before importing."`
    - tournament → `"Tournament games can't be imported from GameChanger yet."`
    - plays → `"This game has plays scored in InningLink, so it can't be imported."`
    - manual result → `"This league game has a hand-entered result. Remove it first."`
    - otherwise `null` (a completed game whose log is an import is allowed: importing again replaces it).
- [ ] **Step 1: Write the failing tests** for each schema refusal and each refusal message above.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** shared jest + tsc — pass.
- [ ] **Step 5: Commit** `feat(shared): GameChanger import inputs and refusals`.

### Task 7: Database: guard, import and remove functions

**Files:**
- Create: `supabase/migrations/20261229000000_gamechanger_game_import.sql`
- Create: `supabase/tests/database/gamechanger-game-import.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (the two functions)

**Interfaces:**
- Produces (all `security definer`, `set search_path = public`, execute granted to `service_role` only):
  - `private.game_log_is_import(p_game_id uuid) returns boolean` — an `imported_game_summary` exists after the game's last `game_reset`.
  - Trigger `game_events_guard_imported` (BEFORE INSERT on `game_events`, function `private.guard_imported_game_events()`): allow when `current_setting('app.game_import', true) = 'on'` or `new.event_type = 'game_reset'`; otherwise when `private.game_log_is_import(new.game_id)` raise `P0001` message `'This game was imported from GameChanger.'`, HINT `'game_imported'`.
  - `public.import_game_box_score(p_game_id uuid, p_actor uuid, p_device_id text, p_expected_updated_at timestamptz, p_events jsonb, p_home_score int, p_away_score int, p_pitch_counts jsonb, p_catcher_innings jsonb) returns timestamptz` — `p_events` is an array of `{ event_type, inning, is_top_of_inning, payload }`; `p_pitch_counts` `[{ player_id, pitch_count }]`; `p_catcher_innings` `[{ player_id, outs }]`. Under `select … for update` on the game: HINT `game_changed` when `updated_at <> p_expected_updated_at`; HINT `game_not_importable` (message from the same rules as `gameImportRefusal`) for in progress, tournament, plays (the effective log has events and is not an import), or a `league_game_manual_results` row for `league_game_id`. Then `set_config('app.game_import','on', true)`; append `game_reset` first when the log is an import; insert the events with consecutive `sequence_number`s after the raw max, `occurred_at = now()`, `created_by = p_actor`, `device_id = p_device_id`; update the game (`status 'completed'`, scores, `completed_at`, `started_at = coalesce(started_at, now())`, `result_source null`, `updated_at = now()`); delete then insert this game's `pitch_counts` and `catcher_innings` (`innings_caught = outs / 3.0`) only when `season_id` is not null, `game_date = (scheduled_at at time zone coalesce(time_zone, 'UTC'))::date`. Returns the new `updated_at`.
  - `public.remove_game_import(p_game_id uuid, p_actor uuid, p_device_id text, p_expected_updated_at timestamptz) returns timestamptz` — HINT `game_changed` as above, HINT `game_not_imported` when the log isn't an import; appends `game_reset` (payload `{ resetBy, previousStatus, removedImport: true }`), resets the row as `resetGame` does, deletes the game's `pitch_counts` and `catcher_innings`.
- [ ] **Step 1: Write the pgTAP tests** (pattern: `supabase/tests/database/team-sponsor-ads.test.sql`): import into a scheduled game writes the events in order and completes the row; a second import appends one `game_reset` then the new events; a plain `pitch_thrown` insert into the imported game fails with HINT `game_imported`, and succeeds after `remove_game_import`; a `game_reset` insert is always allowed; refusals for in-progress, tournament, scored and manual-result games and for a stale `p_expected_updated_at`; `pitch_counts` row has the game's local date; no `pitch_counts` when `season_id` is null; `authenticated` can't execute either function.
- [ ] **Step 2: Confirm with the user** that the migration may be applied to production (the only database), then apply it with the Supabase MCP `apply_migration` and reconcile `schema_migrations.version` to `20261229000000`. Run the pgTAP file through `execute_sql` inside a transaction that rolls back (SHAKEDOWN protocol); expect all assertions to pass.
- [ ] **Step 3: Update** `packages/database/src/types/supabase.ts` (`generate_typescript_types`, or the two function signatures by hand) and run `pnpm type-check`.
- [ ] **Step 4: Commit** `feat(db): GameChanger import and remove functions with an imported-game guard`.

### Task 8: Roster match suggestions (shared)

**Files:**
- Create: `packages/shared/src/integrations/gamechanger/roster-match.ts` (export from the folder index)
- Test: `packages/shared/src/integrations/gamechanger/__tests__/roster-match.test.ts`

**Interfaces:**
- Consumes: `GameChangerPlayerLine`; `normalizePersonName` (`historical/player-matching.ts`), `bestMatch`.
- Produces:
  - `interface RosterMatchCandidate { playerId: string; firstName: string; lastName: string; jerseyNumber: number | null; isActive: boolean }`
  - `type RosterMatchReason = 'jersey_and_last_name' | 'full_name' | 'similar_name'`
  - `interface RosterMatchSuggestion { line: number; playerId: string | null; reason: RosterMatchReason | null }`
  - `suggestRosterMatches(rows: readonly GameChangerPlayerLine[], roster: readonly RosterMatchCandidate[]): RosterMatchSuggestion[]` — per row, the first rule with exactly one candidate: same jersey number and normalized last name; same normalized first and last name; `bestMatch` at `MATCH_AUTO_THRESHOLD` or above. Active players win a tie with inactive ones only for the same rule. A roster player suggested for two rows is suggested for neither.
- [ ] **Step 1: Write the failing tests:** jersey + last name match; full-name match when the jersey differs; `'suggests no one when two roster players share the name'` (Review Focus 1); a blank jersey with a unique full name matches; a former (inactive) player is suggested; the same player never suggested twice.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** — pass.
- [ ] **Step 5: Commit** `feat(shared): suggest roster matches for GameChanger rows`.

### Task 9: Import services (web)

**Files:**
- Create: `apps/web/src/lib/services/games/gamechanger-import.ts`
- Modify: `apps/web/src/lib/games/finalize.ts` (extract the follow-up)
- Test: `apps/web/src/lib/services/games/__tests__/gamechanger-import.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 6, 7, 8; `authorizeGameCoach`; `addRosterPlayers`; `weAreHome`; `fetchEffectiveEvents`; `reportError`.
- Produces:
  - `export async function refreshAfterGameResult(supabase: SupabaseClient, gameId: string, userId: string): Promise<void>` in `finalize.ts` — the existing post-completion steps of `finalizeGame` (league refresh, else reconciliation and league snapshot), now called by `finalizeGame` too; never throws.
  - `interface ImportableGame { id: string; scheduledAt: string; timeZone: string | null; opponentName: string | null; status: string; refusal: string | null; imported: boolean }`
  - `listImportableGames(db, actorUserId, input: unknown /* { teamId } */): Promise<ServiceResult<ImportableGame[]>>` — the team's games, newest first, each with `gameImportRefusal`.
  - `interface GameChangerImportPreview { game: { id: string; scheduledAt: string; timeZone: string | null; opponentName: string | null; ourSide: 'home' | 'away'; leagueGame: boolean; hasSeason: boolean; updatedAt: string; imported: boolean }; parsed: GameChangerGameExport; roster: RosterMatchCandidate[]; suggestions: RosterMatchSuggestion[] }`
  - `previewGameChangerImport(db, actorUserId, rawInput): Promise<ServiceResult<GameChangerImportPreview>>`
  - `commitGameChangerImport(db, actorUserId, rawInput, deviceId: string): Promise<ServiceResult<{ gameId: string }>>`
  - `removeGameImport(db, actorUserId, rawInput, deviceId: string): Promise<ServiceResult<{ gameId: string }>>`

Behavior:
- Every service authorizes with `authorizeGameCoach`; preview and commit also check `game.team_id === teamId` (`not_found` otherwise) and `gameImportRefusal` (`conflict`).
- Preview: parse with `parseGameChangerGameExport` (`invalid` with its error); roster = the team's players with `team_id = teamId` plus players with any `player_team_memberships` row on the team, `isActive` from `players.is_active` and an active membership.
- Commit: re-parse; every file row needs exactly one decision (`invalid` "Match every player in the file."); each `existing` player must be in the preview roster set (`invalid`); `new` decisions are created first through `addRosterPlayers` with their `newPlayerId`s (idempotent on retry); then build events with `buildGameChangerImportEvents`, scores with `importScores`, pitch counts from rows with `pitching.pitches > 0`, catcher innings from `fielding.outsByPosition.C`, and call `import_game_box_score`. Map HINT `game_changed` → `conflict` `STALE_EDIT_MESSAGE`, `game_not_importable` → `conflict` with the database message. Then `refreshAfterGameResult`. Failures → `reportError` area `games.import`.
- Remove: `remove_game_import`, same hint mapping plus `game_not_imported` → `conflict` "This game has no GameChanger import."; then `refreshAfterGameResult`.

- [ ] **Step 1: Write the failing tests** (mock db pattern from `apps/web/src/lib/services/games/__tests__`): forbidden for a parent; `not_found` for another team's game; `conflict` for a scored game; preview `ourSide: 'away'` for an away game and `'home'` for a neutral game with `neutral_home_team` null (Review Focus 2); `hasSeason: false` when `season_id` is null and commit then sends empty pitch counts (Review Focus 4); commit refuses an unmatched row; commit calls `add_roster_players` before `import_game_box_score` for a `new` decision; `game_changed` maps to `conflict`; remove maps `game_not_imported`; `finalizeGame` still runs the follow-up (existing finalize tests stay green).
- [ ] **Step 2: Run** `cd apps/web && npx jest src/lib/services/games/__tests__/gamechanger-import.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the web jest suite for `src/lib/services/games` and `src/lib/games`, and `pnpm type-check` — pass.
- [ ] **Step 5: Commit** `feat(games): GameChanger import services`.

### Task 10: Import page and game page controls (web)

**Files:**
- Create: `apps/web/src/app/(app)/teams/[teamId]/import/gamechanger/page.tsx`, `GameChangerImportClient.tsx`, `actions.ts`
- Modify: `apps/web/src/app/(app)/teams/[teamId]/admin/integrations/page.tsx` (GameChanger card becomes a live link)
- Modify: `apps/web/src/app/(app)/games/[gameId]/page.tsx`, `GameDetailClient.tsx` (import button, imported banner with Import again / Remove import; scoring and lineup controls hidden for an imported game)
- Modify: `apps/web/src/app/(app)/games/[gameId]/score/page.tsx` (redirect an imported game to its game page)
- Test: `apps/web/src/app/(app)/teams/[teamId]/import/gamechanger/__tests__/GameChangerImportClient.test.tsx`

**Interfaces:**
- Consumes: Task 9 services through server actions `listImportableGamesAction(teamId)`, `previewGameChangerImportAction(input)`, `commitGameChangerImportAction(input)`, `removeGameImportAction(input)` (each `revalidatePath` the game page, team schedule and stats).
- Produces: the page at `/teams/[teamId]/import/gamechanger?gameId=`; steps Game → File → Review → Import as sketched in the spec; the review lists warnings, each row with its suggestion (the reason shown), a roster picker (former players labeled "no longer on the team") and "Add to roster" (name and number editable), and the pitch counts or the no-season note. The banner reads `Imported from GameChanger on <date> by <name>` from `importedGameSummary`.

- [ ] **Step 1: Write the failing tests:** the client disables Import until every row is decided; a row with no suggestion starts undecided; picking the same player for two rows shows "Two rows can't be matched to the same player." and keeps Import disabled; the no-season note shows when `hasSeason` is false.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** with themed classes only; run `npx jest src/__tests__/no-raw-colors.test.ts` too.
- [ ] **Step 4: Run** the web jest suite and `pnpm type-check`, `pnpm lint` — pass.
- [ ] **Step 5: Check it in the browser:** `pnpm dev:web`, open the import page for a test team's scheduled game, upload `Trash Pandas Summer 2026 Stats.csv` (scratchpad copy), confirm the review shows 9 rows, 8–9, no warnings. (Local sign-in may be blocked; if so, say so and rely on the tests.)
- [ ] **Step 6: Commit** `feat(games): GameChanger import page and game controls`.

### Task 11: Phones hold plays refused for an imported game (mobile)

**Files:**
- Modify: `apps/mobile/src/sync/refused-game-push.ts` (also isolate `isGameImportedRejection` refusals; result gains `importedGameIds: string[]`)
- Modify: `apps/mobile/src/sync/sync-engine.ts` (register `sync.importHeldGames`: `getImportHeldGames(): Promise<{ gameId: string; eventCount: number }[]>`, rewritten each push like `CLOCK_HELD_EVENTS_KEY`; held games stay out of lifecycle finalize like `refusedLifecycleGames`)
- Create: `apps/mobile/src/sync/import-hold.ts` — `describeImportHold(heldCount: number): { label: string; explanation: string } | null` (label `"<N> plays waiting · game imported from GameChanger"`, explanation `"These plays upload if a coach removes the GameChanger import on the web."`; null for 0)
- Modify: `apps/mobile/src/providers/SyncProvider.tsx`, `apps/mobile/app/(tabs)/schedule/games/[gameId]/score.tsx` (show it next to the clock hold)
- Test: `apps/mobile/src/sync/__tests__/refused-game-push.test.ts` (extend), `import-hold.test.ts`

- [ ] **Step 1: Write the failing tests:** a bulk push refused with `{ code: 'P0001', hint: 'game_imported' }` pushes per game, returns that game in `importedGameIds`, and uploads the other game (Review Focus 5); a 42501 refusal still lands in `refusedGameIds` only; `describeImportHold(3)` label and `describeImportHold(0) === null`.
- [ ] **Step 2: Run** `cd apps/mobile && npx jest src/sync` — FAIL. **Step 3: Implement.**
- [ ] **Step 4: Check** that the mobile game screen opens a completed game without the scorer (read the code path; no change expected). Run `npx jest` (mobile) and `pnpm type-check` — pass.
- [ ] **Step 5: Commit** `feat(mobile): hold plays the server refuses for an imported game`.

### Task 12: Docs, full verification, review

**Files:**
- Modify: `CLAUDE.md` (glossary entry **GameChangerImport**; Database note for `20261229000000`; `games.import` in the ErrorLog area list)
- Modify: `supabase/migrations/20260601000001_historical_import_core.sql` comment and `packages/shared/src/integrations/historical/home-team-export.ts` doc comment (Home Team Online is not GameChanger; comments only)

- [ ] **Step 1: Write** the docs changes.
- [ ] **Step 2: Run** `pnpm test`, `pnpm type-check`, `pnpm lint` at the root — all pass; name any failure.
- [ ] **Step 3: Run** `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md` (background, up to 15 minutes); fix real findings with tests.
- [ ] **Step 4: Commit** `docs: GameChanger game import` (and any review fixes as `fix(...)`).
