# League Leader Percentile Qualifier Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rate-stat leaders qualify by "top 40% of the league by PA/IP and at least 1 PA / 1 out per own-team game" (pro: MLB rate per own-team game), on the league home and the League Stats page.

**Architecture:** A pure rule in `@baseball/shared` (`league-leaderboard.ts`) computes the percentile cutoffs and a per-player bar; `rankLeaderRows` learns a per-row minimum. The web loaders build the rule once per page load from every player row and the standings, then stamp each player row with its own bar.

**Tech Stack:** TypeScript, Jest, Next.js 14 server loaders, React client components.

**Spec:** `docs/superpowers/specs/2026-12-06-league-leader-percentile-qualifier-design.md`

## Global Constraints

> **Revised after the final review:** the percentile is taken over PA and IP outs **per own-team game**, not raw activity. `QualifierRule` carries `paCutoffPerGame` / `ipOutsCutoffPerGame`, `leaderQualifierRule` takes `players: Array<{ pa; ipOuts; teamGames? }>`, and a player's bar is `max(cutoff rate, per-game amount) × own-team games`. The spec (Revised section) and the shared tests are authoritative where the tasks below still show the raw-PA version.

- Percentile share: `0.4` (top 40%); cutoff = PA or outs per own-team game of the player at position `ceil(0.4 × n)`, sorted highest first, over players with activity > 0; ties at the cutoff qualify.
- Non-pro floor: `1` PA per own-team game; `1/3` IP (1 out) per own-team game.
- Pro (`level === 'pro'`): no percentile; `3.1` PA and `1.0` IP per own-team game (existing `PRO_PA_PER_GAME`, `PRO_IP_PER_GAME`).
- `leader_config.qualifierOverrides.paPerGame` / `ipPerGame` replace the per-game amount (floor or pro rate).
- Own-team games = W+L+T of the standings row matched by `team_id ?? opponent_team_id`, capped at league games (today's max); missing row → league games.
- The percentile is computed from all player rows before public opt-out filtering.
- Counting stats (`qualifier: 'none'`) and team boards keep no minimum.

## Review Focus

- Early season / empty league (0 games, no players): cutoff 0 and floor 0 → every player with activity > 0 qualifies, nothing throws. Test in Task 1.
- A team that has played fewer games than the league leader: its regulars qualify on their own games. Test in Task 2.
- A public viewer when a high-PA player has opted out: same qualifiers as a signed-in viewer. Test in Task 2.
- Pitchers who threw one inning (position players) stay off ERA/WHIP when the percentile cutoff is above them. Covered by the Idaho regression in Task 1.
- "Needs N more PA" for a player whose bar comes from the percentile rather than the floor. Test in Task 3.

---

### Task 1: Shared qualifier rule and per-row minimum

**Files:**
- Modify: `packages/shared/src/utils/league-leaderboard.ts`
- Test: `packages/shared/src/utils/__tests__/league-leaderboard.test.ts`

**Interfaces:**
- Produces:
  - `LEADER_QUALIFIER_SHARE = 0.4`, `FLOOR_PA_PER_GAME = 1`, `FLOOR_IP_PER_GAME = 1 / 3`
  - `LeaderRow.qualifierMin?: number` — when set, `rankLeaderRows` uses it instead of its `minQualifier` argument for that row.
  - `percentileCutoff(activities: number[], share?: number): number` — 0 when no activity > 0.
  - `interface QualifierRule { paCutoff: number; ipOutsCutoff: number; paPerGame: number; ipPerGame: number; leagueGames: number }`
  - `leaderQualifierRule(input: { leagueGames: number; players: Array<{ pa: number; ipOuts: number }>; overrides?: QualifierOverrides; level?: string | null }): QualifierRule` — pro: cutoffs 0, pro rates; else percentile cutoffs and floor rates; overrides replace the per-game rates.
  - `playerQualifierMinimums(rule: QualifierRule, teamGames: number | undefined): { paMin: number; ipOutsMin: number }` — `games = min(teamGames ?? leagueGames, leagueGames)`; `paMin = max(paCutoff, paPerGame × games)`; `ipOutsMin = max(ipOutsCutoff, ipPerGame × games × 3)`.
  - Remove `leaderQualifierMinimums`, `DEFAULT_PA_PER_GAME`, `DEFAULT_IP_PER_GAME` (only caller is replaced in Task 2); rewrite their tests against the new functions.

- [ ] **Step 1: Write failing tests**
  - `percentileCutoff([30, 20, 10, 5, 0], 0.4)` → `20` (4 active, ceil(1.6)=2nd); `percentileCutoff([], 0.4)` → `0`; `percentileCutoff([0, 0])` → `0`; ties: `percentileCutoff([10, 10, 10, 2, 1])` → `10`.
  - `leaderQualifierRule({ leagueGames: 14, players, level: 'high_school' })` → `paPerGame 1`, `ipPerGame 1/3`, cutoffs from `percentileCutoff`.
  - Pro: `leaderQualifierRule({ leagueGames: 14, players, level: 'pro' })` → cutoffs `0`, `paPerGame 3.1`, `ipPerGame 1`.
  - Overrides `{ paPerGame: 2, ipPerGame: 0.5 }` replace the rates for both non-pro and pro.
  - `playerQualifierMinimums(rule, 10)` with `leagueGames 14`, `paCutoff 8`, `paPerGame 1` → `paMin 10`; with `teamGames 20` → capped at 14; with `undefined` → 14; with cutoff 25 → 25.
  - Empty league: rule from `{ leagueGames: 0, players: [] }` → `playerQualifierMinimums` gives `{ paMin: 0, ipOutsMin: 0 }`, and `rankLeaderRows` ranks a row with activity 3.
  - `rankLeaderRows` honors `qualifierMin`: rows `{qualifierValue: 10, qualifierMin: 12}` excluded, `{qualifierValue: 10, qualifierMin: 8}` included, with `minQualifier` argument `0`.
  - Rewrite the Idaho 2A regression: 9 pitchers `[58,35,33,24,15,15,11,10,2]` outs, 14 games, high_school → `ipOutsMin` 24, ERA board of 4 led by 0.60.

- [ ] **Step 2: Run to see them fail**
  Run: `pnpm --filter @baseball/shared test -- league-leaderboard`
  Expected: FAIL (functions not exported).

- [ ] **Step 3: Implement the interfaces above** in `league-leaderboard.ts`; update the file's doc comment to describe the percentile rule. Check `packages/shared/src/index.ts` / `utils/index.ts` re-export the module (they already export `leaderQualifierMinimums`).

- [ ] **Step 4: Run tests and type-check the package**
  Run: `pnpm --filter @baseball/shared test -- league-leaderboard && pnpm --filter @baseball/shared type-check`
  Expected: PASS.

- [ ] **Step 5: Commit** — `feat(league): percentile qualifier rule for rate-stat leaders`

### Task 2: League home wiring

**Files:**
- Modify: `apps/web/src/lib/league-home/league-context.ts`, `apps/web/src/lib/league-home/load.ts:86-104,431-459`
- Test: `apps/web/src/lib/league-home/__tests__/league-context.test.ts`, `apps/web/src/lib/league-home/__tests__/load.test.ts`
- Modify: `CLAUDE.md` (StatGroup glossary entry: one sentence on the qualifier rule)

**Interfaces:**
- Consumes: Task 1's `leaderQualifierRule`, `playerQualifierMinimums`, `LeaderRow.qualifierMin`.
- Produces:
  - `type QualifierMins = { paMin: number; ipOutsMin: number }`
  - `qualifierBasisFor(input: { gameStandings: StandingGames[]; allStandings: StandingGames[]; players: Array<{ team_id: string | null; opponent_team_id: string | null; plate_appearances: number; innings_pitched_outs: number }>; leaderConfigRaw: unknown; level: string | null }): { leaderConfig: LeagueLeaderConfig; minsFor: (row: { team_id: string | null; opponent_team_id: string | null }) => QualifierMins }` replacing `qualifierMinsFor`. `StandingGames = { team_id: string | null; opponent_team_id: string | null; wins: number; losses: number; ties: number }`. League games = max W+L+T over `gameStandings` (as today); own-team games keyed by `team_id ?? opponent_team_id` from `allStandings`.
  - `toLeaderRows(snap, statKey, isAuthed, minsFor)` — sets `qualifierMin` (`ipOutsMin` for `qualifier: 'ip'`, `paMin` for `'pa'`, `0` otherwise). `LeaderPlayerSnapshot` gains `opponent_team_id`.

- [ ] **Step 1: Write failing tests**
  - `qualifierBasisFor` falls back to `DEFAULT_LEADER_CONFIG` on malformed config (keep existing case).
  - Short team: standings A 14 games, B 10 games; 10 players with PA spread so the cutoff is below 10; a B player with 11 PA gets `paMin` 10 and qualifies, an A player with 11 PA gets 14 and doesn't.
  - Player whose team has no standings row → league games.
  - `toLeaderRows(..., minsFor)` stamps `qualifierMin` from `minsFor` for `avg` and `era`, `0` for `homeRuns`.
  - Opt-out parity: build the basis from all rows; a public `toLeaderRows` (opted-out high-PA row dropped) yields the same `qualifierMin` on the remaining rows as the signed-in call.

- [ ] **Step 2: Run to see them fail**
  Run: `pnpm --filter web test -- league-home/__tests__/league-context league-home/__tests__/load`
  Expected: FAIL.

- [ ] **Step 3: Implement** `qualifierBasisFor` and the new `toLeaderRows` parameter; in `getLeagueHomeData` build the basis from `gameStandings: isImported ? standingsSorted : platformStandings`, `allStandings: standingsSorted`, `players: playerSnap ?? []`, and pass `minQualifier: 0` to `buildLeaderboard`. Add the CLAUDE.md sentence.

- [ ] **Step 4: Run tests**
  Run: `pnpm --filter web test -- league-home`
  Expected: PASS.

- [ ] **Step 5: Commit** — `feat(league): qualify league home leaders by percentile and own-team games`

### Task 3: League Stats page

**Files:**
- Modify: `apps/web/src/lib/league-stats/load.ts`, `apps/web/src/lib/league-stats/ranks.ts`, `apps/web/src/lib/league-stats/view.ts`, `apps/web/src/app/l/[slug]/stats/_components/LeagueStatsView.tsx`, `apps/web/src/app/l/[slug]/stats/_components/YourRanksCard.tsx`
- Test: `apps/web/src/lib/league-stats/__tests__/ranks.test.ts`, `view.test.ts`, `load.test.ts`, `apps/web/src/app/l/[slug]/stats/__tests__/stats-components.test.tsx`

**Interfaces:**
- Consumes: Task 2's `qualifierBasisFor`, `QualifierMins`.
- Produces:
  - `StatsPlayer` gains `paMin: number; ipOutsMin: number`.
  - `computeRankTable(players, columns, group)` — drops the `mins` argument; each row's `qualifierMin` is `p.paMin` (batting) or `p.ipOutsMin` (pitching).
  - `cardItems(player, tab, ranks)` — drops `mins`; "Needs" uses `player.paMin` / `player.ipOutsMin`.
  - `LeagueStatsData` drops `mins`; `LeagueStatsView` and `YourRanksCard` drop the `mins` prop.

- [ ] **Step 1: Update tests to the new signatures and add failing cases**
  - `computeRankTable`: two players with equal PA but different `paMin` → only the one at/over their bar gets a league rank.
  - `cardItems`: player with `pa 12`, `paMin 20` (percentile-driven) → `Needs 8 more PA`; pitcher with `ipOuts 5`, `ipOutsMin 9` → `Needs 1.1 more IP`.
  - `assembleLeagueStats`: stamps `paMin`/`ipOutsMin` per player from own-team games; the public payload's bars match the signed-in payload's when an opted-out player is dropped.

- [ ] **Step 2: Run to see them fail**
  Run: `pnpm --filter web test -- league-stats l/\\[slug\\]/stats`
  Expected: FAIL.

- [ ] **Step 3: Implement** — in `assembleLeagueStats` build the basis from `playerSnap` (before the opt-out filter) and stamp each `StatsPlayer`; update ranks, view and the two components.

- [ ] **Step 4: Run tests, type-check and lint the web app**
  Run: `pnpm --filter web test -- league-stats l/\\[slug\\]/stats league-home && pnpm type-check && pnpm lint`
  Expected: PASS, no type or lint errors.

- [ ] **Step 5: Commit** — `feat(league): per-player qualifier bars on the League Stats page`
