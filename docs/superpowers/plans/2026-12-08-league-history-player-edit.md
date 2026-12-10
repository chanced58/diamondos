# League History Player Edit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace League history's **Add** button with **Edit**, opening a dialog where a league admin edits a history player's details, activates them, or combines them into another player with a chosen name.

**Architecture:** A migration adds two service-role functions that check and write under the `players` row lock (`fn_update_historical_league_player`, `fn_combine_league_history_player`) and one read helper (`league_players_name_managed`). Services in `lib/services/league-admin/` wrap them, rebuild the touched snapshot seasons, and are called by new server actions in `(app)/league/admin/players/actions.ts`. A new `EditHistoryPlayerDialog` with three tabs replaces the row's Add.

**Tech Stack:** Next.js 14 App Router (server actions), Supabase Postgres (plpgsql, pgTAP), zod in `@baseball/shared`, jest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-08-league-history-player-edit-design.md`

## Global Constraints

- Web only; no mobile change. The public player card shows only name, team and stats (no new fields).
- League admins only (`authorizeLeagueStaff(..., { requireAdmin: true, forbiddenMessage })`), as `registerHistoricalLeaguePlayer` does.
- New DB functions: `security definer`, `set search_path = public`, `revoke ... from public, anon, authenticated`, `grant ... to service_role`. Never touch `game_events`, imported stat rows, rosters or accounts.
- History rule (one definition, SQL `private.is_league_history_player`): has `historical_player_game_stats` rows in the league with this `player_id`, not `is_guest_only`, no `league_players` row in any league, no active `player_team_memberships`, not the source of an active all-seasons merge (`seasons is null and undone_at is null`) in this league.
- "Name managed by this league" (SQL `private.league_manages_player_name`): registered in this league and in no other, **or** a history player of this league.
- Copy (verbatim): row button `Edit`; tabs `Details`, `Activate`, `Combine`; account note `This player has an app account. Activate them first, then combine the other record into them from their player page.`; rename-disabled note `This player's record is managed outside this league, so their name can't be changed here.`; undo note in combine confirm `Undo it from the kept player's page. Undo doesn't change the name back.`; not-history error `That player isn’t in this league’s history.` (existing `rpcFailure` text).
- Combines from this dialog are always all seasons (`p_seasons = null`).
- After a name change, rebuild only this league's seasons in which the renamed record has snapshot lines; a failed rebuild still saves and returns the note `Saved. The stats will finish updating within six hours.` (combine: the existing `SAVED_NOTE`).
- The migration must be applied to prod before merge (ask the user prod vs dev first); then reconcile `schema_migrations.version` to the filename timestamp.

## Review Focus

1. **Search text with PostgREST metacharacters** (`%`, `,`, `(`, `)`) in the Combine search must not break or widen the query — the registered-player half filters in memory, and the snapshot half keeps the existing sanitizing. Test in Task 5.
2. **A player who stopped being a history player after the list loaded** (another league registered them, or they were combined away) — Details save and Combine must show the refusal message in the dialog, not crash or write. Tested via rpc-error mapping in Tasks 4 and 5 and via SQL in Task 1.
3. **Jersey `0` vs blank, and cleared optional fields** — `0` sends `0`, blank sends `null`; a cleared date of birth sends `null` and clears it. Test in Task 6.
4. **A combine candidate that was itself combined away for all seasons** must not be offered as the kept player. Test in Task 5.
5. **Saving Details with an unchanged name** must not trigger a snapshot rebuild. Test in Task 4.

---

### Task 1: Migration — locked edit and combine functions

**Files:**
- Create: `supabase/migrations/20261219000000_edit_league_history_player.sql`
- Create: `supabase/tests/database/edit-league-history-player.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (Functions: the three public functions)

**Interfaces:**
- Produces (SQL, all service role only):
  - `private.is_league_history_player(p_league_id uuid, p_player_id uuid) returns boolean` (stable)
  - `private.league_manages_player_name(p_league_id uuid, p_player_id uuid) returns boolean` (stable)
  - `public.league_players_name_managed(p_league_id uuid, p_player_ids uuid[]) returns uuid[]` — the subset of ids whose name this league manages
  - `public.fn_update_historical_league_player(p_league_id uuid, p_player_id uuid, p_changes jsonb, p_actor uuid) returns boolean` — true when first or last name changed. Keys honored when present: `first_name`, `last_name`, `date_of_birth`, `jersey_number`, `primary_position`, `bats`, `throws`, `graduation_year`; JSON null clears (names can't be null/blank → `raise 'INVALID_NAME' using errcode = '22023'`). Locks `players` row `for update` first, then raises exactly as `fn_register_historical_league_player` does: `NOT_IN_LEAGUE_HISTORY` (P0002) for missing/guest/no stats, `MERGED_INTO_PLAYER`, `ALREADY_IN_LEAGUE`, `REGISTERED_IN_OTHER_LEAGUE`, `ALREADY_ON_TEAM` (P0001).
  - `public.fn_combine_league_history_player(p_league_id uuid, p_source uuid, p_target uuid, p_use_source_name boolean, p_actor uuid) returns jsonb` → `{"merge_id": uuid, "renamed": boolean}`. Locks both `players` rows in id order; source must satisfy `is_league_history_player` (else P0001 HINT `merge_source_not_history`); target must be registered in the league or have a `league_player_stat_snapshot` row in it (else HINT `merge_target_not_in_league`); calls `public.create_league_player_merge(p_league_id, p_source, p_target, null, p_actor)` (its HINTs propagate); when `p_use_source_name` and the source's first/last differ from the target's, requires `league_manages_player_name(p_league_id, p_target)` (else HINT `rename_not_allowed`) and copies the source's names onto the target.

- [ ] **Step 1: Write the pgTAP test** following `supabase/tests/database/register-historical-league-player.test.sql` (fixture style, fresh uuid prefix e.g. `e7…`/`e8…`). Cases:
  - `throws_ok` for each update refusal: guest (`NOT_IN_LEAGUE_HISTORY`), no stat row, all-merged source (`MERGED_INTO_PLAYER`), registered here (`ALREADY_IN_LEAGUE`), registered elsewhere (`REGISTERED_IN_OTHER_LEAGUE`), active membership (`ALREADY_ON_TEAM`), `{"first_name": "  "}` (`INVALID_NAME`).
  - Update writes only present keys: `{"jersey_number": null, "bats": "left"}` clears jersey, sets bats, leaves `first_name`/`date_of_birth`; returns false. `{"first_name": "Robert"}` returns true.
  - Combine: history source into a player registered here with no stats → `merge_id` row exists with `seasons is null`; `renamed` false when `p_use_source_name = false`.
  - Combine with `p_use_source_name = true` into a player registered here only → target name equals source name, `renamed` true.
  - Combine with rename into a player also registered in another league → `throws_ok` HINT `rename_not_allowed`, and no `league_player_merges` row was written (all or nothing).
  - Combine with a non-history source → HINT `merge_source_not_history`; target with no league tie → HINT `merge_target_not_in_league`; source with an account and target without → HINT `merge_source_has_account`.
  - `league_players_name_managed` returns the registered-here-only player and the history player, not the elsewhere-registered one.
  - `authenticated` role can't execute the three public functions (`throws_ok` with 42501 after `set local role authenticated`).

- [ ] **Step 2: Write the migration** with a header comment naming CLAUDE.md **LeaguePlayer** / **LeaguePlayerCombine**, the two private helpers, the three public functions and grants as in Interfaces. `fn_update_historical_league_player` checks the history rule in the same order as `fn_register_historical_league_player` so messages match.

- [ ] **Step 3: Verify** — Docker isn't available locally, so the pgTAP file runs in CI's `database` job (`supabase test db`). Re-read the SQL against `20261216000001` and `20261214000000` for table and column names. Expected: CI `database` job green on the PR.

- [ ] **Step 4: Add the three functions to `packages/database/src/types/supabase.ts`** under `public.Functions`, matching the neighbouring `fn_register_historical_league_player` entry's shape (`Args` / `Returns`). Run `pnpm --filter @baseball/database type-check` → PASS.

- [ ] **Step 5: Commit** `feat(league-players): database functions to edit and combine history players`

---

### Task 2: Shared input schemas

**Files:**
- Modify: `packages/shared/src/validation/league-player.ts`
- Modify: `packages/shared/src/validation/league-player-merge.ts`
- Test: `packages/shared/src/validation/__tests__/league-history-edit.test.ts` (create; match the folder's existing test location if different)

**Interfaces:**
- Produces:
  - `updateHistoricalLeaguePlayerSchema` = `{ leagueId: uuid, playerId: uuid, firstName?: trimmedNonEmpty(80), lastName?: trimmedNonEmpty(80), dateOfBirth?: string(date) | null, jerseyNumber?: int 0–99 | null, primaryPosition?: PLAYER_POSITION | null, bats?: BATS_THROWS | null, throws?: BATS_THROWS | null, graduationYear?: int 1900–2100 | null }`; type `UpdateHistoricalLeaguePlayerInput`.
  - `historyCombineCandidatesInputSchema` = `{ leagueId: uuid, historyPlayerId: uuid, query: same rule as mergeCandidatesInputSchema.query }`; type `HistoryCombineCandidatesInput`.
  - `combineHistoryPlayerInputSchema` = `{ leagueId: uuid, historyPlayerId: uuid, keptPlayerId: uuid, useHistoryName: boolean }` refined `historyPlayerId !== keptPlayerId` ("Pick a different player."); type `CombineHistoryPlayerInput`.
  - All exported from the package index the same way their neighbours are.

- [ ] **Step 1: Write failing tests**: `firstName: '   '` fails; `dateOfBirth: null` and `jerseyNumber: 0` pass and keep their values; `jerseyNumber: 100` fails; combine with equal ids fails with "Pick a different player."; query `'a'` fails.
- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- league-history-edit` → FAIL (not exported).
- [ ] **Step 3: Add the schemas.**
- [ ] **Step 4: Run** the same → PASS.
- [ ] **Step 5: Commit** `feat(shared): schemas for editing and combining history players`

---

### Task 3: Extract the season-rebuild helpers

Pure move so both services can rebuild seasons. No behavior change.

**Files:**
- Create: `apps/web/src/lib/services/league-admin/league-season-rebuild.ts`
- Modify: `apps/web/src/lib/services/league-admin/player-merges.ts` (import instead of define)

**Interfaces:**
- Produces (moved from `player-merges.ts`, same bodies):
  - `leagueSeasons(db, leagueId): Promise<SeasonRow[]>`
  - `readLeagueLines(db, leagueId, playerIds: string[]): Promise<PlayerLine[]>`
  - `seasonsOf(lines: PlayerLine[]): string[]`
  - `rebuildSeasons(db, leagueId, seasons: string[], actorUserId: string, area = 'league.player-merge'): Promise<boolean>` — the only change: `area` (a string, as `reportError` takes) is passed to `reportError`; Task 4 passes `'league.player-edit'`.

- [ ] **Step 1: Move the four functions**, export them, import them in `player-merges.ts`.
- [ ] **Step 2: Run** `pnpm --filter web test -- player-merges` → PASS unchanged; `pnpm --filter web type-check` → PASS.
- [ ] **Step 3: Commit** `refactor(league-admin): share season rebuild helpers`

---

### Task 4: History player detail services

**Files:**
- Modify: `apps/web/src/lib/services/league-admin/league-players.ts`
- Test: `apps/web/src/lib/services/league-admin/__tests__/league-players.test.ts`

**Interfaces:**
- Consumes: Task 1 `fn_update_historical_league_player`; Task 2 `updateHistoricalLeaguePlayerSchema`, `leagueAdminPlayerInputSchema`; Task 3 `readLeagueLines`, `seasonsOf`, `rebuildSeasons`.
- Produces:
  - `interface HistoricalLeaguePlayerDetails { playerId: string; firstName: string; lastName: string; jerseyNumber: number | null; primaryPosition: string | null; bats: string | null; throws: string | null; dateOfBirth: string | null; graduationYear: number | null; hasAccount: boolean }` (exported from this file).
  - `loadHistoricalLeaguePlayer(db, actorUserId, input: unknown): Promise<ServiceResult<HistoricalLeaguePlayerDetails>>` — admin only; reads the `players` row (`user_id` → `hasAccount`); `not_found` "That player isn’t in this league’s history." when there's no row or it has no `historical_player_game_stats` row in the league.
  - `updateHistoricalLeaguePlayer(db, actorUserId, input: unknown): Promise<ServiceResult<{ playerId: string; note: string | null }>>` — maps camelCase keys present in the input to the snake_case `p_changes` (absent keys omitted, `null` kept), calls the rpc, maps errors through `rpcFailure` (add `INVALID_NAME` → `invalid` "Enter a first and last name."), and when the rpc returns `true` rebuilds `seasonsOf(readLeagueLines(db, leagueId, [playerId]))` with area `'league.player-edit'`; `note` = `'Saved. The stats will finish updating within six hours.'` only when that rebuild returned false.

- [ ] **Step 1: Write failing tests** (use `withRpc`; mock `recompute` / `rebuild-imported` / `report-error` as `player-merges.test.ts` does):
  - `should refuse league managers` → `code: 'forbidden'`, rpc not called.
  - `should send only the fields given` — input `{ leagueId, playerId, jerseyNumber: null, bats: 'left' }` → rpc args `p_changes` equal `{ jersey_number: null, bats: 'left' }`.
  - `should not rebuild when the name did not change` — rpc `data: false` → `recomputeLeagueSnapshot` and `rebuildImportedSeasonSnapshot` not called, result `{ ok: true, data: { playerId, note: null } }`.
  - `should rebuild the player's seasons after a name change` — rpc `data: true`, snapshot lines in `Spring 2025` (import) → `rebuildImportedSeasonSnapshot` called with `(db, LEAGUE, 'Spring 2025')`.
  - `should save with a note when the rebuild fails` — rebuild rejects → `note: 'Saved. The stats will finish updating within six hours.'`.
  - `it.each` over `REGISTERED_IN_OTHER_LEAGUE` / `MERGED_INTO_PLAYER` / `NOT_IN_LEAGUE_HISTORY` rpc errors → the existing `rpcFailure` codes and messages.
  - `loadHistoricalLeaguePlayer` returns details with `hasAccount: true` for a `user_id`, and `not_found` with no history row.
- [ ] **Step 2: Run** `pnpm --filter web test -- league-players.test` → FAIL.
- [ ] **Step 3: Implement both services.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(league-players): edit a history player's details`

---

### Task 5: Combine services

**Files:**
- Modify: `apps/web/src/lib/services/league-admin/player-merges.ts`
- Test: `apps/web/src/lib/services/league-admin/__tests__/player-merges.test.ts`

**Interfaces:**
- Consumes: Task 1 `fn_combine_league_history_player`, `league_players_name_managed`; Task 2 schemas; Task 3 helpers; `getLeaguePlayers` from `@baseball/database`.
- Produces:
  - `interface HistoryCombineCandidate { playerId: string; name: string; teamLabel: string; seasons: string[]; nameManagedHere: boolean }` — `teamLabel`: newest season's team names joined with ", " for players with lines; else the registered player's current team name, else `'Free agent'`. `seasons`: newest first, `[]` for a registered player with no stats.
  - `listHistoryCombineCandidates(db, actorUserId, input: unknown): Promise<ServiceResult<HistoryCombineCandidate[]>>` — union of (a) the existing snapshot search (same sanitizing as `listMergeCandidates`; extract its name-matching into a shared private helper rather than copying it) and (b) `getLeaguePlayers(db, leagueId)` filtered in memory by every query word against `first last`; excludes the history player itself and any player that is the source of an active all-seasons merge in the league; `nameManagedHere` from one `league_players_name_managed` rpc over the result ids; sorted by name; at most `MAX_CANDIDATES`.
  - `combineHistoryPlayer(db, actorUserId, input: unknown): Promise<ServiceResult<{ mergeId: string; note: string | null }>>` — admin (`authorizeAdmin`); reads the history player's and kept player's lines first; calls the rpc with `p_source = historyPlayerId`, `p_target = keptPlayerId`, `p_use_source_name = useHistoryName`; maps errors with `refusal` after adding `HINT_MESSAGES`: `merge_source_not_history` → "That player isn’t in this league’s history.", `merge_target_not_in_league` → "Pick a player in this league.", `rename_not_allowed` → the rename-disabled note; rebuilds `seasonsOf(history lines)` plus, when `renamed`, `seasonsOf(kept lines)` (deduped) once.
  - `createPlayerMerge` and `listMergeCandidates`: the kept-player check also passes when the kept player has a `league_players` row in the league (`player_id`, `league_id` filter); `listMergeCandidates` also offers registered players with no lines (as the card panel's candidates: `seasons: []`), so `MergeCandidate.seasons` may be empty — check `CombinePlayersPanel` still renders that (shows the name with no season list and combines with "all").

- [ ] **Step 1: Write failing tests:**
  - `createPlayerMerge should accept a kept player registered in the league with no stats` (extra `'league_players.select': { data: { player_id: KEPT } }`) → rpc called.
  - `listHistoryCombineCandidates should offer a registered player with no stats as "Free agent"` and with their team name when on a team.
  - `should filter registered players by every word without sending the query to the database` — query `"rob%,smi"`: no recorded call's filters contain `%,` and Robert Smith is not matched by `%`.
  - `should leave out the history player and players combined away for all seasons`.
  - `should mark nameManagedHere from league_players_name_managed`.
  - `combineHistoryPlayer should refuse managers`; `should pass the direction and name choice to the database`; `it.each` HINT → message for the three new hints and `merge_source_has_account`.
  - `should rebuild the kept player's seasons too when renamed` (rpc `data: { merge_id, renamed: true }`) and `should rebuild only the history player's seasons when not renamed`.
- [ ] **Step 2: Run** `pnpm --filter web test -- player-merges` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter web test -- player-merges CombinePlayersPanel` → PASS.
- [ ] **Step 5: Commit** `feat(league-players): combine a history player and choose the name`

---

### Task 6: Actions, Edit button and dialog with the Details tab

**Files:**
- Modify: `apps/web/src/app/(app)/league/admin/players/actions.ts`
- Modify: `apps/web/src/app/(app)/league/admin/players/LeagueHistoryList.tsx`
- Modify: `apps/web/src/app/(app)/league/admin/players/LeaguePlayersTable.tsx`
- Create: `apps/web/src/app/(app)/league/admin/players/player-form-fields.tsx` (move `POSITIONS`, `Position`, `Field` out of `AddLeaguePlayerDialog.tsx`; import them back there)
- Create: `apps/web/src/app/(app)/league/admin/players/EditHistoryPlayerDialog.tsx`
- Create: `apps/web/src/app/(app)/league/admin/players/history-edit/DetailsTab.tsx`
- Test: `__tests__/LeagueHistoryList.test.tsx`, `__tests__/EditHistoryPlayerDialog.test.tsx`, `__tests__/DetailsTab.test.tsx`

**Interfaces:**
- Consumes: Task 4 and 5 services.
- Produces (server actions, `Result<T>` shape of this file via `toResult`, `revalidatePath('/league/admin/players')` on writes):
  - `loadHistoryPlayer(leagueId: string, playerId: string): Promise<Result<HistoricalLeaguePlayerDetails>>`
  - `updateHistoryPlayer(input: UpdateHistoricalLeaguePlayerInput): Promise<Result<{ playerId: string; note: string | null }>>`
  - `searchHistoryCombineCandidates(leagueId: string, historyPlayerId: string, query: string): Promise<Result<HistoryCombineCandidate[]>>`
  - `combineHistoryPlayerAction(input: CombineHistoryPlayerInput): Promise<Result<{ mergeId: string; note: string | null }>>` — also `revalidatePath('/l', 'layout')`.
  - `LeagueHistoryList` prop `onAdd` → `onEdit: (playerId: string) => void`; button text `Edit`.
  - `EditHistoryPlayerDialog({ leagueId, player: HistoricalLeaguePlayer, teams: Team[], onClose, onSuccess })` — calls `loadHistoryPlayer` on mount (spinner, then error box on failure), tab buttons `Details` / `Activate` / `Combine` (`role="tab"`, `aria-selected`), renders the tab for the loaded `details`. Tabs receive `{ leagueId, details, onDone(note: string | null) }`; `onDone` shows the note (if any) then calls `onSuccess`.
  - `DetailsTab` — fields first name *, last name *, jersey (0–99), primary position, bats, throws, date of birth, graduation year, all prefilled from `details`; Save sends only fields whose value differs from `details` (blank → `null`, `'0'` → `0`).
- `LeaguePlayersTable`: `editing: HistoricalLeaguePlayer | null` state; the history tab's `onEdit` opens `EditHistoryPlayerDialog`; `onSuccess` → `onAfterMutation`. Update the tab intro text to: "Players from the league’s imported seasons who aren’t in the league now. Edit one to fix their details, activate them, or combine them with another player."

- [ ] **Step 1: Write failing tests** (mock `../actions` with `jest.mock`):
  - LeagueHistoryList: rename the Add tests to Edit (`getAllByRole('button', { name: 'Edit' })`, `onEdit` called with `'p1'`).
  - EditHistoryPlayerDialog: shows the three tabs after load; shows the load error message when `loadHistoryPlayer` resolves `{ ok: false, message: 'That player isn’t in this league’s history.' }`.
  - DetailsTab: `should send only changed fields` (change last name and clear DOB → `updateHistoryPlayer` called with `{ leagueId, playerId, lastName: 'Smith', dateOfBirth: null }`); `should send jersey 0 as 0`; `should show the service's error and stay open`.
- [ ] **Step 2: Run** `pnpm --filter web test -- league/admin/players` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS, and `pnpm --filter web test -- no-raw-colors` → PASS (themed classes only).
- [ ] **Step 5: Commit** `feat(league-players): Edit dialog for history players`

---

### Task 7: Activate and Combine tabs

**Files:**
- Create: `apps/web/src/app/(app)/league/admin/players/history-edit/ActivateTab.tsx`
- Create: `apps/web/src/app/(app)/league/admin/players/history-edit/CombineTab.tsx`
- Modify: `EditHistoryPlayerDialog.tsx` (render them)
- Test: `__tests__/ActivateTab.test.tsx`, `__tests__/CombineTab.test.tsx`

**Interfaces:**
- Consumes: Task 6 actions and props; existing `registerHistoricalLeaguePlayer` action.
- Produces:
  - `ActivateTab({ leagueId, details, teams, onDone })` — date of birth, jersey, primary position, team (`— Free agent —` default), prefilled from `details`; button `Activate`; calls `registerHistoricalLeaguePlayer({ leagueId, playerId, dateOfBirth, jerseyNumber, primaryPosition, teamId })` with blanks omitted, as `AddLeaguePlayerDialog` does.
  - `CombineTab({ leagueId, details, onDone })` — when `details.hasAccount`: only the account note (copy in Global Constraints). Otherwise a search box (≥ 2 letters, 300 ms debounce like `CombinePlayersPanel`) listing candidates (`name`, `teamLabel`, `seasons.join(', ')`); picking one shows two radios — `Use {history name}` / `Use {kept name}` — defaulting to the kept name, the first disabled with the rename note when `!nameManagedHere`; the confirm text "Combine {history name} into {kept name} for all seasons. Undo it from the kept player's page. Undo doesn't change the name back."; button `Combine` calls `combineHistoryPlayerAction({ leagueId, historyPlayerId, keptPlayerId, useHistoryName })`.

- [ ] **Step 1: Write failing tests:**
  - ActivateTab: prefilled jersey; `Activate` calls `registerHistoricalLeaguePlayer` with `teamId` when a team is picked; shows a refusal message.
  - CombineTab: `should show only the account note for a player with an app account`; `should search after two letters`; `should default the name to the kept player's`; `should disable the history name when the kept record is managed elsewhere` (radio `disabled`, note shown); `should send useHistoryName true when picked`; `should show the refusal message`.
- [ ] **Step 2: Run** `pnpm --filter web test -- history-edit ActivateTab CombineTab` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm --filter web test -- league/admin/players` → PASS.
- [ ] **Step 5: Commit** `feat(league-players): activate and combine from the Edit dialog`

---

### Task 8: Docs, full checks, migration apply

**Files:**
- Modify: `CLAUDE.md` (Database list; **LeaguePlayer**, **LeaguePlayerCombine** glossary entries; ErrorLog area `league.player-edit`)

- [ ] **Step 1: Update CLAUDE.md** — Database bullet: "Migration `20261219000000` (see **LeaguePlayer** and **LeaguePlayerCombine**) adds `fn_update_historical_league_player`, `fn_combine_league_history_player` and `league_players_name_managed` (service role only), which League Players' Edit dialog calls: apply it before deploying the web code that calls them." LeaguePlayer: the history tab's **Edit** (Details / Activate / Combine), the name-managed rule. LeaguePlayerCombine: kept player may be registered with no stats; the history-tab combine with the name choice, all or nothing with the rename. ErrorLog areas: add `league.player-edit`.
- [ ] **Step 2: Run** `pnpm type-check`, `pnpm lint`, `pnpm --filter web test`, `pnpm --filter @baseball/shared test` → all PASS.
- [ ] **Step 3: Commit** `docs: League history Edit dialog in CLAUDE.md`
- [ ] **Step 4: Ask the user** (popup) to confirm applying the migration to prod; on yes, apply with the Supabase MCP `apply_migration`, then set the `schema_migrations.version` to `20261219000000`. Do this before the PR merges.
