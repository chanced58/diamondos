# League Player Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "back of the baseball card" page per player at `/l/[slug]/player/[playerId]`, with every season the player has in every league, gated by a per-league "players may be minors" setting.

**Architecture:** The three league snapshot builders write extra counting stats into `league_player_stat_snapshot.stats`; the live builder for team-created games starts crediting each game to the team that played it. A service-role loader reads the player's snapshot rows across leagues (joined by account), keeps the source each league's pages show, filters by visibility, minors rule and opt-out, and pure helpers turn them into batting and pitching tables with Total and Career rows.

**Tech Stack:** Next.js 14 App Router (server components), Supabase (Postgres, service-role client), TypeScript, zod, jest, pgTAP.

**Spec:** `docs/superpowers/specs/2026-12-06-league-player-page-design.md`

## Global Constraints

- New snapshot keys are **omitted** when a source lacks them, never written as 0; existing keys keep today's always-written behaviour.
- Imported extra counts: a key is written for a scope's group only when **every** line in the group has it.
- Backfill `leagues.players_may_be_minors`: `false` when `level = 'adult_recreation'` or `league_type = 'adult'`; `true` for every other level and for null. Column default `true`, `NOT NULL`.
- Who sees a minors league's player pages: platform admin, active `league_staff` seat (organization admins hold derived seats), or active `team_members` row on a team with an active `league_members` row in that league.
- Public (signed-out) viewer: rows with `public_opt_out` dropped; the account join is dropped when any row of the joined set has `public_opt_out`.
- A player id with no rows in the page league → 404.
- Career ERA = ER × N / IP with N = the page league's StatInnings; footnote text exactly: `Career ERA is per {N} innings; season ERAs use each league's setting.` when shown leagues differ.
- Missing count on a row → `—` (U+2014); a career cell with any counted row lacking an input → `—`.
- Rows oldest first: reverse of `compareSeasonNames`, then league name, then team name.
- `/l/[slug]/**` is always Light; no `dark:` variants, no raw hex, themed classes only.
- Never `players.email` matching; account join only by non-null `players.user_id`.
- Conventional Commits; every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Migration must be applied to prod (after asking the user to confirm the target) before the branch merges.

## Review Focus

1. **A player with a pitching line but no batting line** (pitcher who never bats) — batting table omits them; pitching table shows; career batting row absent. Test in Task 8.
2. **Season names without a recognizable year/term** (imported label "Legends") mixed with "Spring 2025" — sort must not throw and must be stable. Test in Task 8.
3. **An unrebuilt league** (rows without the new keys) alongside rebuilt ones — row cells `—`, career cells needing those keys `—`, rates on the row still the stored ones. Test in Task 8.
4. **A player traded mid-season in a team-created-games league whose second team's games come first in event order** — season row goes to the team of the *latest game by `scheduled_at`*, not the last event read. Test in Task 4.
5. **A minors league whose player is joined by account to a public league** viewed by a non-member signed-in user from the public league's slug — the minors league's rows are silently omitted, page still renders. Test in Task 9.

---

### Task 1: Stolen bases in batting stats

**Files:**
- Modify: `packages/shared/src/types/batting.ts` (add optional field)
- Modify: `packages/shared/src/utils/batting-stats.ts:53` (`makeEmptyStats`) and `:793` (STOLEN_BASE branch)
- Modify: `packages/shared/src/utils/league-game-result.ts:215` (`lineToBattingStats`), `:286` (`mergeBattingStats`)
- Modify: `packages/shared/src/utils/historical-stats.ts:42` (`battingStatsFromCounts`)
- Test: `packages/shared/src/utils/__tests__/batting-stats.test.ts`, `league-game-result.test.ts`, `historical-stats.test.ts`

**Interfaces:**
- Produces: `BattingStats.stolenBases?: number` — set to a number by `deriveBattingStats` (0 start), `lineToBattingStats` (`line.sb`), `battingStatsFromCounts` (sum of `sb`, `undefined` when no row has `sb`); `mergeBattingStats` sums when both defined, else `undefined`.

- [ ] **Step 1: Write failing tests**
  - `batting-stats.test.ts`: `"should credit a stolen base to the runner"` — events: a single by batter A, then `stolen_base` `{ runnerId: A, fromBase: 1, toBase: 2 }`; expect `stats.get(A)!.stolenBases === 1`; a second batter with no steals has `stolenBases === 0`.
  - `league-game-result.test.ts`: `"should carry stolen bases from hand-entered lines"` — two lines for one player with `sb: 2` and `sb: 1` → `manualLinesToBattingStats(...).get(id)!.stolenBases === 3`.
  - `league-game-result.test.ts`: `"should leave stolen bases unset when merging with a line that has none"` — `mergeBattingStats({...a, stolenBases: 2}, {...b, stolenBases: undefined}).stolenBases === undefined`.
  - `historical-stats.test.ts`: `"should sum sb into stolenBases"` (rows `{sb:1}`,`{sb:2}` → 3) and `"should leave stolenBases undefined when no row has sb"`.
- [ ] **Step 2: Run to verify they fail** — `pnpm --filter @baseball/shared test -- batting-stats league-game-result historical-stats` → FAIL (property undefined / 0 mismatch).
- [ ] **Step 3: Implement.** Optional field keeps every other `BattingStats` literal compiling. In the STOLEN_BASE branch, increment `getStats(runnerId).stolenBases` only when the runner is not an opponent runner (`payload.isOpponentRunner !== true`) — `getStats` already routes excluded guests to a sink.
- [ ] **Step 4: Run tests** — same command → PASS; then `pnpm --filter @baseball/shared type-check` → no errors.
- [ ] **Step 5: Commit** — `feat(stats): count stolen bases in batting lines`

---

### Task 2: Wider snapshot stat lines

**Files:**
- Modify: `apps/web/src/lib/league-snapshot/aggregate.ts:24-109`
- Test: `apps/web/src/lib/league-snapshot/__tests__/aggregate.test.ts`

**Interfaces:**
- Consumes: `BattingStats.stolenBases` (Task 1).
- Produces:
  ```ts
  export const SNAPSHOT_COUNT_KEYS = [
    'battingGames','atBats','strikeoutsB','hitByPitch','sacrificeFlies','sacrificeHits','stolenBases',
    'pitchingGames','gamesStarted','wins','losses','saves','hitsAllowed','runsAllowed','earnedRunsAllowed',
    'walksAllowed','homeRunsAllowed',
  ] as const;
  export type SnapshotCountKey = (typeof SNAPSHOT_COUNT_KEYS)[number];
  export type SnapshotCounts = Partial<Record<SnapshotCountKey, number>>;
  // CombineInput gains:
  counts?: ReadonlyMap<string, SnapshotCounts>; // per player id; when given for a player, replaces the derived count keys
  ```

- [ ] **Step 1: Write failing tests** in `aggregate.test.ts`:
  - `"should write batting counts from the batting line"` — batting line with `gamesAppeared 3, atBats 10, strikeouts 2, hitByPitch 1, sacrificeFlies 1, sacrificeHits 0, stolenBases 4` → `stats` has `battingGames 3, atBats 10, strikeoutsB 2, hitByPitch 1, sacrificeFlies 1, sacrificeHits 0, stolenBases 4`.
  - `"should write pitching counts from the pitching line"` — `gamesAppeared 2, hitsAllowed 5, runsAllowed 3, earnedRunsAllowed 2, walksAllowed 1` → `pitchingGames 2, hitsAllowed 5, runsAllowed 3, earnedRunsAllowed 2, walksAllowed 1`; `'wins' in stats === false`, `'homeRunsAllowed' in stats === false`.
  - `"should omit batting count keys for a pitcher with no batting line"` — `'atBats' in stats === false`; existing `avg === 0` still present.
  - `"should omit stolenBases when the batting line has none"`.
  - `"should take count keys only from the counts map when one is given"` — counts `{ atBats: 7, wins: 2 }` with a batting line `atBats 10` → `atBats 7, wins 2`, `'strikeoutsB' in stats === false`.
- [ ] **Step 2: Run** — `pnpm --filter web test -- league-snapshot/__tests__/aggregate` → FAIL.
- [ ] **Step 3: Implement** `countsFromLines(b?: Partial<BattingStats>, p?: Partial<PitchingStats>): SnapshotCounts` (not exported) and spread `input.counts?.get(id) ?? countsFromLines(b, p)` into `stats`; drop keys whose value is `undefined`. `stats` stays `Record<string, number>`.
- [ ] **Step 4: Run** — same → PASS.
- [ ] **Step 5: Commit** — `feat(league-snapshot): store counting stats on player lines`

---

### Task 3: Imported builder writes import counts

**Files:**
- Modify: `apps/web/src/lib/league-snapshot/imported/build-imported.ts:143-240` (`statsFor`, `rowsFor`)
- Test: `apps/web/src/lib/league-snapshot/imported/__tests__/build-imported.test.ts`

**Interfaces:**
- Consumes: `CombineInput.counts`, `SnapshotCounts` (Task 2).
- Produces: `export function importedCounts(lines: { batting: ImportedPlayerLine[]; pitching: ImportedPlayerLine[] }): SnapshotCounts` (pure, exported for test).

Mapping (key written only if **every** line of that kind has the source field; games keys use the summed `gamesPlayed`):

| Key | Source |
|---|---|
| `battingGames` | Σ batting `gamesPlayed` (always, when any batting line) |
| `atBats`/`strikeoutsB`/`hitByPitch`/`sacrificeFlies`/`sacrificeHits`/`stolenBases` | `ab`/`so`/`hbp`/`sf`/`sh`/`sb` |
| `pitchingGames` | Σ `g` when every pitching line has `g`, else Σ pitching `gamesPlayed` |
| `gamesStarted`/`wins`/`losses`/`saves` | `gs`/`w`/`l`/`sv` |
| `hitsAllowed`/`runsAllowed`/`earnedRunsAllowed`/`walksAllowed`/`homeRunsAllowed` | `h`/`r`/`er`/`bb`/`hr` |

- [ ] **Step 1: Write failing tests:**
  - `"should write wins only when every pitching line has them"` — two pitching lines `{w:2}` and `{}` → `'wins' in importedCounts(...) === false`; both `{w:2},{w:1}` → `wins 3`.
  - `"should use games played for pitchingGames when a line lacks g"`.
  - `"should write import counts on team and season rows"` — through `buildImportedSeasonSnapshot`: a player with batting lines on two teams (`sb` on both) → each `scope:'team'` row has its own `stolenBases`, the `scope:'season'` row the sum.
- [ ] **Step 2: Run** — `pnpm --filter web test -- imported/__tests__/build-imported` → FAIL.
- [ ] **Step 3: Implement** — `rowsFor` passes `counts: new Map([[id, importedCounts(merged lines of group)]])`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(league-snapshot): carry imported counts onto snapshot lines`

---

### Task 4: Credit live games to the team that played them

**Files:**
- Create: `apps/web/src/lib/league-snapshot/team-games.ts` (pure builder)
- Modify: `apps/web/src/lib/league-snapshot/recompute.ts:73-257` (`recomputeTeamGameSnapshot` loads inputs, calls the pure builder, writes)
- Test: `apps/web/src/lib/league-snapshot/__tests__/team-games.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface TeamGameLeagueInputs {
    memberTeamIds: string[];          // active platform members
    opponentTeamIds: string[];        // active opponent-team members
    divisionOf: Map<string, string | null>;
    teamNames: Map<string, string>;
    opponentNames: Map<string, string>;
    games: TeamGameRow[];             // completed, non-tournament, of member teams, oldest first by scheduled_at
    events: GameEvent[];              // filtered (reset/reverted) events of those games
    lineupsByGameId: Map<string, BattingLineupContext>;
    players: { id: string; firstName: string; lastName: string }[]; // every `players` row whose id appears in the events
    optOut: Map<string, boolean>;
  }
  export type TeamGameRow = { id: string; team_id: string; opponent_team_id: string | null; home_score: number | null; away_score: number | null; location_type: string; neutral_home_team: string | null; status: string; scheduled_at: string };
  export function buildTeamGameSnapshot(inputs: TeamGameLeagueInputs, leagueId: string, season: string, statInnings: number): LeagueSeasonSnapshot;
  ```
- Consumes: `combinePlayerStats`, `standingRow`, `teamStatRow`, `spotlightRows`, `computeStandings`, `computeOpponentStandings`, `computeStreaks` (existing), `mergeBattingStats`, `mergePitchingStats` (`@baseball/shared`).

Algorithm: group `events` by `games.team_id` of their game; per team T run `deriveBattingStats` / `derivePitchingStats` over T's events (same lineup map, same `players`), keep only ids in `players` (real players; opponent ids aren't `players` rows) → `scope:'team'` rows with `teamOf = T`. Season lines = per-player merge across teams; season row's team = team of the player's latest game by `scheduled_at` (ties: later `id` in `games` order). Team stats for T use T's own per-team lines. Standings, streaks and spotlights unchanged.

Load changes in `recomputeTeamGameSnapshot`: drop the `players … .in('team_id', teamIds)` read. After events and lineups are loaded, candidate ids = keys of `deriveBattingStats(events, [], lineupsByGameId)` ∪ keys of `derivePitchingStats(events, [], statInnings)` (the reducers credit ids without a name list); read `players` (`id, first_name, last_name`) for those ids with `inChunks` (`@/lib/services/chunked-in`) and pass them as `players`. Ids with no `players` row (opponent players, stubs) get no row. A guest from another team is credited to the team he played for.

- [ ] **Step 1: Write failing tests** (fixtures: two member teams A, B; minimal `pitch`/`hit`/`out` events as other reducer tests build them):
  - `"should give a traded player one team row per team and a season row under the team of his latest game"` — P bats for A in game 1 (Apr 1) and for B in game 2 (Apr 8) → team rows A (1 game) and B (1 game); season row `team_id === B`, `battingGames === 2`.
  - `"should place the season row by the latest game date, not event order"` — events of the Apr 8 game listed first → season row still B.
  - `"should keep a released player's games"` — P absent from any current roster (inputs only carry `players` by id) → rows present.
  - `"should compute team batting from the team's own games"` — team A's `teamStats` hits include P's game-1 hits, team B's don't.
  - `"should not credit opponent batters"` — an opponent_player id in A's events (not in `players`) → no row.
- [ ] **Step 2: Run** — `pnpm --filter web test -- league-snapshot/__tests__/team-games` → FAIL (module missing).
- [ ] **Step 3: Implement** `team-games.ts`; rewire `recomputeTeamGameSnapshot` to load `TeamGameLeagueInputs` and call `replaceLeagueSeasonSnapshot(db, leagueId, season, buildTeamGameSnapshot(...))`. Keep the `teamIds.length === 0` early clear.
- [ ] **Step 4: Run** — `pnpm --filter web test -- league-snapshot cron/rebuild-league-snapshots league-games/__tests__/refresh games/__tests__/finalize` → PASS (update mocks in these suites only where they stub the old `players.in('team_id')` read).
- [ ] **Step 5: Commit** — `fix(league-snapshot): credit team-created games to the team that played them`

---

### Task 5: `players_may_be_minors` column

**Files:**
- Create: `supabase/migrations/20261211000000_league_players_may_be_minors.sql`
- Modify: `packages/database/src/types/supabase.ts` (`leagues` Row/Insert/Update: `players_may_be_minors: boolean` / `?: boolean`)
- Create: `supabase/tests/database/league-players-may-be-minors.test.sql`

Migration body: `alter table public.leagues add column players_may_be_minors boolean;` → `update … set players_may_be_minors = not (coalesce(level,'') = 'adult_recreation' or coalesce(league_type,'') = 'adult');` → `alter … set default true, set not null;` plus `comment on column`.

- [ ] **Step 1: Write pgTAP test** (`plan(3)`): `col_not_null('public','leagues','players_may_be_minors')`, `col_default_is(..., 'true')`, and an insert of a league without the column reads back `true`. Wrap in `BEGIN; … ROLLBACK;` like neighbouring tests.
- [ ] **Step 2: Run** — CI's `database` job runs it (no local Docker per project memory); locally confirm SQL parses by reading. Expected in CI: `ok 1..3`.
- [ ] **Step 3: Write migration and types.**
- [ ] **Step 4: Run** `pnpm type-check` → no errors.
- [ ] **Step 5: Commit** — `feat(db): add leagues.players_may_be_minors`

---

### Task 6: Minors switch in setup and league admin

**Files:**
- Modify: `packages/shared/src/validation/league.ts:38` (`leagueSetupStep1Schema` + new schema)
- Modify: `apps/web/src/app/(app)/league/setup/league-setup-wizard.tsx`, `apps/web/src/app/(app)/league/setup/actions.ts` (`SetupInput`, update payload)
- Create: `apps/web/src/lib/services/league-admin/league-minors.ts`
- Modify: `apps/web/src/app/(app)/league/admin/actions.ts`, `LeagueAdminClient.tsx:397-455`, `page.tsx`, `apps/web/src/app/(app)/admin/organizations/[organizationId]/leagues/[leagueId]/page.tsx`
- Test: `apps/web/src/lib/services/league-admin/__tests__/league-minors.test.ts`, `packages/shared/src/validation/__tests__/` (existing league schema test file, or new `league-setup.test.ts`), `apps/web/src/lib/league-setup/__tests__/minors-default.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // @baseball/shared
  leagueSetupStep1Schema: + playersMayBeMinors: z.boolean()
  export const setLeaguePlayersMayBeMinorsSchema = z.object({ leagueId: z.string().uuid(), playersMayBeMinors: z.boolean() });
  // apps/web/src/lib/league-setup/minors-default.ts
  export function defaultPlayersMayBeMinors(leagueType: string, level: string): boolean; // false for leagueType 'adult' or level 'adult_recreation'
  // service
  export async function setLeaguePlayersMayBeMinors(db: SupabaseClient, actorUserId: string, input: unknown): Promise<ServiceResult<{ playersMayBeMinors: boolean }>>;
  // action
  export async function setLeaguePlayersMayBeMinorsAction(leagueId: string, playersMayBeMinors: boolean): Promise<string | null>;
  // LeagueAdminClient prop
  playersMayBeMinors?: boolean;
  ```
- Service: validate with the schema (`invalid`), `authorizeLeagueStaff(db, actor, leagueId, { requireAdmin: true, allowPlatformAdmin: true })`, update `leagues`, `failed` on DB error (logged with league id).

- [ ] **Step 1: Write failing tests:**
  - `defaultPlayersMayBeMinors('adult','high_school') === false`, `('recreational','adult_recreation') === false`, `('travel','youth') === true`, `('college','college') === true`.
  - Service: `"should refuse a league manager"` → `forbidden`; `"should save for a league admin"` → update called with `{ players_may_be_minors: false }`, `ok`; `"should save for a platform admin"`; `"should reject a non-boolean"` → `invalid`.
- [ ] **Step 2: Run** — `pnpm --filter web test -- league-minors minors-default` → FAIL.
- [ ] **Step 3: Implement.** Wizard step 1: checkbox labelled `Some players may be under 18`, help text `Player pages are then visible only to people in the league.`; state initialised from `defaultPlayersMayBeMinors` and re-derived on type/level change until the admin touches the checkbox (`touched` flag). Action writes `players_may_be_minors`. League Details card: a second switch below "League schedules games" with the same label/help, enabled for `isAdmin`, calling the action and `router.refresh()`; on error show the existing error banner. Both pages select `players_may_be_minors` and pass it.
- [ ] **Step 4: Run** — same tests → PASS; `pnpm --filter web test -- league/admin league/setup` → PASS.
- [ ] **Step 5: Commit** — `feat(league): players-may-be-minors setting in setup and league admin`

---

### Task 7: Who may see a league's player pages

**Files:**
- Create: `apps/web/src/lib/league-home/player-access.ts` (`server-only`)
- Test: `apps/web/src/lib/league-home/__tests__/player-access.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export async function leaguesUserBelongsTo(db: SupabaseClient, userId: string, leagueIds: string[]): Promise<Set<string>>; // includes all ids for a platform admin
  ```
  Reads: `isPlatformAdmin` (`lib/auth/platform-admin-landing.ts`); `league_staff` (`user_id`, `is_active`, `league_id in`); `team_members` active for user → their `team_id`s → `league_members` (`is_active`, `team_id in`, `league_id in`). Throws `Error` with user id on a read error (the loader logs and fails like other snapshot reads).

- [ ] **Step 1: Write failing tests** with a chainable mock client (pattern from `team-load.test.ts`): staff seat → included; org-granted seat (same table) → included; team member of an active member team → included; team member whose membership row `is_active=false` → excluded; inactive `league_members` → excluded; outsider → empty; platform admin → every id.
- [ ] **Step 2: Run** — `pnpm --filter web test -- player-access` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(league-home): league membership check for player pages`

---

### Task 8: Player card tables (pure)

**Files:**
- Modify: `apps/web/src/lib/league-home/season-view.ts` (export `seasonSource`, used by `chooseSeasonView`)
- Create: `apps/web/src/lib/league-home/player-page.ts`
- Create: `apps/web/src/lib/league-home/player-href.ts`
- Test: `apps/web/src/lib/league-home/__tests__/player-page.test.ts`, `season-view.test.ts` (one case)

**Interfaces:**
- Produces:
  ```ts
  // season-view.ts
  export function seasonSource(row: SeasonRow | undefined): SnapshotSource; // import iff row && !hasLivePlay && hasImport
  // player-href.ts (no server-only)
  export function playerHref(slug: string, playerId: string): string | null; // null for PLACEHOLDER_PREFIX ids
  // player-page.ts
  export interface PlayerLine { league_id: string; season: string; source: SnapshotSource; scope: SnapshotScope; player_id: string; team_id: string | null; opponent_team_id: string | null; team_name: string; first_name: string; last_name: string; public_opt_out: boolean; stats: unknown; plate_appearances: number; innings_pitched_outs: number }
  export interface PlayerPageLeague { id: string; slug: string; name: string; statInnings: number; seasons: SeasonRow[] }
  export interface CardColumn { key: string; label: string }
  export interface CardRow { kind: 'season' | 'total' | 'career'; season: string | null; league: { name: string; href: string } | null; team: { name: string; href: string | null } | null; cells: Record<string, string> }
  export interface CardTable { columns: CardColumn[]; rows: CardRow[] }
  export interface PlayerCard { batting: CardTable | null; pitching: CardTable | null; eraFootnote: string | null; showLeagueColumn: boolean }
  export function shownLines(lines: PlayerLine[], leagues: Map<string, PlayerPageLeague>): PlayerLine[]; // source filter only
  export function buildPlayerCard(lines: PlayerLine[], leagues: Map<string, PlayerPageLeague>, pageLeagueId: string): PlayerCard;
  ```
- Columns (keys → labels): batting `g G, pa PA, ab AB, r R, h H, 2b 2B, 3b 3B, hr HR, rbi RBI, bb BB, so SO, sb SB, avg AVG, obp OBP, slg SLG, ops OPS`; pitching `g G, gs GS, w W, l L, sv SV, ip IP, h H, r R, er ER, bb BB, so SO, hr HR, era ERA, whip WHIP`. Optional: `sb` (batting); `gs, w, l, sv, hr` (pitching) — included only when some shown row's stats has the source key.
- Sources per cell: batting `g←battingGames, pa←plate_appearances, ab←atBats, r←runs, h←hits, 2b←doubles, 3b←triples, hr←homeRuns, rbi←rbi, bb←walks, so←strikeoutsB, sb←stolenBases, avg/obp/slg/ops←stored`; pitching `g←pitchingGames, gs←gamesStarted, w←wins, l←losses, sv←saves, ip←innings_pitched_outs (format 'ip'), h←hitsAllowed, r←runsAllowed, er←earnedRunsAllowed, bb←walksAllowed, so←strikeoutsP, hr←homeRunsAllowed, era/whip←stored`. Format via `formatStat` (`avg3` for AVG/OBP/SLG/OPS, `ratio2` for ERA/WHIP, `int` for counts).
- Rows: season rows from `scope:'team'`; per `(league, season)` with ≥2 team rows, a `total` row from that season's `scope:'season'` row, placed after them; `career` last. Batting includes a season when `plate_appearances > 0`; pitching when `innings_pitched_outs > 0`. Team href `teamHref(league.slug, team_id, season)` when `team_id`, else null. League cell `{ name, href: '/l/' + slug }`.
- Career: counts summed from each `(league, season)` once (its `season` row); rates from sums: AVG H/AB, OBP (H+BB+HBP)/(AB+BB+HBP+SF), SLG (H+2B+2·3B+3·HR)/AB, OPS OBP+SLG, WHIP (BB+H)/(outs/3), ERA ER·N·3/outs with N = page league's `statInnings`; a zero denominator → `—`.

- [ ] **Step 1: Write failing tests** (`player-page.test.ts`), one `it` each:
  - `"should keep the imported line of a season the league never played live"` / `"should keep the live line once a season was played"`.
  - `"should list seasons oldest first across leagues"` — `Spring 2024` (L1), `Fall 2023` (L2), `Spring 2025` (L1) → order 2023, 2024, 2025.
  - `"should not throw on season names without a year"` — `Legends` with `Spring 2025`; both present, deterministic order.
  - `"should add a Total row for a season with two teams and count it once in the career"` — team rows H 3 and H 2, season row H 5 → total `h '5'`, career `h '5'`.
  - `"should compute career AVG from summed hits and at-bats"` — seasons (H 10, AB 40) and (H 20, AB 40) → career AVG `.375`.
  - `"should show a dash for a missing count and a dash in career cells that need it"` — one row without `atBats` → row `ab '—'`, career `ab '—'`, career `avg '—'`, career `h` still numeric.
  - `"should use the page league's innings for career ERA and add a footnote when leagues differ"` — L1 N=7, L2 N=9; career ER 7 over 63 outs (21 IP) → `era '2.33'` from page league L1; footnote `Career ERA is per 7 innings; season ERAs use each league's setting.`; same-N case → `eraFootnote === null`.
  - `"should show wins only when some season has them"` — no row with `wins` → no `w` column; one row with it → column present, other rows `'—'`.
  - `"should leave a pitcher who never batted out of the batting table"` — only pitching data → `batting === null`.
  - `"should show the league column only for players in more than one league"`.
  - `"should link historical teams nowhere"` — `team_id null`, `opponent_team_id` set → `team.href === null`.
  - `playerHref`: `"should return null for placeholder ids"`.
  - `season-view.test.ts`: `"seasonSource should read import only for an unplayed imported season"`.
- [ ] **Step 2: Run** — `pnpm --filter web test -- league-home/__tests__/player-page season-view` → FAIL.
- [ ] **Step 3: Implement.** Sort key: `compareSeasonNames(b, a)` (reversed), then league name, then team name, via `localeCompare` with the fixed `en` collator.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(league-home): build player card tables from snapshot lines`

---

### Task 9: Player page loader

**Files:**
- Create: `apps/web/src/lib/league-home/player-load.ts` (`server-only`)
- Test: `apps/web/src/lib/league-home/__tests__/player-load.test.ts`

**Interfaces:**
- Consumes: `leaguesUserBelongsTo` (Task 7), `shownLines`, `buildPlayerCard`, `PlayerLine`, `PlayerPageLeague` (Task 8), `resolveVisibility` (`./load`), `statInningsFromSettings` (`@/lib/stats/stat-innings`), `league_snapshot_seasons` RPC, `mergeWithThemeDefaults`, `memberDisplayName` / `publicDisplayName`.
- Produces:
  ```ts
  export type PlayerPageData =
    | { notFound: true }
    | { blocked: 'sign_in' | 'members_only'; league: { name: string }; slug: string }
    | { ok: true; slug: string; league: { id: string; name: string }; theme: ReturnType<typeof mergeWithThemeDefaults>;
        player: { name: string; currentTeam: { name: string; href: string | null } | null } } & PlayerCard;
  export async function getPlayerPageData(slug: string, playerId: string, viewerUserId: string | null): Promise<PlayerPageData>;
  export async function getPlayerMeta(slug: string, playerId: string): Promise<{ leagueName: string; publicName: string; private: boolean } | null>; // private = signed_in or minors
  ```
Steps of `getPlayerPageData` exactly as spec §4 (1–7): `blocked:'sign_in'` for a `signed_in` league or a minors league with no viewer; `'members_only'` for a minors league the viewer doesn't belong to; 404 when the page league has no row for `playerId` (checked before the join, and again after filtering). Snapshot reads paged (`order('league_id').order('season').order('scope').order('team_id')`, pages of 1000). Player name from the page league's newest season row (signed-in `memberDisplayName`, else `publicDisplayName`); `currentTeam` from the page league's newest season's `season` row. Errors: log `[player-page] … league=… player=…` and throw `Failed to load player. Please try again.`

- [ ] **Step 1: Write failing tests** (mock client as in `team-load.test.ts`, `mock-snapshot-seasons.ts` for the RPC):
  - `"should 404 a player with no line in this league"`.
  - `"should ask a signed-out viewer to sign in for a minors league"` / `"should tell a non-member the page is for league members"`.
  - `"should pull in a record linked to the same account from another league"`.
  - `"should leave out another league's seasons when it is minors and the viewer is not in it"` (Review Focus 5) — page renders with the public league's rows only.
  - `"should drop the account join for the public when any record opted out"`.
  - `"should 404 for the public when every line in this league opted out"`.
- [ ] **Step 2: Run** — `pnpm --filter web test -- player-load` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(league-home): load a player's lines across leagues`

---

### Task 10: The page and links into it

**Files:**
- Create: `apps/web/src/app/l/[slug]/player/[playerId]/page.tsx`, `_components/PlayerCardTable.tsx`, `_components/PlayerHeader.tsx`
- Modify: `apps/web/src/app/l/[slug]/_components/LeaderBoard.tsx:80-86`, `Spotlights.tsx:21,47`, `apps/web/src/app/l/[slug]/stats/_components/PlayerStatsTable.tsx:134`, `apps/web/src/app/l/[slug]/team/[teamId]/_components/SortablePlayerTable.tsx:78`, `TeamBattingTable.tsx`, `TeamPitchingTable.tsx`, `team/[teamId]/page.tsx` (pass `slug`)
- Test: `apps/web/src/app/l/[slug]/player/__tests__/player-page.test.tsx`, `apps/web/src/app/l/[slug]/_components/__tests__/LeadersSection.test.tsx`, `stats/__tests__/stats-components.test.tsx`, new `team/[teamId]/__tests__/sortable-player-table.test.tsx`

**Interfaces:**
- Consumes: `getPlayerPageData`, `getPlayerMeta` (Task 9), `playerHref` (Task 8), `CardTable` (Task 8).
- `SortablePlayerTable` and the two team tables gain `slug: string`.

Page mirrors `team/[teamId]/page.tsx`: `dynamic = 'force-dynamic'`; `generateMetadata` → title `{publicName} — {leagueName}`, `robots noindex,nofollow` when `private`; `blocked:'sign_in'` → the team page's sign-in block with message `Player pages in this league are visible to signed-in members.` (signed_in-only leagues keep the team page's `This league is visible to signed-in users only.`) and `redirectTo` = `playerHref`; `blocked:'members_only'` → `Player pages in this league are visible to its members.` with a link back to `/l/{slug}`. Body: breadcrumb `← {league name}`, header (name, current team link), `Batting` and `Pitching` sections each a `PlayerCardTable` (horizontally scrollable on phones, sticky first column, Total and Career rows bold, Career row top-bordered), footnote under Pitching when set.

Links: LeaderBoard player rows (`r.teamName !== undefined`) wrap the name in `<a href={playerHref(slug, r.id)}>` (plain span when `null`); PlayerStatsTable name cell likewise; SortablePlayerTable name cell links unless `p.optedOut`; Spotlights `subjectHref = isPlayer ? playerHref(slug, s.subject_id) : teamHref(...)`.

- [ ] **Step 1: Write failing tests:**
  - Page: renders batting and pitching headings, a Career row, the footnote when given; renders the members-only message for `blocked:'members_only'`.
  - LeaderBoard: `"should link a player name to the player page"` (`href === '/l/test/player/p1'`) and a team row still links to the team page.
  - PlayerStatsTable: player name links to `/l/test/player/{id}`.
  - SortablePlayerTable: opted-out row's name is not a link; others are.
- [ ] **Step 2: Run** — `pnpm --filter web test -- 'l/\[slug\]'` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; `pnpm --filter web test -- no-raw-colors themed-paths` → PASS.
- [ ] **Step 5: Commit** — `feat(league): public player stat pages`

---

### Task 11: Docs, full verification, review

**Files:**
- Modify: `CLAUDE.md` (glossary + Database)

- [ ] **Step 1: CLAUDE.md.** Add glossary rows **LeaguePlayerPage** (route, loader/helpers paths, account join rule, per-league source choice, minors/visibility/opt-out filtering, career ERA rule, links from leaders/stats/team/spotlights, web only) and **PlayersMayBeMinors** (column, backfill rule, wizard default `defaultPlayersMayBeMinors`, service `setLeaguePlayersMayBeMinors`, `leaguesUserBelongsTo` rule; gates player pages only). In **HistoricalImport**, change "player and career pages don't show them" to say league player pages show them and Pro career pages don't. In **PlayerTransfer**, add that in other leagues each team-created game is now credited to the team that played it (`buildTeamGameSnapshot`). Under Database: migration `20261211000000` must be applied before deploying the web code, then run the league snapshot rebuild once so existing seasons get the new counts.
- [ ] **Step 2: Verify** — `pnpm type-check`, `pnpm lint`, `pnpm test` → all pass (note: `format:check` can't run locally per project memory; skip and say so).
- [ ] **Step 3: Commit** — `docs: league player pages and minors setting`
- [ ] **Step 4: CodeRabbit** — `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`; fix real findings, commit each fix.
- [ ] **Step 5: Before merge** — ask the user to confirm the database target, apply `20261211000000` with the Supabase MCP, reconcile `schema_migrations.version` to the filename timestamp, then trigger the snapshot rebuild after deploy.
