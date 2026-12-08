# League Player From History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** League admins can add a player from the league's imported history from the Add Player dialog, and League Players shows those imported players on a separate League history tab.

**Architecture:** A new service-role SQL function registers an existing imported `players` row in the league, doing the same writes as `fn_create_league_player`. Two service functions sit in `lib/services/league-admin/league-players.ts`: one lists the imported players waiting to be added, the other registers one. The page loads the list. The table gains Active and League history tabs, and the dialog gains a New player / From league history switch.

**Tech Stack:** Postgres (plpgsql, pgTAP), Next.js 14 server components and actions, zod (`@baseball/shared`), jest with the services' `fakeDb`.

**Spec:** `docs/superpowers/specs/2026-12-07-league-player-from-history-design.md`

## Global Constraints

- The function is service role only: `REVOKE … FROM PUBLIC, anon, authenticated; GRANT … TO service_role`.
- The function trusts `p_actor` only after `get_league_role(p_league_id, p_actor) = 'league_admin'`, the same check as `fn_create_league_player`.
- Use themed classes only (no raw hex, no slate/zinc/etc.). The `no-raw-colors` test enforces this.
- Players are offered only when they have a non-null `player_id` in this league's `historical_player_game_stats`, are not `is_guest_only`, have no `league_players` row in this league, and have no active `player_team_memberships` row.
- The name is never edited by this flow.

## Review Focus

- A player imported on two teams or in two seasons appears once, with the newest season's team as Last team and every season listed.
- A player whose imported rows have a `team_id` / `opponent_team_id` that no longer resolves shows `source_team_label` as Last team. If that is null too, Last team shows "—".
- Registering twice (a double-click or two tabs) is refused the second time with `ALREADY_IN_LEAGUE` → conflict "That player is already in the league." It never writes a second row.
- A jersey taken on the chosen team gives the 23505 conflict message, and nothing is written (everything happens in one transaction).
- A league manager (not an admin) sees the League history tab but no Add buttons, and the service refuses their register call.

---

### Task 1: Database function

**Files:**
- Create: `supabase/migrations/20261216000000_register_historical_league_player.sql`
- Create: `supabase/tests/database/register-historical-league-player.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (add `fn_register_historical_league_player` under Functions, next to `fn_create_league_player`, with the same `Returns` shape)

**Interfaces:**
- Produces: `public.fn_register_historical_league_player(p_league_id uuid, p_player_id uuid, p_date_of_birth date, p_jersey_number smallint, p_primary_position public.player_position, p_team_id uuid, p_actor uuid) returns public.players`. It raises, in this order:
  - `FORBIDDEN` (42501)
  - `TEAM_NOT_IN_LEAGUE` (P0002)
  - `NOT_IN_LEAGUE_HISTORY` (P0002): no stat row for the player in this league, or the player is guest-only or missing
  - `ALREADY_IN_LEAGUE` (P0001)
  - `ALREADY_ON_TEAM` (P0001)

- [ ] **Step 1: Write the pgTAP test**, in the style of `organizations.test.sql` (BEGIN, plan, fixtures, `finish()`, ROLLBACK).
  - Fixtures: an admin user and a manager user; a league with a `league_staff` admin and manager; an active member app team; an import batch plus a `historical_player_game_stats` row for player P (inactive, `team_id` null); a guest-only player G with a stat row; player Q with no stat row.
  - Assertions:
    - the manager is refused with `FORBIDDEN`;
    - Q is refused with `NOT_IN_LEAGUE_HISTORY`;
    - G is refused with `NOT_IN_LEAGUE_HISTORY`;
    - a team from another league is refused with `TEAM_NOT_IN_LEAGUE`;
    - registering P on the team with jersey 12 returns P's row with `is_active` true, `team_id` = the team and `jersey_number` 12;
    - a `league_players` row exists, with `registered_by` = the admin;
    - an active membership exists with jersey 12;
    - an `initial_assignment` transfer exists with this `league_id`;
    - a second call is refused with `ALREADY_IN_LEAGUE`;
    - `has_function_privilege('authenticated', '<signature>', 'execute')` is false.
  - Add a second imported player R who has an active membership but no `league_players` row. R is refused with `ALREADY_ON_TEAM`.
  - Add player S, registered as a free agent with null DOB, jersey and position. S keeps the values the record already had, and no membership or transfer is written.
- [ ] **Step 2: Write the migration.** Lock the player row (`FOR UPDATE`) before the checks. Write with `coalesce(p_x, existing)` for DOB, jersey and position. Set `is_active = true` and `team_id = p_team_id`. The `league_players`, membership and transfer inserts copy `20260523000002_fn_create_league_player_team_in_league_guard.sql`. Include the revoke/grant block.
- [ ] **Step 3: Run the pgTAP test.** The Supabase CLI and Docker are off limits here (see memory), so do this in the next step instead.
- [ ] **Step 4: Ask the user prod vs. dev before applying.** Under the SHAKEDOWN protocol, apply through the Supabase MCP inside a transaction, run the test file's assertions in that transaction, then roll it back. The migration is applied for real only when the user approves (before merge).
- [ ] **Step 5: Commit:** `feat(db): fn_register_historical_league_player registers an imported player in a league`

### Task 2: Schemas and service

**Files:**
- Modify: `packages/shared/src/validation/league-player.ts` (input schema)
- Modify: `packages/shared/src/validation/league-admin.ts` (row and response schemas)
- Modify: `apps/web/src/lib/services/league-admin/league-players.ts`
- Test: `apps/web/src/lib/services/league-admin/__tests__/league-players.test.ts`

**Interfaces:**
- Consumes: the Task 1 function.
- Produces:
  - `registerHistoricalLeaguePlayerSchema = z.object({ leagueId: uuid(), playerId: uuid(), dateOfBirth: z.string().date().optional(), jerseyNumber: z.number().int().min(0).max(99).optional(), primaryPosition: PLAYER_POSITION.optional(), teamId: optionalUuid() })` and the type `RegisterHistoricalLeaguePlayerInput`.
  - `historicalLeaguePlayerSchema = z.object({ playerId: z.string(), firstName: z.string(), lastName: z.string(), jerseyNumber: z.number().nullable(), lastTeamName: z.string().nullable(), lastSeason: z.string(), seasons: z.array(z.string()) })` and the type `HistoricalLeaguePlayer`.
  - `listHistoricalLeaguePlayers(db, actorUserId, input: unknown): Promise<ServiceResult<HistoricalLeaguePlayer[]>>`: staff, `requireAdmin: false`.
  - `registerHistoricalLeaguePlayer(db, actorUserId, input: unknown): Promise<ServiceResult<LeaguePlayerCreatedResponse>>`: admin only.

- [ ] **Step 1: Write failing tests** in `league-players.test.ts`, using `withRpc`/`fakeDb`:
  - `should list imported players not yet in the league, newest season's team first`. Fixture rows for P are 2024 Hawks and 2025 Eagles. Expect `lastTeamName: 'Eagles'`, `lastSeason: '2025'`, `seasons: ['2025', '2024']`. Registered player X (in `league_players`), guest-only G and an actively rostered R are absent.
  - `should fall back to the source team label when the team is gone`.
  - `should let league managers read the history list`.
  - `should register an imported player through fn_register_historical_league_player`. Assert the RPC name and args, with `p_actor: 'u1'` and nulls for omitted fields.
  - `should refuse league managers registering`: code `forbidden`, no RPC.
  - `should map ALREADY_IN_LEAGUE, ALREADY_ON_TEAM and NOT_IN_LEAGUE_HISTORY to conflict, conflict and not_found`. Messages: "That player is already in the league.", "That player is already on a team.", "That player isn’t in this league’s history."
- [ ] **Step 2: Run** `pnpm --filter web exec jest src/lib/services/league-admin/__tests__/league-players.test.ts`. Expected: FAIL (not exported).
- [ ] **Step 3: Implement both.** The list reads the following, each paged by `.range` on a unique order, the same way `readPages` in `historical-import.ts` does:
  - `historical_player_game_stats` (`player_id, season_year, season_label, game_date, team_id, opponent_team_id, source_team_label, jersey_number`) for the league
  - `league_players` ids for the league
  - active `player_team_memberships` for the candidate ids (in chunks)
  - `players` (`id, first_name, last_name, jersey_number, is_guest_only`) in chunks
  - `teams` / `opponent_teams` names for the newest rows' ids

  Season names come from `importedSeasonName`. Rows are ordered by `season_year` desc, then `game_date` desc with nulls last. The jersey number is the player's own, else the newest row's. Add the three new messages to `rpcFailure`.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Commit:** `feat(league-admin): list and register players from league history`

### Task 3: Page tabs and dialog

**Files:**
- Modify: `apps/web/src/app/(app)/league/admin/players/actions.ts` (add `registerHistoricalLeaguePlayer`, a thin wrapper like `createLeaguePlayer`)
- Modify: `apps/web/src/app/(app)/league/admin/players/page.tsx` (call `listHistoricalLeaguePlayers(db, user.id, { leagueId })`; on `!ok`, pass `[]` and log; pass `historyPlayers` down)
- Modify: `apps/web/src/app/(app)/league/admin/players/LeaguePlayersTable.tsx`
- Modify: `apps/web/src/app/(app)/league/admin/players/AddLeaguePlayerDialog.tsx`

**Interfaces:**
- Consumes: `HistoricalLeaguePlayer`, `registerHistoricalLeaguePlayer` (service), Task 2.
- Produces:
  - `LeaguePlayersTable` gains the prop `historyPlayers: HistoricalLeaguePlayer[]`.
  - `AddLeaguePlayerDialog` gains `historyPlayers: HistoricalLeaguePlayer[]` and `initialHistoryPlayerId?: string`.

- [ ] **Step 1: Table.**
  - Add a tab row with **Active (N)** and **League history (M)** (`role="tablist"`, buttons with `aria-selected`).
  - Active is the existing UI, unchanged.
  - The history tab shows the search box (name or `#jersey`) and a table with Player, #, Last team and Seasons (joined with ", ").
  - For `canEdit` users, each row has an **Add** button that opens the dialog with `initialHistoryPlayerId`.
  - Empty state: "No imported players are waiting to be added."
  - The **+ Add Player** button stays and opens the dialog on New player.
- [ ] **Step 2: Dialog.**
  - Add a two-button switch: New player | From league history. The history option is disabled with a title "No imported players" when the list is empty.
  - The history side has a search input plus a scrollable list of up to 50 matches, each labelled "First Last #J — Team, Season".
  - Picking a player shows their name read-only with **Change**. Jersey is prefilled from the player. DOB, position and team are editable, and first/last name are hidden.
  - Submit calls `registerHistoricalLeaguePlayer`. The title stays "Add Player to League".
- [ ] **Step 3: Run** `pnpm --filter web type-check` and `pnpm --filter web exec jest src/__tests__/no-raw-colors.test.ts`. Expected: no errors, PASS.
- [ ] **Step 4: Commit:** `feat(web): League history tab and add-from-history in League Players`

### Task 4: Docs and verification

**Files:**
- Modify: `CLAUDE.md`:
  - a Database bullet: apply `20261216000000` before deploying the web code that calls it;
  - a sentence under **LeaguePlayer**: imported players are offered on League Players' League history tab and registered by `fn_register_historical_league_player`.

- [ ] **Step 1:** Edit CLAUDE.md as above.
- [ ] **Step 2:** Run `pnpm --filter web test`, `pnpm --filter @baseball/shared test` and `pnpm type-check`. Expected: all pass.
- [ ] **Step 3:** Run `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md` and fix the real findings.
- [ ] **Step 4:** Check in the browser at `/league/admin/players` if a local sign-in is possible. If not, say it wasn't checked.
- [ ] **Step 5: Commit:** `docs: league history players`
