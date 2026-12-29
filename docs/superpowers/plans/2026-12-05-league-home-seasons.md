# League Home Seasons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The public league home lists every InningLink and imported season in one date-ordered picker, shows the league's current season by default, and gives league admins a Start new season action that rolls every member team onto that season.

**Architecture:** Imported Home Team Online seasons are written into the existing four `league_*_snapshot` tables with `source = 'import'`; live writers only touch `source = 'live'`. A `league_snapshot_seasons` SQL function plus a pure chooser decide each page's season and which source it reads ("played wins"). Start new season is a `lib/services/league-admin` service behind a server action, shown as a Season card on the league admin and platform admin league pages.

**Tech Stack:** Next.js 14 (App Router, server components), Supabase Postgres (migration + pgTAP), TypeScript, zod, jest, Expo (one small mobile change).

**Spec:** `docs/superpowers/specs/2026-12-05-league-home-seasons-design.md`

## Global Constraints

- Migration file: `supabase/migrations/20261209000000_league_snapshot_source.sql`. It goes to prod before the web code merges (merge auto-deploys to Render).
- Never UPDATE or DELETE `game_events`. Nothing here touches games or stats except `games.season_id` attaching done by the existing season-creation logic.
- `/api/m/v1` responses only gain optional fields; `seasons: string[]` in the league home response stays.
- Public pages always render Light; no raw hex or unthemed hues in `components/` or `app/(app)/` (`no-raw-colors` test). `/l/*` pages use the existing `app-*` classes.
- Season names for teams and leagues come from `seasonFor(term, year)` → `"<Term> <Year>"`.
- Winter Y runs `Y-12-01` to the last day of February of Y+1.
- Imported season name: trimmed `season_label` if it contains a four-digit year, else `"<label> <season_year>"`; empty label → `"<season_year>"`.
- "Played": a season has a live standings row with `wins + losses + ties > 0`, or any live player stat row.
- Copy (exact):
  - empty-season note: `{season} hasn't started yet — see {latestPlayed}` (link on `{latestPlayed}`); with no played season, just `{season} hasn't started yet.`
  - confirm dialog: `Teams in this league will switch to {name}. The league home will show {name}; past seasons stay in the season list.`
  - earlier-season confirm: `{name} is earlier than the current season {current}. Make it current?`
  - imported mark in pickers: ` (imported)`; current mark: ` (current)`.
- Run `pnpm --filter <pkg> test -- <path>` for jest; `pnpm type-check` and `pnpm lint` before each commit.
- Conventional Commits; end each commit with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A team season with the same name as an imported season (e.g. a coach creates "Summer 2009"): the cron writes 0-0 live rows, and the page must still show the import. → Task 5 test `should read imported rows when live rows show no play`.
2. An admin imports the same season twice: stats must not double. → Task 4 test `should keep only the newest batch per player, team and kind`.
3. A league leaderboard or standings row for an imported historical (opponent) team must not crash or link to a team page. → Task 6 test `should render an opponent-team row without a team link`.
4. Start new season run twice, or after a partial failure: no duplicate team seasons, the already-switched teams stay switched. → Task 8 test `should be idempotent when run again for the same season`.
5. `?season=` naming a season the league doesn't have: the page renders that season's empty state rather than 500ing, and the picker still lists the real seasons. → Task 5 test `should keep an unknown requested season with no rows`.

---

### Task 1: Winter season term

**Files:**
- Modify: `packages/shared/src/validation/team-seasons.ts`
- Modify: `apps/web/src/lib/services/league-games/ensure-team-season.ts`
- Modify: `apps/web/src/app/(app)/teams/[teamId]/admin/seasons/SeasonManager.tsx:33-35`
- Test: `packages/shared/src/validation/__tests__/team-seasons.test.ts`

**Interfaces:**
- Produces: `SEASON_TERMS = ['Spring', 'Summer', 'Fall', 'Winter'] as const`; `seasonFor('Winter', y)` → `{ name: 'Winter y', startDate: 'y-12-01', endDate: '(y+1)-02-28|29' }`.

- [ ] **Step 1: Write the failing tests**

```ts
it('should run Winter from December 1 into the end of February of the next year', () => {
  expect(seasonFor('Winter', 2026)).toEqual({ name: 'Winter 2026', startDate: '2026-12-01', endDate: '2027-02-28' });
  expect(seasonFor('Winter', 2027)).toEqual({ name: 'Winter 2027', startDate: '2027-12-01', endDate: '2028-02-29' });
});
```

In `createSeasonInputSchema` tests: change the refused term from `'Winter'` to `'Autumn'` and the message to `'Pick Spring, Summer, Fall or Winter.'`; add `expect(createSeasonInputSchema.safeParse({ teamId: TEAM, term: 'Winter', year: 2026 }).success).toBe(true)`.

- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- team-seasons` → FAIL.
- [ ] **Step 3: Implement.** Add Winter to `SEASON_TERMS`; `seasonFor` computes Winter's end from the next year (leap-year February). Update the enum error message. In `ensure-team-season.ts` build the `SEASON_NAME` regex from `SEASON_TERMS` so Winter names get fixed dates. In `SeasonManager.tsx` render the options from `SEASON_TERMS`. (Mobile `more/seasons/index.tsx` already maps `SEASON_TERMS`.)
- [ ] **Step 4: Run** the shared test → PASS; `pnpm --filter web test -- ensure-team-season seasons` → PASS.
- [ ] **Step 5: Commit** `feat(seasons): add Winter season term`.

### Task 2: Season ordering and naming helpers

**Files:**
- Create: `packages/shared/src/utils/season-order.ts` (export from `packages/shared/src/utils/index.ts`)
- Create: `packages/shared/src/validation/league-seasons.ts` (export from the validation index)
- Modify: `apps/web/src/lib/services/league-games/league-games.ts:649-662` (delete local `compareSeasons`, use the shared one)
- Test: `packages/shared/src/utils/__tests__/season-order.test.ts`, `packages/shared/src/validation/__tests__/league-seasons.test.ts`

**Interfaces:**
- Produces:
  - `compareSeasonNames(a: string, b: string): number`: newest first. Year = first `\b(19|20)\d{2}\b`; term = first `SEASON_TERMS` word, case-insensitive. Within a year: Winter, Fall, Summer, Spring, then no-term names; names without a year last, A–Z; ties by `localeCompare`.
  - `importedSeasonName(label: string | null, year: number): string`
  - `startLeagueSeasonInputSchema = z.object({ leagueId: uuid, term: z.enum(SEASON_TERMS), year: int 2000–2100 })`, `type StartLeagueSeasonInput`
  - `startLeagueSeasonResultSchema = z.object({ season: z.string(), switched: z.array(z.string()), notSwitched: z.array(z.object({ teamName: z.string(), otherLeagueName: z.string() })), failed: z.array(z.string()) })`, `type StartLeagueSeasonResult` (team names).

- [ ] **Step 1: Write the failing tests**

```ts
it('should sort newest first by year, then Winter, Fall, Summer, Spring', () => {
  expect(['Spring 2026', 'Summer 2025', 'Fall 2026', 'Winter 2025', 'Spring 2025'].sort(compareSeasonNames))
    .toEqual(['Fall 2026', 'Spring 2026', 'Winter 2025', 'Summer 2025', 'Spring 2025']);
});
it('should read a year and term anywhere in an imported label', () => {
  expect(['2009 Summer League', 'Spring 2010'].sort(compareSeasonNames)).toEqual(['Spring 2010', '2009 Summer League']);
});
it('should put a year-only name after the terms of that year and yearless names last', () => {
  expect(['Open League', '2024', 'Fall 2024'].sort(compareSeasonNames)).toEqual(['Fall 2024', '2024', 'Open League']);
});
it('should keep a label with a year and add the year to one without', () => {
  expect(importedSeasonName('  Summer 2009 ', 2009)).toBe('Summer 2009');
  expect(importedSeasonName('Summer', 2009)).toBe('Summer 2009');
  expect(importedSeasonName(null, 2009)).toBe('2009');
});
```

Schema test: accepts `{ leagueId: <uuid>, term: 'Winter', year: 2026 }`; refuses `term: 'Autumn'` and `year: 1999`.

- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- season-order league-seasons` → FAIL.
- [ ] **Step 3: Implement** both files; replace `compareSeasons` in `league-games.ts` with `compareSeasonNames`.
- [ ] **Step 4: Run** shared tests and `pnpm --filter web test -- league-games` → PASS.
- [ ] **Step 5: Commit** `feat(shared): season ordering, imported season names, start-season schema`.

### Task 3: Snapshot source migration and live writers

**Files:**
- Create: `supabase/migrations/20261209000000_league_snapshot_source.sql`
- Create: `supabase/tests/database/league-snapshot-source.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (four tables gain `source`; player/team stat tables gain `opponent_team_id`, `team_id` nullable; new function)
- Modify: `apps/web/src/lib/league-snapshot/write.ts`, `apps/web/src/lib/league-snapshot/aggregate.ts`
- Test: `apps/web/src/lib/league-snapshot/__tests__/write.test.ts` (create), `aggregate.test.ts`

**Interfaces:**
- Produces:
  - Column `source text not null default 'live' check (source in ('live','import'))` on all four snapshot tables.
  - `league_player_stat_snapshot` / `league_team_stat_snapshot`: `opponent_team_id uuid references opponent_teams(id) on delete cascade`, `team_id` nullable, check exactly one set. Primary keys dropped and replaced by partial unique indexes: player `(league_id, season, source, scope, player_id, team_id) where team_id is not null` and the same with `opponent_team_id`; team stat `(league_id, season, source, team_id|opponent_team_id)`. Standings indexes `uq_lss_team` / `uq_lss_opponent` recreated with `source` after `season`; spotlight PK becomes `(league_id, season, source, type)`.
  - `public.league_snapshot_seasons(p_league_id uuid) returns table(season text, has_live_play boolean, has_import boolean)`, `stable security definer set search_path = public`; execute revoked from `public, anon, authenticated`, granted to `service_role`. `has_live_play` = any live standings row with W+L+T > 0 or any live player row; `has_import` = any import row in any of the four tables.
  - `type SnapshotSource = 'live' | 'import'` (aggregate.ts).
  - `PlayerSnapshotRow.team_id: string | null`, `opponent_team_id?: string | null`; `PlayerTeamInfo.isOpponentTeam?: boolean` (when true, `combinePlayerStats` writes `team_id: null, opponent_team_id: teamId`).
  - `TeamStatSnapshotRow.team_id: string | null`, `opponent_team_id?: string | null`; `teamStatRow` input gains `isOpponentTeam?: boolean`.
  - `clearLeagueSeasonSnapshots(db, leagueId, season, source: SnapshotSource = 'live')` and `replaceLeagueSeasonSnapshot(db, leagueId, season, snapshot, source: SnapshotSource = 'live')`: deletes filter `.eq('source', source)`; inserted rows get `source`.

- [ ] **Step 1: Write the failing pgTAP test** (`SELECT plan(N)` style as `schedule-atomic-writes.test.sql`): a live and an import standings row for the same league/season/team both insert; two live ones collide (unique violation); a player row with both team ids is refused; `league_snapshot_seasons` returns `has_live_play = false` for a season with only 0-0 live standings and `true` once a live player row exists, and `has_import = true` for an import-only season; `anon` cannot execute it.
- [ ] **Step 2: Write the failing jest tests** in `write.test.ts` with a stub client recording calls: `should delete only live rows by default` (every delete chain includes `eq('source','live')`), `should stamp inserted rows with the source` (rows passed to insert carry `source: 'import'` when called with `'import'`). In `aggregate.test.ts`: `should write an opponent team's player line under opponent_team_id`.
- [ ] **Step 3: Run** `pnpm --filter web test -- league-snapshot` → FAIL.
- [ ] **Step 4: Write the migration** (follow `20260604000001` for the drop-PK-then-nullable order) and update `supabase.ts` by hand to match.
- [ ] **Step 5: Implement** the writer and aggregate changes. Live callers (`recompute.ts`, `scheduled/recompute-scheduled.ts`) keep calling without a source.
- [ ] **Step 6: Run** jest → PASS; `pnpm type-check` → clean. pgTAP runs in CI (`database` job); no local Docker.
- [ ] **Step 7: Commit** `feat(db): mark league snapshot rows live or imported`.

### Task 4: Imported season snapshot builder

**Files:**
- Create: `apps/web/src/lib/league-snapshot/imported/build-imported.ts` (pure)
- Create: `apps/web/src/lib/league-snapshot/imported/rebuild-imported.ts` (reads + writes)
- Test: `apps/web/src/lib/league-snapshot/imported/__tests__/build-imported.test.ts`, `rebuild-imported.test.ts`

**Interfaces:**
- Consumes: `battingStatsFromCounts`, `pitchingStatsFromCounts`, `fieldingStatsFromCounts`, `importedSeasonName` (`@baseball/shared`); `combinePlayerStats`, `standingRow`, `teamStatRow`, `LeagueSeasonSnapshot`, `replaceLeagueSeasonSnapshot(…, 'import')` (Task 3).
- Produces:
  - `interface ImportedPlayerLine { batchId: string; committedAt: string; playerId: string | null; subject: { teamId: string } | { opponentTeamId: string }; playerName: string; gameDate: string | null; gamesPlayed: number; batting: BattingCounts | null; pitching: PitchingCounts | null; fielding: FieldingCounts | null }` (a kind is null when all its columns are null)
  - `interface ImportedTeamLine { batchId: string; committedAt: string; subject: …same; wins: number; losses: number; ties: number; runsFor: number; runsAgainst: number }`
  - `buildImportedSeasonSnapshot(input: { leagueId: string; season: string; statInnings: number; players: ImportedPlayerLine[]; teams: ImportedTeamLine[]; teamInfo: Map<string, { name: string; divisionId: string | null }>; playerInfo: Map<string, { firstName: string; lastName: string; optOut: boolean }> }): LeagueSeasonSnapshot` (map keys are the subject team/opponent id and player id)
  - `rebuildImportedSeasonSnapshot(db: SupabaseClient, leagueId: string, season: string): Promise<void>`: throws with league and season on a read or write error.
  - `listImportedSeasons(db: SupabaseClient, leagueId: string): Promise<string[]>`: distinct `importedSeasonName(season_label, season_year)` over the league's completed batches' rows.

Rules the builder follows (from the spec): only `import_batches.status = 'completed'`; rows whose `importedSeasonName` equals `season`; per (player, subject team, kind), and per team for team records: a season line beats game rows whatever the import order (the newest batch's season lines count, game rows are left out); with no season line, game rows from separate batches add up, one copy per game (the newest batch that has the game counts, with all its rows for it), so two distinct games of 1 and 2 hits total 3; skip `playerId` null; `scope = 'team'` row per (player, team) and one `scope = 'season'` row per player under the team with the latest `gameDate`, else the most PA + outs; standings only for teams with team lines; team stats for every team with player lines (record zeros when no team line); no spotlights; names from `playerInfo`, else split `playerName` on the last space.

- [ ] **Step 1: Write the failing tests** (`build-imported.test.ts`)
  - `should keep only the newest batch per player, team and kind`: batch A (older) and B both have a season line for P on T with 10 hits; result `hits` = 10, not 20.
  - `should add game rows from separate batches of one season`: game g1 (1 hit) in A and g2 (2 hits) in B; result `hits` = 3.
  - `should combine a batting batch and a pitching batch`: A has P's batting, B has P's pitching; P's season row has both `hits` and `era`.
  - `should write team and season scope rows for a player on two teams`: season row's team is the one with the later `gameDate`; two `team` rows.
  - `should put historical team lines under opponent_team_id`.
  - `should skip lines with no player`.
  - `should leave standings empty without team lines but still write team stats`.
  - `should compute ERA per the league's stat innings`: 9 innings, 3 ER over 27 outs → `era` 3.00.
- [ ] **Step 2: Write the failing test** (`rebuild-imported.test.ts`, stub client): `should replace only import rows for the season` (calls `replaceLeagueSeasonSnapshot` with `'import'`) and `should ignore rows of rolled-back batches`.
- [ ] **Step 3: Run** `pnpm --filter web test -- imported` → FAIL.
- [ ] **Step 4: Implement** both files. `rebuild-imported.ts` reads the league's `scoring_settings` for `statInnings` (`statInningsFromSettings`, as `recompute.ts` does), `import_batches` (id, committed_at, status), `historical_player_game_stats` / `historical_team_game_stats` for those batches (filter by season name in code, since the name is derived), `players`, and team names from `teams` / `opponent_teams` plus `league_members.division_id`.
- [ ] **Step 5: Run** → PASS.
- [ ] **Step 6: Commit** `feat(league-snapshot): build imported seasons into the league snapshot`.

### Task 5: Season chooser and loaders

**Files:**
- Create: `apps/web/src/lib/league-home/season-view.ts`
- Modify: `apps/web/src/lib/league-home/load.ts`, `apps/web/src/lib/league-stats/load.ts`, `apps/web/src/lib/league-home/team-load.ts`, `apps/web/src/lib/league-home/league-context.ts` (delete `resolveSeason` once unused)
- Modify: `apps/web/src/lib/services/league-home/load-league-home.ts`, `packages/shared/src/validation/league-home.ts`
- Test: `apps/web/src/lib/league-home/__tests__/season-view.test.ts`, existing `load.test.ts`, `load-scheduled.test.ts`, `team-load.test.ts`, `league-context.test.ts`, `apps/web/src/lib/services/league-home/__tests__/league-home.test.ts`

**Interfaces:**
- Consumes: `league_snapshot_seasons` (Task 3), `compareSeasonNames` (Task 2).
- Produces:
  - `interface SeasonRow { season: string; hasLivePlay: boolean; hasImport: boolean }`
  - `interface SeasonOption { season: string; imported: boolean; current: boolean }` (`imported` = `!hasLivePlay && hasImport`)
  - `interface SeasonView { season: string; source: SnapshotSource; options: SeasonOption[]; notStarted: { latestPlayed: string | null } | null }`
  - `chooseSeasonView(rows: SeasonRow[], currentSeason: string | null, seasonParam?: string): SeasonView` (pure)
  - `loadSeasonView(db, leagueId, currentSeason, seasonParam): Promise<SeasonView>` (RPC + chooser; throws on RPC error with the league id)
  - `LeagueHomeData` ok branch gains `seasonOptions: SeasonOption[]` and `notStarted: SeasonView['notStarted']`; `seasons` stays (`options.map(o => o.season)`). The league stats and team page data gain `seasonOptions` the same way.
  - League home response schema gains optional `importedSeasons: z.array(z.string()).optional()`.

Every snapshot read in the three loaders adds `.eq('source', view.source)`. Team-subject leader rows and team-stat rows use `team_id ?? opponent_team_id` as the id. For an imported season, `load.ts` skips the recent/upcoming and league-games reads (empty lists). For a live season in a league without `schedules_games`, the recent/upcoming `games` queries add `.in('season_id', ids)` where `ids` are the member teams' `seasons` rows with that name; no ids → empty lists.

- [ ] **Step 1: Write the failing tests** (`season-view.test.ts`)
  - `should default to the current season and list it even with no rows`.
  - `should read imported rows when live rows show no play`: rows `[{ season: 'Summer 2009', hasLivePlay: false, hasImport: true }]`, `?season=Summer 2009` → `source: 'import'`, option `imported: true`.
  - `should prefer live rows once the season is played`: both flags true → `source: 'live'`, `imported: false`.
  - `should flag an unplayed current season and point to the newest played one`: current `Fall 2026` (no flags), rows for `Spring 2026` (played) and `Summer 2009` (import) → `notStarted: { latestPlayed: 'Spring 2026' }`.
  - `should keep an unknown requested season with no rows`: `?season=Bogus` → `season: 'Bogus'`, `source: 'live'`, `notStarted: null`, options unchanged.
  - `should sort options newest first by date`.
- [ ] **Step 2: Write the failing loader tests**: in `load.test.ts`, `should filter every snapshot read by the chosen source` and `should limit recent games to the selected season`; in `league-home.test.ts`, `should return importedSeasons for imported options`.
- [ ] **Step 3: Run** `pnpm --filter web test -- league-home league-stats` → FAIL.
- [ ] **Step 4: Implement**, then update the existing loader tests that mocked the `league_standings_snapshot` season read to mock the RPC instead.
- [ ] **Step 5: Run** → PASS; `pnpm type-check` → clean.
- [ ] **Step 6: Commit** `feat(league-home): one date-ordered season list that reads imported seasons`.

### Task 6: Season picker, empty-season note and imported marks

**Files:**
- Create: `apps/web/src/app/l/[slug]/_components/SeasonSelect.tsx` (client)
- Modify: `apps/web/src/app/l/[slug]/_components/Hero.tsx`, `apps/web/src/app/l/[slug]/page.tsx` (`SectionHeading`), `apps/web/src/app/l/[slug]/stats/_components/SeasonSwitcher.tsx` (render `SeasonSelect`), the stats page view that passes `seasons`, `apps/web/src/app/l/[slug]/_components/StandingsTable.tsx` and `LeaderBoard.tsx` (opponent rows unlinked)
- Modify: `apps/mobile/app/(tabs)/more/league/home.tsx:110-125` (append ` (imported)` for names in `home.importedSeasons ?? []`)
- Test: `apps/web/src/app/l/[slug]/_components/__tests__/SeasonSelect.test.tsx`, `Hero.test.tsx`, `stats/__tests__/stats-components.test.tsx`

**Interfaces:**
- Consumes: `SeasonOption`, `notStarted` (Task 5).
- Produces: `SeasonSelect({ action: string; options: SeasonOption[]; active: string; hidden?: Record<string, string>; tone: 'hero' | 'surface' })`: a GET `<form action={action}>` with `<select name="season">`, labels `season + (current ? ' (current)' : '') + (imported ? ' (imported)' : '')`, hidden inputs from `hidden` (the stats page passes `{ tab }`), submits on change, and a `<noscript>` Go button. Renders nothing for fewer than two options.

- [ ] **Step 1: Write the failing tests**
  - `SeasonSelect`: `should label current and imported seasons`; `should carry the tab as a hidden field`; `should render nothing for one season`.
  - `Hero`: `should show the season select instead of pills`.
  - page-level (in `Hero.test.tsx` or a new `page.test.tsx` rendering the sections): `should show the not-started note linking to the latest played season` (exact copy from Global Constraints).
  - `StandingsTable`/`LeaderBoard`: `should render an opponent-team row without a team link`.
- [ ] **Step 2: Run** `pnpm --filter web test -- "l/\[slug\]"` → FAIL.
- [ ] **Step 3: Implement.** Hero renders `SeasonSelect` with `action={`/l/${slug}`}` and `tone="hero"`; `SectionHeading` uses it when the hero is off; the stats page uses `action={`/l/${slug}/stats`}` and `hidden={{ tab }}`. The note renders above the standings when `notStarted` is set. Mobile: the mark only; no other mobile change.
- [ ] **Step 4: Run** web tests and `pnpm --filter mobile test` → PASS; `pnpm --filter web test -- no-raw-colors` → PASS.
- [ ] **Step 5: Commit** `feat(league-home): season select with imported seasons and a not-started note`.

### Task 7: Rebuild imported seasons on commit, undo and cron

**Files:**
- Modify: `apps/web/src/lib/services/historical-import/historical-import.ts` (`commitHistoricalImport` success path before `serviceOk`; `rollbackHistoricalImport` after the RPC succeeds)
- Modify: `apps/web/src/app/api/cron/rebuild-league-snapshots/route.ts`
- Test: `apps/web/src/lib/services/historical-import/__tests__/` (existing commit/rollback test file), `apps/web/src/app/api/cron/rebuild-league-snapshots/__tests__/route.test.ts` (create if absent)

**Interfaces:**
- Consumes: `rebuildImportedSeasonSnapshot`, `listImportedSeasons` (Task 4), `importedSeasonName` (Task 2).

Commit rebuilds `importedSeasonName(input.seasonContext.seasonLabel, input.seasonContext.seasonYear)`. Rollback reads the batch's `mapping.season` (`{ seasonYear, seasonLabel }`), skips the rebuild when it's absent (older batches; the cron covers them). A rebuild error is caught, logged and reported with `reportError('league.snapshot', err, { details: { leagueId, season, batchId } })`, and never changes the service result. The cron, inside each league's `try`, also runs `rebuildImportedSeasonSnapshot` for every `listImportedSeasons` name, counting each in `rebuilt`.

- [ ] **Step 1: Write the failing tests**: `should rebuild the imported season after a commit`; `should still succeed when the rebuild fails`; `should rebuild the season after an undo`; cron `should rebuild every imported season of each league`.
- [ ] **Step 2: Run** `pnpm --filter web test -- historical-import rebuild-league-snapshots` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(import): show imported seasons on the league home after commit and undo`.

### Task 8: Start new season service

**Files:**
- Create: `apps/web/src/lib/services/league-admin/league-seasons.ts`
- Modify: `apps/web/src/lib/services/seasons/team-seasons.ts` (extract `activateTeamSeason(db, teamId, seasonId): Promise<ServiceResult<SeasonWriteResponse>>` and `attachDatedGames(db, teamId, seasonId, startDate, endDate): Promise<number>` as exported, authorization-free cores; the existing services call them after authorizing)
- Test: `apps/web/src/lib/services/league-admin/__tests__/league-seasons.test.ts`, existing team-seasons tests still pass

**Interfaces:**
- Consumes: `startLeagueSeasonInputSchema`, `StartLeagueSeasonResult` (Task 2); `authorizeLeagueStaff(db, actor, leagueId, { requireAdmin: true, allowPlatformAdmin: true })`; `ensureTeamSeason` (`league-games/ensure-team-season.ts`); `recomputeLeagueSnapshot`.
- Produces: `startLeagueSeason(db: SupabaseClient, actorUserId: string, rawInput: unknown): Promise<ServiceResult<StartLeagueSeasonResult>>`.

> Revised after review: activation and the hold check now run in one transaction through `switch_team_active_season` (`switchTeamSeason`, migration `20261209000001`), which every season switch shares; `attachDatedGames` returns `{ count, error }` and runs on every pass.

Per active member platform team: `ensureTeamSeason(db, teamId, name, startDate)`, then `attachDatedGames` when the season was just created (compare with a lookup before, or have the core return whether it created). Then, unless the team is an active member of another league whose `current_season` equals the team's currently active season's name (→ `notSwitched`), `activateTeamSeason`. A per-team error goes to `failed` and the loop continues. Then update `leagues.current_season = name` (an error here returns `failed`), then `recomputeLeagueSnapshot(db, leagueId, name)` (error reported, not returned).

- [ ] **Step 1: Write the failing tests** (stub client in the style of `league-teams.test.ts`)
  - `should refuse a league manager` (forbidden) and `should admit a platform admin`.
  - `should create and activate the season on every member team and set the league's current season`.
  - `should be idempotent when run again for the same season`: existing season → no insert, activation only.
  - `should leave a team in another league's current season and report it`: `notSwitched: [{ teamName, otherLeagueName }]`.
  - `should report a failed team and still set the current season`.
  - `should skip opponent-team members`.
- [ ] **Step 2: Run** `pnpm --filter web test -- league-seasons team-seasons` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(league-admin): start a new league season across its teams`.

### Task 9: Season card on league admin and platform admin pages

**Files:**
- Create: `apps/web/src/app/(app)/league/admin/LeagueSeasonCard.tsx` (client)
- Modify: `apps/web/src/app/(app)/league/admin/actions.ts` (add `startLeagueSeasonAction(leagueId: string, term: SeasonTerm, year: number): Promise<{ error: string } | { result: StartLeagueSeasonResult }>`, revalidating `/league/admin` and `/l/[slug]`)
- Modify: `apps/web/src/app/(app)/league/admin/page.tsx` (select `current_season`; render the card above Home Page), `apps/web/src/app/(app)/admin/organizations/[organizationId]/leagues/[leagueId]/page.tsx` (render the card; revalidate that path too)
- Test: `apps/web/src/app/(app)/league/admin/__tests__/LeagueSeasonCard.test.tsx`

**Interfaces:**
- Consumes: `startLeagueSeason` (Task 8), `compareSeasonNames`, `SEASON_TERMS`, `seasonFor`.
- Produces: `LeagueSeasonCard({ leagueId: string; currentSeason: string | null; canEdit: boolean })`.

Default pick: the term after the current season's (Spring→Summer→Fall→Winter→next year's Spring); no parseable current season → the current calendar term. Confirm with `window.confirm` using the copy in Global Constraints (earlier-season copy first when `compareSeasonNames(name, current) > 0`). After success, list `notSwitched` and `failed` teams under the card; a "Try again" re-submits the same season.

- [ ] **Step 1: Write the failing tests**: `should default to the term after the current season` (Fall 2026 → Winter 2026; Winter 2026 → Spring 2027); `should ask before starting an earlier season`; `should show teams that were not switched or failed`; `should be read-only when the viewer can't edit`.
- [ ] **Step 2: Run** `pnpm --filter web test -- LeagueSeasonCard` → FAIL.
- [ ] **Step 3: Implement** the card, action and both page placements.
- [ ] **Step 4: Run** → PASS; `pnpm lint` and `pnpm type-check` → clean.
- [ ] **Step 5: Commit** `feat(league-admin): Season card to start a new season`.

### Task 10: Docs and final checks

**Files:**
- Modify: `CLAUDE.md`: Database list (migration `20261209000000`: apply before deploy, then run the cron rebuild once so committed imports appear); glossary entries **LeagueSeason** (Start new season, `startLeagueSeason`, teams-in-another-league rule, Winter) and **SnapshotSource** (`source` live/import, played-wins, `league_snapshot_seasons`); amend **HistoricalImport** ("Nothing reads the historical tables yet" → the league home, stats and team pages show imported seasons through the snapshot) and **TeamStatPage** (no page for historical teams).

- [ ] **Step 1: Edit CLAUDE.md** as above.
- [ ] **Step 2: Run** `pnpm test`, `pnpm type-check`, `pnpm lint` → all pass.
- [ ] **Step 3: Run CodeRabbit** `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md` and fix what's real.
- [ ] **Step 4: Commit** `docs: league seasons and imported snapshot rows`.
