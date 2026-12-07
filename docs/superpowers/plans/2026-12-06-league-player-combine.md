# Combine League Players Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** League admins combine a duplicate player record into the player whose league page they are on, for all or selected seasons, and every league snapshot rebuild credits those seasons to the kept player.

**Architecture:** A `league_player_merges` table (service role only, written through two locked SQL functions) stores combines. A pure helper turns a league's active combines into a per-season `Map<duplicateId, keptId>`; the three snapshot builders re-key per-player lines with it before summing. A league-admin service saves/undoes combines and rebuilds the affected seasons; the public player page shows the tool to admins only.

**Tech Stack:** Postgres/pgTAP migrations, Next.js 14 server actions + React client component, TypeScript, zod (`@baseball/shared`), jest.

**Spec:** `docs/superpowers/specs/2026-12-06-league-player-combine-design.md`

## Global Constraints

- Stats only: never write `game_events`, `historical_*`, `players`, `player_team_memberships`, `league_players`, `player_external_ids`.
- `seasons = null` means all seasons, now and later; otherwise exact snapshot season names.
- Refusal HINTs (P0001): `merge_same_player`, `merge_guest_player`, `merge_different_accounts`, `merge_source_has_account`, `merge_seasons_overlap`, `merge_cycle`, `merge_not_found`.
- Only league admins and platform admins (`authorizeLeagueStaff` with `requireAdmin: true, allowPlatformAdmin: true`); managers are refused.
- A combined line is opted out when the kept player or any record combined into it that season opted out.
- A combine never changes standings or team stats (`teamLines` / team totals untouched).
- Rebuild failure after save/undo: result still ok with `note: 'Combined. The stats will finish updating within six hours.'` (undo: `'Undone. The stats will finish updating within six hours.'`) and `reportError('league.player-merge', …)`.
- Player page stays identical for non-admins; the page is a Light public route (no `dark:` classes, themed classes only).
- Migration: `supabase/migrations/20261214000000_league_player_merges.sql`; update `packages/database/src/types/supabase.ts` by hand to match.

## Review Focus

1. Same season, same team, both records have lines → one line under the kept player with summed counts and recalculated AVG/ERA (Tasks 3–5 tests).
2. A duplicate's `remapLines` input map shared with `teamLines` in the scheduled builder → team totals unchanged (Task 4 test).
3. Chain A→B (2024) + B→C (all) → A's 2024 lines land on C, and undoing B→C rebuilds C's seasons (Tasks 2, 6 tests).
4. Duplicate opted out, kept player not → combined line still opted out (Tasks 2, 3 tests).
5. Combining a duplicate whose only lines are imported in a season shown live → that season is not offered as a selectable season (Task 6 test).

---

### Task 1: Migration, functions, types

**Files:**
- Create: `supabase/migrations/20261214000000_league_player_merges.sql`
- Create: `supabase/tests/database/league-player-merges.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (table + two functions)

**Interfaces:**
- Produces: table `public.league_player_merges` (columns per spec Data model); `create_league_player_merge(p_league_id uuid, p_source uuid, p_target uuid, p_seasons text[], p_actor uuid) returns uuid`; `undo_league_player_merge(p_league_id uuid, p_merge_id uuid, p_actor uuid) returns void`. Both `security definer`, `set search_path = public`, `revoke all … from public, anon, authenticated`, `grant execute … to service_role`; both start with `perform pg_advisory_xact_lock(hashtext('league_player_merges:' || p_league_id::text))`.

- [ ] **Step 1: Write the pgTAP test** (pattern of `league-players-may-be-minors.test.sql`: users `f8…01–03`, a league, players A, B, C, a guest-only G, players U1/U2 with distinct `user_id`). Assertions:
  - `has_table('public','league_player_merges')`; RLS enabled; `authenticated` cannot `select` rows (`is_empty` as authenticated).
  - `throws_ok` as `authenticated` calling `create_league_player_merge` → `42501`.
  - As service role: A→B `{'Spring 2024'}` returns a uuid (`isnt … null`).
  - A→B `{'Spring 2024','Spring 2025'}` again → `throws_ok … 'P0001'` and HINT `merge_seasons_overlap` (check with a `DO` block catching `GET STACKED DIAGNOSTICS … PG_EXCEPTION_HINT` into a temp table, then `is(hint, 'merge_seasons_overlap')`) — same helper for every HINT below.
  - A→B null seasons → `merge_seasons_overlap` (null overlaps).
  - A→A → `merge_same_player`; G→B → `merge_guest_player`; U1→U2 → `merge_different_accounts`; U1→C → `merge_source_has_account`; C→U1 → lives.
  - B→C null → lives (chain allowed); C→A `{'Spring 2024'}` → `merge_cycle`.
  - undo of A→B → lives, row has `undone_at` set; undo again → `merge_not_found`; undo with another league id → `merge_not_found`.
  - After undo, A→B `{'Spring 2024'}` lives again (undone rows don't overlap).
- [ ] **Step 2: Run** `supabase test db` is unavailable (no Docker — see memory); instead apply nothing yet and verify SQL syntax by review. Expected: test file committed with the migration; it runs in CI's `database` job.
- [ ] **Step 3: Write the migration.** Table + partial index + RLS per spec. `create_league_player_merge`:
  - lock; read both `players` rows (`is_guest_only`, `user_id`); refusals in the order of the HINT list above;
  - overlap: `exists (select 1 from league_player_merges m where m.league_id = p_league_id and m.source_player_id = p_source and m.undone_at is null and (m.seasons is null or p_seasons is null or m.seasons && p_seasons))`;
  - cycle: recursive CTE from `p_target` following active rows of the league whose seasons overlap `p_seasons` (same overlap test), depth ≤ 50; refuse when it reaches `p_source`;
  - insert and return id. Raise with `using errcode = 'P0001', hint = '<hint>', message = '<plain sentence>'`.
  - `undo_league_player_merge`: `update … set undone_at = now(), undone_by = p_actor where id = p_merge_id and league_id = p_league_id and undone_at is null`; `if not found` raise HINT `merge_not_found`.
- [ ] **Step 4: Update `supabase.ts`** with the table Row/Insert/Update and the two function `Args`/`Returns`.
- [ ] **Step 5: Run** `pnpm --filter @baseball/database type-check` (or `pnpm type-check`). Expected: PASS.
- [ ] **Step 6: Commit** `feat(league): add league player merges table and functions`.

### Task 2: Pure combine helper

**Files:**
- Create: `apps/web/src/lib/league-snapshot/player-merges.ts`
- Test: `apps/web/src/lib/league-snapshot/__tests__/player-merges.test.ts`

**Interfaces:**
- Produces:
  - `interface PlayerMergeRow { id: string; sourcePlayerId: string; targetPlayerId: string; seasons: string[] | null }`
  - `mergeMapForSeason(merges: readonly PlayerMergeRow[], season: string): Map<string, string>` — source → final kept id for that season.
  - `finalTarget(merges: readonly PlayerMergeRow[], playerId: string, season: string): string`
  - `remapLines<T>(lines: ReadonlyMap<string, T>, map: ReadonlyMap<string, string>, merge: (a: T, b: T) => T): Map<string, T>` — always a new map.
  - `combinedOptOut(optOut: ReadonlyMap<string, boolean>, map: ReadonlyMap<string, string>): Map<string, boolean>` — copy where each kept id is true if it or any source mapping to it is true.
  - `mergeTargets(map: ReadonlyMap<string, string>): string[]` — distinct kept ids.
  - `loadActiveMerges(db: SupabaseClient, leagueId: string): Promise<PlayerMergeRow[]>` — throws `Error('load player merges failed (league=…): …')` on error.

- [ ] **Step 1: Write failing tests:**
  - `should map a duplicate only in its selected seasons` — merge A→B `['Spring 2024']`: `mergeMapForSeason(…,'Spring 2024')` equals `Map([['A','B']])`, for `'Spring 2025'` is empty.
  - `should treat null seasons as every season` — A→B null → map has A→B for `'Fall 2030'`.
  - `should resolve chains to the final kept player` — A→B 2024, B→C null → 2024 map `{A:'C', B:'C'}`; 2025 map `{B:'C'}`.
  - `should drop a chain that loops instead of hanging` — A→B, B→A both null → map has neither A nor B, and returns (test has jest timeout default).
  - `should merge a duplicate line into the kept player without changing the input` — `remapLines(new Map([['A',1],['B',2],['X',5]]), Map A→B, (a,b)=>a+b)` equals `Map([['B',3],['X',5]])`; input still has `A`.
  - `should opt out a kept player when a combined record opted out` — `combinedOptOut(Map([['A',true],['B',false]]), Map A→B).get('B')` is `true`; when neither, `false`.
- [ ] **Step 2: Run** `pnpm --filter web test -- player-merges` → FAIL (module missing).
- [ ] **Step 3: Implement** the signatures above. `loadActiveMerges` selects `id, source_player_id, target_player_id, seasons` where `league_id = leagueId` and `undone_at is null`.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `feat(league): add player combine map helper`.

### Task 3: Team-created games builder

**Files:**
- Modify: `apps/web/src/lib/league-snapshot/team-games.ts` (`TeamGameLeagueInputs`, `buildTeamGameSnapshot`)
- Modify: `apps/web/src/lib/league-snapshot/recompute.ts` (`recomputeTeamGameSnapshot`)
- Test: `apps/web/src/lib/league-snapshot/__tests__/team-games.test.ts`

**Interfaces:**
- Consumes: `mergeMapForSeason`, `remapLines`, `combinedOptOut`, `mergeTargets`, `loadActiveMerges` (Task 2).
- Produces: `TeamGameLeagueInputs.mergeMap?: ReadonlyMap<string, string>` (absent = no combines).

- [ ] **Step 1: Failing tests** in `team-games.test.ts`, reusing its existing fixtures:
  - `should credit a combined duplicate's games to the kept player` — two games of one team, batter A in game 1, batter B in game 2, `mergeMap: A→B`: one `team` row and one `season` row for B whose `stats.hits` / `plate_appearances` are the sum and `avg` = summed hits / summed at-bats; no row for A; B's `first_name` from B's player entry.
  - `should leave team stats and standings unchanged by a combine` — same fixture with and without `mergeMap`: `standings` and `teamStats` deep-equal.
  - `should hide a combined line when the duplicate opted out` — `optOut` from the loader path is already combined, so build with `optOut: combinedOptOut(Map A→true, map)` and expect B's rows `public_opt_out: true`.
- [ ] **Step 2: Run** `pnpm --filter web test -- team-games` → FAIL.
- [ ] **Step 3: Implement.** In the per-game loop: `const batting = remapLines(onlyReal(...), map, mergeBattingStats)` and the same for pitching with `mergePitching`, before `mergeInto` and `latestTeam`. In `recomputeTeamGameSnapshot`: `const mergeMap = mergeMapForSeason(await loadActiveMerges(db, leagueId), season)`; read `players` for `creditedIds ∪ mergeTargets(mergeMap)`; pass `optOut: combinedOptOut(rawOptOut, mergeMap)` and `mergeMap`.
- [ ] **Step 4: Run** → PASS, plus `pnpm --filter web test -- league-snapshot` all green.
- [ ] **Step 5: Commit** `feat(league): apply player combines to team-game snapshots`.

### Task 4: League-scheduled games builder

**Files:**
- Modify: `apps/web/src/lib/league-snapshot/scheduled/load-inputs.ts` (`ScheduledLeagueInputs`, `loadScheduledLeagueInputs`)
- Modify: `apps/web/src/lib/league-snapshot/scheduled/recompute-scheduled.ts` (`buildScheduledSnapshot`)
- Test: `apps/web/src/lib/league-snapshot/scheduled/__tests__/recompute-scheduled.test.ts`

**Interfaces:**
- Consumes: Task 2 helpers.
- Produces: `ScheduledLeagueInputs.mergeMap?: ReadonlyMap<string, string>`.

- [ ] **Step 1: Failing tests** (existing fixtures in that file):
  - `should credit a combined duplicate's league-game lines to the kept player` — single-book game where A bats for home and a second game where B bats: one `team` and one `season` row for B with summed counts; none for A.
  - `should not change team totals when the player lines and team lines are the same map` — a `single` source game (where `teamLines === playerLines`) with `mergeMap: A→B`: `teamStats` deep-equal to the build without `mergeMap`.
  - `should credit hand-entered batting lines of the duplicate to the kept player` — manual `batting` result with a line for A → row for B.
- [ ] **Step 2: Run** `pnpm --filter web test -- recompute-scheduled` → FAIL.
- [ ] **Step 3: Implement.** In `buildScheduledSnapshot`, per side: `const lines = remapSide(contribution.playerLines[side], map, statInnings)` (local helper returning a new `SideStats` via `remapLines` with `mergeBattingStats` / `mergePitchingStats(…, statInnings)`), used for `addLines(linesByTeam …)` and `latestTeamOf`; `teamLines` untouched. In `loadScheduledLeagueInputs`: load merges, set `mergeMap`, add `mergeTargets` to the named-player read (the one near line 431), and return `optOut: combinedOptOut(…)`.
- [ ] **Step 4: Run** → PASS; `pnpm --filter web test -- league-snapshot league-home` green.
- [ ] **Step 5: Commit** `feat(league): apply player combines to scheduled league snapshots`.

### Task 5: Imported seasons builder

**Files:**
- Modify: `apps/web/src/lib/league-snapshot/imported/build-imported.ts` (`BuildImportedInput`, `buildImportedSeasonSnapshot`)
- Modify: `apps/web/src/lib/league-snapshot/imported/rebuild-imported.ts` (`rebuildImportedSeasonOnce`)
- Test: `apps/web/src/lib/league-snapshot/imported/__tests__/build-imported.test.ts`, `rebuild-imported.test.ts`

**Interfaces:**
- Consumes: Task 2 helpers.
- Produces: `BuildImportedInput.mergeMap?: ReadonlyMap<string, string>`.

- [ ] **Step 1: Failing tests:**
  - `should add a combined duplicate's season line to the kept player's season line` — same team, A has a season-summary line (10 AB, 3 H), B has one (20 AB, 7 H), `mergeMap A→B`: one `team` row for B with `atBats 30`, `hits 10`, `avg` 0.333; no A row.
  - `should keep each record's season line over its own game rows` — A has a season line (10 AB) plus game rows (4 AB), B has game rows only (5 AB): B's row has 15 AB.
  - `should name the combined line after the kept player` — `playerInfo` has B as "Robert Smith": row `first_name 'Robert'`.
  - rebuild test (`rebuild-imported.test.ts`, its `fake-db.ts`): `should read the kept player's name and opt-out for a combine` — fake `league_player_merges` row A→B; the `players` read includes B; replacement rows name B.
- [ ] **Step 2: Run** `pnpm --filter web test -- imported` → FAIL.
- [ ] **Step 3: Implement.** In `buildImportedSeasonSnapshot`, keep `rowsThatCount` keyed by the row's own `playerId`; after it, group with `const id = map.get(row.playerId) ?? row.playerId` (both the group key and `group.playerId`). In `rebuildImportedSeasonOnce`: load merges, `mergeMap`, add `mergeTargets` to `playerIds` for the `players` and `league_players` reads, combine opt-outs into `playerInfo`, pass `mergeMap`. Add `league_player_merges` support to `fake-db.ts` if needed.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(league): apply player combines to imported snapshots`.

### Task 6: Shared schemas and the combine service

**Files:**
- Create: `packages/shared/src/validation/league-player-merge.ts` (+ export from `validation/index.ts`)
- Create: `apps/web/src/lib/services/league-admin/player-merges.ts`
- Test: `apps/web/src/lib/services/league-admin/__tests__/player-merges.test.ts`, `packages/shared/src/validation/__tests__/league-player-merge.test.ts`

**Interfaces:**
- Consumes: Task 1 functions; `loadActiveMerges`, `finalTarget` (Task 2); `authorizeLeagueStaff`; `shownLines` (`lib/league-home/player-page.ts`) with `PlayerPageLeague` seasons from `league_snapshot_seasons`; `recomputeLeagueSnapshot`; `rebuildImportedSeasonSnapshot`; `reportError`.
- Produces:
  - schemas `mergeCandidatesInputSchema {leagueId uuid, targetPlayerId uuid, query string trim min 2 max 60}`, `playerMergesInputSchema {leagueId, targetPlayerId}`, `createPlayerMergeInputSchema {leagueId, sourcePlayerId, targetPlayerId, seasons: 'all' | string[] (min 1, each trimmed non-empty, deduped)}`, `undoPlayerMergeInputSchema {leagueId, mergeId}`.
  - `interface MergeCandidateSeason { season: string; teamNames: string[]; source: 'live' | 'import'; plateAppearances: number; inningsPitchedOuts: number; keptHasLine: boolean }`
  - `interface MergeCandidate { playerId: string; name: string; seasons: MergeCandidateSeason[] }`
  - `interface PlayerMergeSummary { id: string; duplicateName: string; seasons: string[] | null; createdAt: string; createdByName: string | null }`
  - `listMergeCandidates(db, actor, input): Promise<ServiceResult<MergeCandidate[]>>`
  - `listPlayerMerges(db, actor, input): Promise<ServiceResult<PlayerMergeSummary[]>>`
  - `loadPlayerMergeSummaries(db, leagueId, targetPlayerId): Promise<PlayerMergeSummary[]>` (no auth; used by the page loader after its own admin check)
  - `createPlayerMerge(db, actor, input): Promise<ServiceResult<{ mergeId: string; note: string | null }>>`
  - `undoPlayerMerge(db, actor, input): Promise<ServiceResult<{ note: string | null }>>`

- [ ] **Step 1: Failing tests** (fake db in the style of `league-minors.test.ts`; `jest.mock` the two rebuild modules and `report-error`):
  - schema: `'all'` and `['Spring 2024']` parse; `[]` and a 1-char query fail.
  - `should refuse a league manager` (forbidden, no rpc call); `should allow a platform admin`.
  - `should map each refusal hint to a conflict message` — table-driven over the seven HINTs; e.g. `merge_source_has_account` → `"This player has an app account. Open their page and combine the other record into them instead."`, `merge_seasons_overlap` → `"Some of these seasons are already combined into another player."`, `merge_cycle` → `"That would combine these players into each other."`, `merge_different_accounts` → `"These records belong to two different app accounts."`, `merge_guest_player` → `"Guest players can't be combined."`, `merge_same_player` → `"Pick a different player."`, `merge_not_found` → `"This combine was already undone."`.
  - `should refuse a season the duplicate has no line in` → `invalid`, no rpc.
  - `should rebuild live and imported seasons as each season has them` — `league_snapshot_seasons` returns `Spring 2024 {live}`, `Spring 2025 {import}`, `Spring 2026 {both}`; selected all three → `recomputeLeagueSnapshot` called for 2024 and 2026, `rebuildImportedSeasonSnapshot` for 2025 and 2026.
  - `should rebuild every season the duplicate has for an all-seasons combine`.
  - `should rebuild the final kept player's seasons when undoing an all-seasons combine` — row A→B null, B→C null active; kept final = C; C has 2024, 2025 lines → both rebuilt.
  - `should save and return a note when a rebuild fails` — recompute rejects → `{ ok: true, data: { note: 'Combined. The stats will finish updating within six hours.' } }` and `reportError('league.player-merge', …)` called.
  - `should offer only seasons shown from the duplicate's visible source` — duplicate has an import line in a season with live play → that season absent from the candidate's `seasons`; candidate with no visible seasons is left out.
  - `should mark seasons where the kept player also has a line`.
  - `should list combines whose chain ends at the page player` — A→B, B→C → `listPlayerMerges` for C returns both.
- [ ] **Step 2: Run** `pnpm --filter web test -- player-merges` and `pnpm --filter @baseball/shared test -- league-player-merge` → FAIL.
- [ ] **Step 3: Implement.** Candidates: read this league's `scope = 'season'` snapshot rows whose `first_name`/`last_name` `ilike %query%` (two `or` filters), up to 200 rows, then all lines of those players and of the kept player in the league (paged like `readPlayerLines`), filter with `shownLines` for this league, group by player, sort by name, cap 20. Create: validate seasons against the duplicate's shown seasons (for `'all'`, compute the same list), call the rpc with `p_seasons` null for `'all'`, then `rebuildSeasons(db, leagueId, seasons)` (for each: one `league_snapshot_seasons` read, then live/import rebuilds sequentially; any throw → note + `reportError`, keep going). Undo: read the row first (league, seasons, chain end via `finalTarget` over active merges *before* undo), call rpc, then rebuild the row's seasons or the final kept player's snapshot seasons in this league. Unknown rpc errors → `failed` with `console.error` context.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(league): add player combine service`.

### Task 7: Player page tool, redirect, docs

**Files:**
- Modify: `apps/web/src/lib/league-home/player-load.ts` (`PlayerPageData`, `getPlayerPageData`)
- Modify: `apps/web/src/app/l/[slug]/player/[playerId]/page.tsx`
- Create: `apps/web/src/app/l/[slug]/player/[playerId]/actions.ts`
- Create: `apps/web/src/app/l/[slug]/player/[playerId]/_components/CombinePlayersPanel.tsx`
- Test: `apps/web/src/lib/league-home/__tests__/player-load.test.ts`, `apps/web/src/app/l/[slug]/player/[playerId]/__tests__/CombinePlayersPanel.test.tsx`
- Modify: `CLAUDE.md`

**Interfaces:**
- Consumes: Task 6 services and types.
- Produces: `PlayerPageData` gains `{ redirectTo: string }` (a player id) and, on the ok branch, `admin: { leagueId: string; merges: PlayerMergeSummary[] } | null`. Actions: `searchMergeCandidatesAction(leagueId, targetPlayerId, query): Promise<{ error: string } | { candidates: MergeCandidate[] }>`, `createPlayerMergeAction(slug, leagueId, sourcePlayerId, targetPlayerId, seasons: 'all' | string[]): Promise<{ error: string } | { note: string | null }>`, `undoPlayerMergeAction(slug, leagueId, mergeId, targetPlayerId): Promise<{ error: string } | { note: string | null }>`; create/undo `revalidatePath('/l/' + slug, 'layout')`.

- [ ] **Step 1: Failing loader tests** (existing mocks in `player-load.test.ts`):
  - `should give league admins the combine tool and its combines` → `admin.merges` from `league_player_merges`.
  - `should not give a league manager or the public the combine tool` → `admin: null`.
  - `should redirect a fully combined duplicate to its kept player` — no line here, one active combine A→B → `{ redirectTo: 'B' }`.
  - `should still 404 a player combined into two different players` → `{ notFound: true }`.
- [ ] **Step 2: Failing component tests** (React Testing Library, mock actions):
  - typing "bo" lists candidates with their seasons; picking one shows "All seasons" checked by default and the season checkboxes with team and PA; the `keptHasLine` season shows "they'll be added together".
  - "Only these seasons" with nothing ticked disables Combine.
  - a returned `{ error }` shows in the panel; Undo asks `window.confirm("Put Bob's Spring 2024 back on Bob's own record?")` (all seasons: `"Put all of Bob's seasons back on Bob's own record?"`) before calling the action.
- [ ] **Step 3: Run** `pnpm --filter web test -- player-load CombinePlayersPanel` → FAIL.
- [ ] **Step 4: Implement.** Loader: admin check via `authorizeLeagueStaff(db, viewerUserId, league.id, { requireAdmin: true, allowPlatformAdmin: true })` only when signed in; when no line here, read active combines with `source_player_id = playerId` in this league — exactly one distinct `target_player_id` → `redirectTo`. Page: `redirect(playerHref(slug, data.redirectTo))`; render `<CombinePlayersPanel>` below the header card only when `data.admin`. Panel copy per the spec's sketch: heading "Combined records", button "Combine a duplicate", radio labels "All seasons — {dup} and {kept} are the same person, including any later seasons" and "Only these seasons", season row `"{season} · {teams} · {pa} PA"` (+ `· {ip} IP` when pitching, + `(imported)`), refusal text from the action. Debounce search 300 ms; `router.refresh()` after create/undo and show `note` when present.
- [ ] **Step 5: Run** → PASS; then `pnpm type-check`, `pnpm lint`, `pnpm --filter web test` (includes `no-raw-colors`) → all green.
- [ ] **Step 6: Docs.** CLAUDE.md: glossary entry **LeaguePlayerCombine** (table, functions and HINTs, builders apply it, service file, page tool, admins only, stats only, "all" includes later seasons, redirect); add `league.player-merge` to the ErrorLog areas list; Database bullet: "Migration `20261214000000` (see **LeaguePlayerCombine**) adds `league_player_merges` and its functions: apply it before deploying the web code, or every snapshot rebuild fails reading it."
- [ ] **Step 7: Commit** `feat(league): combine duplicate players from the league player page`.
