# Two-Page Team Creation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After creating a team, admins can add many players on an optional second page.

**Architecture:** One shared table takes typed, pasted or CSV rows. Two services check access and call all-or-nothing database functions, one per kind of team. League admins use league pages so their active team does not change.

**Tech Stack:** TypeScript, Next.js 14, Supabase Postgres, zod, jest, pgTAP

**Spec:** `docs/superpowers/specs/2026-12-03-two-page-team-creation-design.md`

## Global Constraints

- Web only. No mobile, `.xlsx`, email, phone or invitation work.
- At most 100 players per save and 1 MB per file. Blank rows are ignored.
- Real team jerseys are 0-99. Opponent jerseys are free text; opponent throws is left or right only; no graduation year.
- Nothing saves unless every row saves. Player ids come from the browser, so a retry is safe.
- The existing single "Add player" form and the setup wizard do not change.
- Use themed classes only: no raw hex and no `dark:`.
- New database functions: `security definer`, `set search_path = public`, service role only.
- Never apply the migration to production without the owner's yes.

## Review Focus

1. Double-clicking Save adds players once (Task 5).
2. A Windows CSV with a byte-order mark and CRLF reads its first header correctly (Task 1).
3. Jersey "0" and "00": real teams read both as 0 and flag a clash; opponent teams keep "00" (Task 1).
4. Pasting one cell into a name box pastes normally and does not replace the table (Task 5).
5. A save refused because access was lost keeps the typed rows (Task 5).

---

### Task 1: Row parsing and checks

**Files:**
- Create: `packages/shared/src/utils/roster-entry.ts`, `packages/shared/src/validation/roster-entry.ts`
- Modify: the `index.ts` in each folder
- Test: `packages/shared/src/utils/__tests__/roster-entry.test.ts`

**Interfaces (produces):**
```ts
type RosterEntryKind = 'team' | 'opponent';
type RosterEntryRow = { id: string; firstName: string; lastName: string; jersey: string;
  position: string; bats: string; throws: string; graduationYear: string };
type ParsedRosterText = { rows: Omit<RosterEntryRow, 'id'>[]; ignoredColumns: string[];
  warnings: { row: number; message: string }[] };
type RowIssue = { rowId: string; level: 'error' | 'warning' | 'duplicate_name'; message: string };
function parseRosterText(text: string, kind: RosterEntryKind): ParsedRosterText;
function checkRosterRows(rows: RosterEntryRow[], kind: RosterEntryKind,
  existing: { firstName: string; lastName: string; jersey: string | null }[]): RowIssue[];
function isBlankRosterRow(row: RosterEntryRow): boolean;
const MAX_ROSTER_ENTRY_ROWS = 100; const MAX_ROSTER_FILE_BYTES = 1_048_576;
addRosterPlayersInputSchema          // { teamId, players: [{ id, firstName, lastName, jerseyNumber, primaryPosition, bats, throws, graduationYear }] }
addOpponentRosterPlayersInputSchema  // { opponentTeamId, players: [{ id, firstName, lastName, jerseyNumber: string|null, primaryPosition, bats, throws }] }
```
Schemas allow 1-100 players, unique ids, and reuse the rules in `rosterPlayerFieldsSchema`. Real-team jerseys must be unique within the save.

- [ ] **Step 1: Write failing tests**

| Input | Expected |
|---|---|
| `First,Last,No.,Pos` + `Sam,Lee,7,SS` | Sam Lee, jersey `7`, `shortstop` |
| Same data, tabs and no header | Same row, using table column order |
| BOM + CRLF file | `First` header matched |
| `"O'Neil, Jr."` in a quoted last-name cell | Comma kept |
| `Player` = `Sam Van Lee` / `Lee, Sam` | `Sam Van`+`Lee` / `Sam`+`Lee` |
| Column `Shoe` | In `ignoredColumns` |
| Position `XX` | Blank cell and a warning |
| Throws `S`, opponent | Blank cell and a warning |
| Team jerseys `0` and `00` | Clash error on both |
| Opponent jerseys `7` and `7` | Warning only |
| Jersey equals an existing active one | Team: error. Opponent: warning |
| Same name in table or existing, any case | `duplicate_name` |
| Missing last name; team jersey `100` | Errors |
| 101 players | Schema refuses |

- [ ] **Step 2: Run:** `pnpm --filter @baseball/shared test roster-entry`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Use `papaparse` (already a dependency; see `integrations/historical/parse.ts`) with tab as the delimiter when the first line has one, otherwise comma. Strip a leading byte-order mark first. Headers match after lowercasing and removing non-letters except `#`. A first line is a header when at least two cells match, or its only cell does.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit:** `feat(shared): parse and check roster entry rows`

### Task 2: Database functions

**Files:**
- Create: `supabase/migrations/20261204000000_bulk_roster_entry.sql`, `supabase/tests/database/bulk-roster-entry.test.sql`
- Modify: `packages/database/src/types/supabase.ts`

**Interfaces (produces):**
```sql
add_roster_players(p_team_id uuid, p_actor uuid, p_players jsonb) returns integer
add_opponent_roster_players(p_opponent_team_id uuid, p_actor uuid, p_players jsonb) returns integer
```
Player keys: `id, first_name, last_name, jersey_number, primary_position, bats, throws, graduation_year`. Each returns the number of players in the save, also on a retry.

| Problem | SQLSTATE | HINT | DETAIL |
|---|---|---|---|
| Team missing | P0002 | `team_not_found` | - |
| Opponent team not league-owned, linked or historical | P0001 | `team_not_editable` | - |
| Jersey taken (real team) | 23505 | `jersey_taken` | player id |
| Ids exist but not as this exact save | P0001 | `save_id_conflict` | - |

Rules:
- Lock the team row first. If every id already exists on this team with the same name and jersey, it is a retry: return the count and write nothing.
- Real team: write `players`, an active `player_team_memberships` row, and, for each active `league_members` row of the team, one `league_players` row (`registered_by` = actor) and one `player_transfers` row (`initial_assignment`).
- Opponent team: write `opponent_players` only. "Linked" means `linked_team_id` is not null.

- [ ] **Step 1: Write failing pgTAP tests:** saves all rows; one taken jersey leaves zero new rows; a retry adds nothing; reused id on another team refused; a team in two leagues gets two registry and two transfer rows; an inactive league gets none; a linked, historical or team-owned opponent is refused; `authenticated` cannot execute either function.
- [ ] **Step 2: Write the migration and the two type entries.**
- [ ] **Step 3: Verify.** Local Supabase is not used here; the CI `database` job runs `supabase test db`. Expected: the new file passes. Run `pnpm type-check` locally. Expected: no errors.
- [ ] **Step 4: Commit:** `feat(db): save a whole roster at once`

### Task 3: Services

**Files:**
- Create: `apps/web/src/lib/services/roster/add-roster-players.ts`, `apps/web/src/lib/services/league-admin/opponent-roster.ts`
- Test: `__tests__/add-roster-players.test.ts` and `__tests__/opponent-roster.test.ts` beside them
- Modify: `apps/web/src/lib/services/result.ts`

**Interfaces:**
- Consumes: Task 1 schemas, Task 2 functions.
- Produces:
```ts
// result.ts: the error branch gains an optional `playerId?: string`
addRosterPlayers(db, actorUserId, input): Promise<ServiceResult<{ added: number }>>
addOpponentRosterPlayers(db, actorUserId, input): Promise<ServiceResult<{ added: number }>>
```

- [ ] **Step 1: Write failing tests**

| Case | Result |
|---|---|
| Roster manager | ok, `rpc('add_roster_players')` with snake_case rows |
| Parent on the team / stranger | `forbidden` / `not_found`, no rpc |
| League admin / manager / stranger, opponent team | ok / `forbidden` / `not_found` |
| `jersey_taken` | `conflict`, `playerId` = DETAIL, "Jersey #7 is already taken on this team." |
| `team_not_editable` | `conflict`, "This team's players can't be added here." |
| `save_id_conflict` | `conflict`, "Some of these players were already saved. Reload and check the roster." |
| 40001 or 40P01 | `conflict` through `concurrentWriteRefusal` |
| Any other error | `failed`, logged with team and actor |

- [ ] **Step 2: Run:** `pnpm --filter web test roster-players opponent-roster`. Expected: FAIL.
- [ ] **Step 3: Implement.** Real team uses `getRosterAccess`; opponent team reads its `league_id`, then `authorizeLeagueStaff` with `requireAdmin: true`.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit:** `feat(roster): add services for bulk roster entry`

### Task 4: Create actions return ids

**Files:**
- Modify: `apps/web/src/app/(app)/admin/create-team/actions.ts` (final redirect), `apps/web/src/app/(app)/league/admin/actions.ts`, `apps/web/src/app/(app)/league/admin/LeagueAdminClient.tsx`
- Test: `apps/web/src/app/(app)/league/admin/__tests__/team-links.test.tsx`, `apps/web/src/app/(app)/admin/create-team/__tests__/actions.test.ts`

**Interfaces (produces):**
```ts
createLeagueManagedTeamAction(leagueId, name, divisionId?): Promise<{ error: string } | { teamId: string }>
```
Links: create team → `/teams/{id}/roster/add?new=1`; league team → `/league/admin/teams/{id}/add?leagueId={L}&new=1`; opponent → `/league/admin/opponent-teams/{id}/add?leagueId={L}&new=1`.

- [ ] **Step 1: Write failing tests:** each of the three creates goes to its link; a failed create stays and shows its error; admins see a roster link on every team (`/league/admin/teams/{id}?leagueId={L}` for real teams); managers see plain text for real teams.
- [ ] **Step 2: Run:** `pnpm --filter web test team-links create-team`. Expected: FAIL.
- [ ] **Step 3: Implement.** The client uses `router.push` after a create.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit:** `feat(teams): open the roster step after creating a team`

### Task 5: The table

**Files:**
- Create: `apps/web/src/components/roster/RosterEntryTable.tsx`
- Test: `apps/web/src/components/roster/__tests__/RosterEntryTable.test.tsx`

**Interfaces:**
- Consumes: Task 1.
- Produces:
```ts
type RosterSaveResult = { ok: true } | { ok: false; error: string; playerId?: string };
RosterEntryTable(props: { kind: RosterEntryKind; teamName: string; isNewTeam: boolean;
  existing: { firstName: string; lastName: string; jersey: string | null }[];
  onSave: (rows: RosterEntryRow[]) => Promise<RosterSaveResult>; doneHref: string })
```

- [ ] **Step 1: Write failing tests:** typing and saving sends non-blank rows; CSV upload fills the table without saving; file over 1 MB shows "Files can be up to 1 MB."; over 100 rows shows "You can add up to 100 players at a time."; pasting text with a tab or line break fills rows, one cell pastes normally; parsed rows replace blank rows and follow typed ones; errors block Save; a repeated name blocks Save until "Add anyway" is ticked; double-click saves once; a failed save keeps rows, marks `playerId`'s row and reuses ids on retry; a thrown save shows "Something went wrong. Your players are still here. Try again."; success opens `doneHref`; `isNewTeam` shows "Step 2 of 2" and "Skip for now", otherwise "Cancel"; leaving with unsaved rows asks first; opponent kind hides graduation year and switch throws.
- [ ] **Step 2: Run:** `pnpm --filter web test RosterEntryTable`. Expected: FAIL.
- [ ] **Step 3: Implement.** Row ids come from `crypto.randomUUID()` when a row is made. A ref guards against a second save. `beforeunload` covers closing the tab; Skip and Cancel use `confirm`.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit:** `feat(roster): add the roster entry table`

### Task 6: Pages and links

**Files:**
- Create under `apps/web/src/app/(app)/`: `teams/[teamId]/roster/add/{page.tsx,actions.ts,AddPlayersClient.tsx}`, `league/admin/teams/[teamId]/page.tsx`, `league/admin/teams/[teamId]/add/{page.tsx,actions.ts,AddPlayersClient.tsx}`, `league/admin/opponent-teams/[opponentTeamId]/add/{page.tsx,actions.ts,AddPlayersClient.tsx}`
- Modify: `teams/[teamId]/roster/page.tsx`, `league/admin/opponent-teams/[opponentTeamId]/page.tsx`, `CLAUDE.md`
- Test: `__tests__/page.test.tsx` beside each new page

**Interfaces:** Consumes Tasks 1, 3 and 5. Each action converts rows to schema input, calls its service, revalidates the roster path and returns `RosterSaveResult`.

| Page | Who | Otherwise | `doneHref` |
|---|---|---|---|
| Team add | `getRosterAccess().canManage` | 404 | `/teams/{id}/roster` |
| League team roster and add | League admin of an active member team | `/league/admin` | `/league/admin?leagueId={L}` when `new=1`, else the league team roster |
| Opponent add | League admin, league-owned, unlinked, not historical | `/league/admin` | Opponent roster |

Resolve the league with `resolveAdminLeague`, as the opponent page does. The league roster lists active players (number, name, position, bats, throws) with "Add players" and a back link. The team roster shows "Add several players" when `rosterAccess.canManage`; the opponent roster shows "Add players". Both open without `new=1`.

- [ ] **Step 1: Write failing tests** for every cell in the table above, a team from another league, and a failed roster read (throws to the error page).
- [ ] **Step 2: Run:** `pnpm --filter web test page.test`. Expected: FAIL.
- [ ] **Step 3: Implement**, and add a `RosterEntry` glossary row and the migration-before-web note to `CLAUDE.md`.
- [ ] **Step 4: Run:** `pnpm test && pnpm type-check && pnpm lint && pnpm build`. Expected: all pass.
- [ ] **Step 5: Commit:** `feat(roster): add bulk roster pages`
- [ ] **Step 6: Review:** run CodeRabbit (`~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`) and fix real problems.
