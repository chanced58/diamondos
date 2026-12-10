# Player Goals and Notes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Season goals (per team), personal goals (per login, shared with teams), a shared player
note thread and a coach-only note thread on every roster player, on web and mobile; plus linked
parents editing a child's recruiting page.

**Architecture:** Four new tables with RLS on and no policies, read and written only by
service-role services in `apps/web/src/lib/services/player-development/`. One access function
(`loadDevelopmentAccess`) decides everything. Web server actions and `/api/m/v1` routes are thin
wrappers. Mobile is online-only through react-query. The recruiting page gains an owner parameter
and a parent check.

**Tech Stack:** Supabase Postgres + pgTAP, Next.js 14 App Router (server actions), Expo Router v3
+ `@tanstack/react-query`, zod in `@baseball/shared`, jest.

**Spec:** `docs/superpowers/specs/2026-12-10-player-goals-and-notes-design.md` (read it first; this
plan does not repeat its rationale or its access table).

## Global Constraints

- Migration file: `supabase/migrations/20261220000000_player_goals_and_notes.sql`. Never edit
  earlier migrations. Never touch `game_events`.
- New tables: RLS enabled, **no policies**; every access through the service role.
- Services: `(db, actorUserId, input: unknown) → Promise<ServiceResult<T>>`, using `serviceOk`,
  `serviceError`, `invalidInput` from `apps/web/src/lib/services/result.ts`; validate with the
  shared zod schema first.
- "Coach" = active `team_members` row with `isCoachRole(role)` (`@baseball/shared`). Never use
  `getUserAccess().isCoach` (true for platform admins).
- A coach-section read or write by a non-coach answers `not_found` (never `forbidden`); responses
  to non-coaches omit the `coachNotes` key entirely.
- Limits: 30 season goals per player+team+season, 30 personal goals per login, note body 1–4000
  chars, titles 1–120, details ≤ 1000, notes page size 30.
- Category keys: `hitting`, `pitching`, `fielding_catching`, `baserunning`, `athleticism`,
  `attitude`, `academic`, `other`. Status keys: `active`, `achieved`, `dropped`.
- Edits carry `expectedUpdatedAt`; a mismatch answers `conflict` with "This changed since you
  opened it. Reload and try again."
- `reportError(area, error, context)` for failures with team, player and actor ids, never note
  bodies. Areas: `player-development.stats`, `player-development.write`.
- Web UI: themed Tailwind classes only, no `dark:` variants, no raw hex (`no-raw-colors` test).
  Mobile: colors via `useThemeColors`, `keyboardAppearance` via `useKeyboardAppearance`,
  `indicatorStyle` via `useScrollIndicatorStyle`.
- `/api/m/v1` responses only gain optional fields over time (AppVersionWarning rule).
- Conventional Commits; end commit messages with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A parent of two children** (one on this team, one on another) sees only the linked child on
   each team and gets both from `development-players`. Test in Task 3 and Task 8.
2. **A login on two teams** sees personal goals on both. Hiding them from one team leaves them on
   the other, and a team the player joins later sees them. Test in Task 5.
3. **A rate-stat goal with no sample** (0 PA, 0 outs) shows no progress, not `.000`, `NaN` or
   `Infinity`. Test in Task 2.
4. **A season goal deleted with notes attached:** the notes stay, unattached, and the list still
   loads. Test in Task 1 (pgTAP) and Task 7.
5. **Whitespace-only or 4001-character note bodies** are refused, and line breaks survive the
   round trip. Test in Task 2.

---

### Task 1: Schema, guards and types

**Files:**
- Create: `supabase/migrations/20261220000000_player_goals_and_notes.sql`
- Create: `supabase/tests/database/player-goals-and-notes.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (four tables, `player_profiles.updated_by`)

**Interfaces:**
- Produces: tables `player_season_goals`, `player_personal_goals`,
  `player_personal_goal_hidden_teams`, `player_notes`, column `player_profiles.updated_by`,
  with the columns, checks and indexes in the spec's Data model section.

- [ ] **Step 1: Write the pgTAP test** (style of `supabase/tests/database/league-awards*.test.sql`:
  `BEGIN; SELECT plan(N); … SELECT * FROM finish(); ROLLBACK;`). Seed two users, two teams, a
  season on each, one player on team 1. Assertions:
  - `has_table` for each of the four tables, and `has_column('player_profiles','updated_by')`.
  - For each table, as `authenticated` (`set local role authenticated; set local
    request.jwt.claims = '{"sub":"<user1>"}'`): `is_empty` on select, and `throws_ok` on insert
    with SQLSTATE `42501`.
  - `throws_ok` inserting a season goal whose `season_id` is team 2's season (guard trigger,
    SQLSTATE `P0001`, HINT `season_not_on_team`).
  - `throws_ok` on a note with both `season_goal_id` and `personal_goal_id` set (`23514`).
  - `throws_ok` on a note with `section = 'coach'` and `author_role = 'player'` (`23514`).
  - `throws_ok` on a note whose `season_goal_id` is a goal for another player (`P0001`, HINT
    `goal_not_on_player`).
  - `throws_ok` on a note whose `personal_goal_id` belongs to a login other than the player row's
    `user_id` (`P0001`, HINT `goal_not_on_player`).
  - `throws_ok` on a season goal with `metric` set and `target_value` null (`23514`).
  - Delete a season goal that a note points at; `is` the note's `season_goal_id` now null and the
    note still exists.
  - `updated_at` changes on update for goals and notes.

- [ ] **Step 2: Run it to verify it fails**
  Run: `supabase test db` (or the CI `database` job if Docker is unavailable; see the memory note on
  prod-only Supabase: do **not** apply to prod in this task).
  Expected: FAIL, missing tables.

- [ ] **Step 3: Write the migration.** Tables exactly as the spec's Data model. Guard triggers:
  `player_season_goals_guard` (season belongs to team: HINT `season_not_on_team`) and
  `player_notes_guard` (season goal matches `team_id` and `player_id`; personal goal's `user_id` =
  the note player's `players.user_id`: HINT `goal_not_on_player`). Shared `set_updated_at`-style
  triggers on goals and notes. Index `(team_id, player_id, section, created_at desc, id desc)` on
  `player_notes`, `(team_id, player_id, season_id, sort_order)` on season goals, `(user_id,
  sort_order)` on personal goals. `alter table … enable row level security` on all four; `revoke
  all … from anon, authenticated`.

- [ ] **Step 4: Run the pgTAP test**
  Expected: PASS, all assertions.

- [ ] **Step 5: Update the generated types** by hand (or `pnpm --filter @baseball/database gen-types`
  against a local stack), then `pnpm type-check`. Expected: no errors.

- [ ] **Step 6: Commit** `feat(db): add player goals and notes tables`

---

### Task 2: Shared constants, schemas and goal progress

**Files:**
- Create: `packages/shared/src/constants/player-goals.ts`
- Create: `packages/shared/src/validation/player-development.ts`
- Create: `packages/shared/src/utils/goal-progress.ts`
- Modify: `packages/shared/src/index.ts` (export the three)
- Test: `packages/shared/src/utils/__tests__/goal-progress.test.ts`,
  `packages/shared/src/validation/__tests__/player-development.test.ts`

**Interfaces:**
- Produces:
  - `GOAL_CATEGORIES: readonly { key: GoalCategory; label: string }[]`, `type GoalCategory`,
    `GOAL_STATUSES`, `type GoalStatus`, `GOAL_LIMIT = 30`, `NOTE_MAX_LENGTH = 4000`,
    `NOTES_PAGE_SIZE = 30`.
  - `GOAL_STAT_METRICS: readonly GoalStatMetric[]` where `GoalStatMetric = { key: GoalMetricKey;
    label: string; kind: 'batting' | 'pitching'; better: 'higher' | 'lower'; format: 'rate3' | 'pct'
    | 'count' | 'era2' }`. Keys: `avg`, `obp`, `slg`, `ops`, `k_pct`, `walks`, `hits`, `home_runs`,
    `rbi`, `stolen_bases`, `era`, `whip`, `strikeouts_p`, `k_per_n`, `bb_per_n`.
  - `metricValue(key: GoalMetricKey, batting: BattingStats | null, pitching: PitchingStats | null,
    statInnings: number): number | null`. Rates need a sample: batting rates and `k_pct` null when
    `plateAppearances === 0`; `era`, `whip`, `k_per_n`, `bb_per_n` null when
    `inningsPitchedOuts === 0`. `k_per_n = strikeouts * statInnings * 3 / inningsPitchedOuts`,
    `bb_per_n` likewise with `walksAllowed`. `stolen_bases` reads `stolenBases ?? 0`. A missing row →
    `null` for rates, `0` for counts.
  - `goalProgress(metric: GoalStatMetric, current: number | null, target: number):
    { current: number | null; target: number; fraction: number | null; met: boolean }`.
    Higher: `fraction = clamp(current / target, 0, 1)`. Lower: `met = current <= target`, and
    `fraction = clamp(target / current, 0, 1)` (1 when `current === 0`). `current === null` →
    `fraction null, met false`.
  - `formatGoalMetric(metric: GoalStatMetric, value: number): string` (`rate3` → `.400`, `pct` →
    `12%`, `era2` → `3.21`, `count` → integer).
  - Zod input schemas (all ids `z.string().uuid()`): `developmentQuerySchema {teamId, playerId,
    seasonId?}`, `createSeasonGoalSchema {teamId, playerId, seasonId, title, details?, category,
    metric?, targetValue?}` (refine: metric ⇔ targetValue), `updateSeasonGoalSchema {teamId,
    playerId, goalId, expectedUpdatedAt, title?, details?, category?, metric?, targetValue?,
    status?}`, `deleteSeasonGoalSchema {teamId, playerId, goalId}`, `moveSeasonGoalSchema {teamId,
    playerId, goalId, direction: 'up' | 'down'}`, `personalGoalsQuerySchema {playerUserId}`,
    `createPersonalGoalSchema {playerUserId, title, details?, targetDate?}` (`YYYY-MM-DD`),
    `updatePersonalGoalSchema {playerUserId, goalId, expectedUpdatedAt, title?, details?,
    targetDate?, status?}`, `deletePersonalGoalSchema {playerUserId, goalId}`,
    `setPersonalGoalsHiddenSchema {playerUserId, teamId, hidden: boolean}`, `listNotesSchema
    {teamId, playerId, section: 'shared' | 'coach', cursor?}` (cursor = `${createdAt}|${id}`),
    `createNoteSchema {teamId, playerId, section, body, seasonGoalId?, personalGoalId?}` (refine:
    not both), `updateNoteSchema {teamId, playerId, noteId, expectedUpdatedAt, body}`,
    `deleteNoteSchema {teamId, playerId, noteId}`. Bodies: `.trim()` for emptiness check only. The
    stored body keeps the user's line breaks; reject when `body.trim().length === 0` with "Write a
    note first." and when `> 4000` with "Notes are at most 4000 characters."
  - Response schemas for mobile: `playerDevelopmentResponseSchema`, `noteSchema`,
    `notesPageResponseSchema {notes, nextCursor: string | null}`, `personalGoalsResponseSchema`,
    `developmentPlayersResponseSchema`. Field shapes:
    - `seasonGoal {id, title, details, category, metric, targetValue, status, createdByRole,
      createdByName, updatedAt, progress: {current, target, fraction, met} | null, canEdit,
      canDelete}`
    - `personalGoal {id, title, details, targetDate, status, updatedAt, canEdit}`
    - `note {id, section, body, authorName, authorRole, seasonGoalId, personalGoalId, createdAt,
      updatedAt, canEdit, canDelete}`
    - `playerDevelopment {player: {id, firstName, lastName, userId: string | null}, seasons: {id,
      name, isActive}[], seasonId: string | null, seasonGoals, personalGoals: {state: 'shown' |
      'no_login' | 'hidden', goals, canAdd, canHide, hidden}, sharedNotes: notesPage, coachNotes?:
      notesPage, can: {addSeasonGoal, addSharedNote, isCoach}}`
    - `developmentPlayer {teamId, teamName, playerId, firstName, lastName, relation: 'self' |
      'child'}`
  - Exported TS types (`z.infer` of the response schemas): `SeasonGoal`, `PersonalGoal`,
    `PlayerNote`, `NotesPage`, `PlayerDevelopment`, `DevelopmentPlayer`. Later tasks use these
    names.

- [ ] **Step 1: Write the failing tests.**
  - `goalProgress`: `obp` .392 → .400 gives `fraction` ≈ .98, `met` false; .41 gives `met` true,
    `fraction` 1. `k_pct` .14 target .12 (lower) gives `met` false and `fraction` ≈ .857; .10
    gives `met` true. `current` null gives `fraction` null, `met` false.
  - `metricValue`: a batting row with 0 PA returns `null` for `avg`, `obp`, `k_pct` and `0` for
    `hits`; a pitching row with 0 outs returns `null` for `era`; `k_per_n` with 9 K over 21 outs at
    `statInnings` 9 is `11.57` to 2 dp. No result is `NaN` or `Infinity` for any key over empty
    rows (loop all keys).
  - Schemas: `createNoteSchema` refuses `'   \n '` with "Write a note first." and 4001 chars with
    the max message, accepts 4000 chars, and keeps `'line one\nline two'` byte for byte; it refuses
    both goal ids together. `createSeasonGoalSchema` refuses `metric` without `targetValue`.
- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- goal-progress player-development`.
  Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the three files to the interfaces above; export from `index.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(shared): add player goal constants, schemas and progress`

---

### Task 3: Access

**Files:**
- Create: `apps/web/src/lib/services/player-development/authorize.ts`
- Test: `apps/web/src/lib/services/player-development/__tests__/authorize.test.ts`

**Interfaces:**
- Consumes: `getPlayerAccess` (`@/lib/roster-access`), `isCoachRole`.
- Produces:
  ```ts
  export interface DevelopmentAccess {
    canView: boolean;
    isCoach: boolean;              // team_members role via isCoachRole, never platform admin
    isPlayer: boolean;             // players.user_id = actor, row active on the team
    isParent: boolean;             // parent link + active row + actor active team member
    canDeleteAnyNote: boolean;     // head_coach or athletic_director
    playerUserId: string | null;
    personalGoalsHidden: boolean;  // hidden-teams row for (playerUserId, teamId)
    actorName: string;             // for author_name; "First Last" from user_profiles
  }
  export async function loadDevelopmentAccess(db: SupabaseClient, teamId: string, playerId: string,
    actorUserId: string): Promise<DevelopmentAccess>;
  export async function canActForPlayerLogin(db: SupabaseClient, actorUserId: string,
    playerUserId: string): Promise<{ allowed: boolean; isPlayer: boolean }>;
  ```
  "Row active on the team" = `players.is_active` and an active `player_team_memberships` row for
  `(player_id, team_id)`. `canActForPlayerLogin` is true for the login itself, or for a parent with
  a `parent_player_links` row to an active `players` row whose `user_id` = `playerUserId`, **and**
  an active `team_members` row on that row's team.

- [ ] **Step 1: Write the failing tests** (mock `getPlayerAccess` like
  `roster/__tests__/player-documents.test.ts` mocks `getRosterAccess`; `fakeDb` from
  `../../__tests__/fake-db`):
  - a head coach gets `isCoach` and `canDeleteAnyNote`; an assistant gets `isCoach` without
    `canDeleteAnyNote`.
  - a platform admin with no team role gets `canView` true and `isCoach` **false**.
  - a scorekeeper and a league admin get `canView` true, `isCoach` false.
  - the player on an active row gets `isPlayer`; the same player with `is_active = false` gets
    `isPlayer` false and `canView` false.
  - a parent with a link but an inactive `team_members` row gets `isParent` false and `canView`
    false.
  - **Review Focus 1:** a parent linked to child A on this team and child B on another team gets
    `isParent` for A and `canView` false for B on this team.
  - `personalGoalsHidden` true when the hidden-teams row exists.
  - `canActForPlayerLogin`: self → allowed + `isPlayer`; linked active parent → allowed; removed
    parent (inactive membership) → not allowed; link to an inactive row only → not allowed.
- [ ] **Step 2: Run** `pnpm --filter web test -- player-development/__tests__/authorize`. Expected:
  FAIL.
- [ ] **Step 3: Implement.** Start from `getPlayerAccess`; when it returns `canView` for a player or
  parent, recheck the active row and (parent) active membership and drop `canView` when they fail.
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(player-development): add access rules`

---

### Task 4: Season goals service

**Files:**
- Create: `apps/web/src/lib/services/player-development/season-goals.ts`
- Test: `…/player-development/__tests__/season-goals.test.ts`

**Interfaces:**
- Consumes: `loadDevelopmentAccess`, the Task 2 schemas.
- Produces: `createSeasonGoal`, `updateSeasonGoal`, `deleteSeasonGoal`, `moveSeasonGoal`, each
  `(db, actorUserId, input: unknown) → Promise<ServiceResult<{ goalId: string }>>`.

Rules (spec access table): create = coach or player (`created_by_role` `coach` / `player`); edit,
status, move and delete = any coach, or the player on goals with `created_by_role = 'player'`.
The season must belong to the team; refuse at 30 (`conflict`, "This player already has 30 goals
this season.").

- [ ] **Step 1: Write the failing tests:** coach creates (role `coach`); player creates (role
  `player`); parent create → `forbidden`; staff create → `forbidden`; player edits a coach goal →
  `forbidden`; coach edits a player goal → ok; 31st goal → `conflict`; stale `expectedUpdatedAt` →
  `conflict` before any update call (assert no `player_season_goals.update` in `calls`); a goal
  id from another player → `not_found`; season of another team → `invalid`.
- [ ] **Step 2: Run** the test file. Expected: FAIL.
- [ ] **Step 3: Implement.** `moveSeasonGoal` swaps `sort_order` with the neighbor (two updates;
  ordering ties broken by `created_at`).
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(player-development): add season goals service`

---

### Task 5: Personal goals service

**Files:**
- Create: `apps/web/src/lib/services/player-development/personal-goals.ts`
- Test: `…/__tests__/personal-goals.test.ts`

**Interfaces:**
- Consumes: `canActForPlayerLogin`.
- Produces: `listPersonalGoals(db, actor, input) → ServiceResult<{ goals: PersonalGoal[]; teams:
  { teamId: string; teamName: string; hidden: boolean }[]; canHide: boolean }>` (`teams` = teams
  with an active roster row for the login; `canHide` = `isPlayer`), `createPersonalGoal`,
  `updatePersonalGoal`, `deletePersonalGoal` → `{ goalId }`, `setPersonalGoalsHidden` → `{ teamId,
  hidden }`.

- [ ] **Step 1: Write the failing tests:** player and active parent create/edit/delete; removed
  parent → `forbidden`; a coach → `forbidden` (coaches read through Task 7 only); 31st →
  `conflict`; stale `expectedUpdatedAt` → `conflict`; `setPersonalGoalsHidden` by a parent →
  `forbidden`; by the player for a team they're not on → `not_found`; hide inserts the row, show
  deletes it. **Review Focus 2:** a login with rows on teams A and B: hiding from A lists A
  hidden and B shown.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(player-development): add personal goals service`

---

### Task 6: Notes service

**Files:**
- Create: `apps/web/src/lib/services/player-development/player-notes.ts`
- Test: `…/__tests__/player-notes.test.ts`

**Interfaces:**
- Produces: `listPlayerNotes(db, actor, input) → ServiceResult<NotesPage>`,
  `createPlayerNote → { noteId }`, `updatePlayerNote → { noteId }`, `deletePlayerNote → { noteId }`.
  Also `export async function readNotesPage(db, access: DevelopmentAccess, teamId, playerId,
  section, cursor?, actorUserId): Promise<NotesPage>` for Task 7.

Rules: `section 'coach'` needs `isCoach` (else `not_found`). Shared writers: coach, player, parent
(`author_role` accordingly); readers: `canView`. Edit = author only. Delete = author, or
`canDeleteAnyNote`. A named goal must be this team+player's season goal or this player's login's
personal goal (`invalid` otherwise). `author_name` = `access.actorName`. Page: 30, newest first,
cursor on `(created_at, id)`.

- [ ] **Step 1: Write the failing tests:** parent lists `coach` → `not_found`; staff, league admin,
  player lists `coach` → `not_found`; coach lists and creates `coach`; player creates `shared`
  (role `player`); parent creates `shared` (role `parent`); staff create → `forbidden`; non-author
  edit → `forbidden`; head coach deletes a player's note → ok; assistant deletes a player's note →
  `forbidden`; season goal of another player → `invalid`; paging returns `nextCursor` at 30 and
  null below; a body with `\n` is stored unchanged.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(player-development): add player notes service`

---

### Task 7: Development loader

**Files:**
- Create: `apps/web/src/lib/services/player-development/load-development.ts`
- Test: `…/__tests__/load-development.test.ts`

**Interfaces:**
- Consumes: `loadDevelopmentAccess`, `readNotesPage`, `loadTeamSeasonStats(db, teamId,
  { seasonId, includeCatcher: false, includeOpponents: false })`, `metricValue`, `goalProgress`.
- Produces: `loadPlayerDevelopment(db, actorUserId, input) → ServiceResult<PlayerDevelopment>`
  (shape in Task 2).

Season: `input.seasonId` when it is one of the team's seasons, else the active one, else the
newest; `seasonId: null` when the team has none (then `seasonGoals: []`, `can.addSeasonGoal`
false). Personal goals `state`: `no_login` when `players.user_id` is null; `hidden` when hidden
from this team (and then `goals: []` for everyone but the player, who still sees them with
`hidden: true` so they can show them again); else `shown`. Stats load failure → goals with
`progress: null` and `reportError('player-development.stats', …)`.

- [ ] **Step 1: Write the failing tests:** non-coach response has **no** `coachNotes` key
  (`expect('coachNotes' in data).toBe(false)`); coach response has it; `canView` false →
  `not_found`; season defaulting (requested other team's season id → active); no seasons →
  `seasonId` null; stats loader throwing → progress null and the reportError mock called once;
  `no_login` and `hidden` states; per-item `canEdit` / `canDelete` match Task 4/6 rules for a
  player viewer. **Review Focus 4:** a note whose `season_goal_id` is null after its goal was
  deleted loads with `seasonGoalId: null`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(player-development): load a player's goals and notes`

---

### Task 8: Mobile API routes

**Files:** (each a thin wrapper like `teams/[teamId]/players/[playerId]/route.ts`:
`requireApiUser`, `readJsonBody`, `serviceResponse`; path params override body fields)
- Create: `apps/web/src/app/api/m/v1/teams/[teamId]/players/[playerId]/development/route.ts` (GET
  `?seasonId=`)
- Create: `…/[playerId]/season-goals/route.ts` (POST), `…/season-goals/[goalId]/route.ts`
  (PATCH, DELETE), `…/season-goals/[goalId]/move/route.ts` (POST `{ direction }`)
- Create: `…/[playerId]/notes/route.ts` (GET `?section=&cursor=`, POST),
  `…/notes/[noteId]/route.ts` (PATCH, DELETE)
- Create: `apps/web/src/app/api/m/v1/players/[userId]/personal-goals/route.ts` (GET, POST),
  `…/personal-goals/[goalId]/route.ts` (PATCH, DELETE),
  `…/personal-goals/hidden-teams/[teamId]/route.ts` (PUT `{ hidden }`)
- Create: `apps/web/src/app/api/m/v1/me/development-players/route.ts` (GET)
- Create: `apps/web/src/lib/services/player-development/development-players.ts`:
  `listDevelopmentPlayers(db, actorUserId) → ServiceResult<{ players: DevelopmentPlayer[] }>`:
  the actor's own active rows (`relation 'self'`) and each linked child's active row on a team
  where the actor is an active member (`'child'`), sorted by team name then last name.
- Test: `apps/web/src/app/api/m/v1/teams/[teamId]/players/__tests__/development-routes.test.ts`,
  `apps/web/src/app/api/m/v1/players/__tests__/personal-goals-routes.test.ts`,
  `…/player-development/__tests__/development-players.test.ts`

- [ ] **Step 1: Write the failing tests** in the style of
  `teams/[teamId]/players/__tests__/routes.test.ts`: each route 401s without a bearer, passes path
  params into the service input (asserting the mocked service's argument), and maps a `not_found`
  result to 404. `listDevelopmentPlayers`: **Review Focus 1:** a parent of two children on two
  teams gets both rows with `relation 'child'`; a removed parent gets neither.
- [ ] **Step 2: Run** the three files. Expected: FAIL.
- [ ] **Step 3: Implement** the routes and `listDevelopmentPlayers`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): add player goals and notes routes`

---

### Task 9: Web Goals & notes section and the personal goals page

**Files:**
- Create: `apps/web/src/app/(app)/teams/[teamId]/roster/[playerId]/development-actions.ts`
  (server actions wrapping Tasks 4–7: `loadDevelopmentAction`, `createSeasonGoalAction`,
  `updateSeasonGoalAction`, `deleteSeasonGoalAction`, `moveSeasonGoalAction`,
  `listNotesAction`, `createNoteAction`, `updateNoteAction`, `deleteNoteAction`,
  `createPersonalGoalAction`, `updatePersonalGoalAction`, `deletePersonalGoalAction`,
  `setPersonalGoalsHiddenAction`; each resolves the cookie user, calls the service with the
  service-role client, `revalidatePath` of the player page on success, returns the ServiceResult)
- Create: `apps/web/src/components/player-development/GoalsAndNotes.tsx` (client; props
  `initial: PlayerDevelopment`, `teamId`, `playerId`) with children `SeasonGoalsCard.tsx`,
  `PersonalGoalsCard.tsx`, `NotesThread.tsx` (props `section`, `page`, `canPost`, `goals` for the
  "about" picker), `GoalForm.tsx`
- Modify: `apps/web/src/app/(app)/teams/[teamId]/roster/[playerId]/page.tsx`: call
  `loadPlayerDevelopment` and render `<GoalsAndNotes>` above "Development Notes" (only when
  `ok`). Do not use the page's existing coach flag for anything new.
- Create: `apps/web/src/app/(app)/players/me/goals/page.tsx`: personal goals for the signed-in
  user (`listPersonalGoals`), the team hide/show switches, reusing `PersonalGoalsCard` in
  account mode.
- Test: `apps/web/src/components/player-development/__tests__/GoalsAndNotes.test.tsx`

Layout per the spec's Web UI sketch: two columns for the threads at ≥ 768px, stacked below.
Coach notes card: a lock icon, the label "Coach notes · only coaches see this", and a tinted
surface (`bg-amber-50 border-amber-200`, themed). No seasons: "Season goals need a season." plus,
for coaches, a link to `/teams/[teamId]/admin/seasons`. The personal goals card links the player
(and a parent, to `/players/profile/<userId>/goals`) to `/players/me/goals`. No login: "Personal goals appear once <first name> accepts
their invitation." Delete shows an inline Undo for 6 s (re-create on undo).

- [ ] **Step 1: Write the failing component tests** (React Testing Library, as other web
  component tests): coach notes card absent when `initial.coachNotes` is undefined, present with
  its label otherwise; "Add goal" absent when `can.addSeasonGoal` false; the no-season and
  no-login messages render; a progress goal shows `.392 → .400`.
- [ ] **Step 2: Run** `pnpm --filter web test -- GoalsAndNotes`. Expected: FAIL.
- [ ] **Step 3: Implement** the actions, components and both pages.
- [ ] **Step 4: Run** the test, then `pnpm --filter web test -- no-raw-colors`. Expected: PASS.
- [ ] **Step 5: Manually check** with the dev server (`pnpm dev:web`) if local sign-in works; if it
  doesn't (see the local E2E memory note), say so in the task report rather than claiming it was
  checked.
- [ ] **Step 6: Commit** `feat(web): add goals and notes to the player page`

---

### Task 10: Parents edit the recruiting page

**Files:**
- Create: `apps/web/src/lib/player-profile-access.ts`: `canEditRecruitingProfile(db, actorUserId,
  ownerUserId): Promise<boolean>` (delegates to `canActForPlayerLogin`)
- Create: `apps/web/src/lib/player-profile-load.ts`: `loadRecruitingProfileForEditor(db,
  ownerUserId) → { profile, highlights, photos, proStatus, firstName, lastName, lastEditedBy:
  { name: string; at: string } | null }`, reading with the service role. `lastEditedBy` is set
  only when `updated_by` is someone other than the owner.
- Modify: `apps/web/src/app/(app)/players/me/actions.ts`: every exported action takes an optional
  `ownerUserId` (FormData field `ownerUserId`, or a second argument for the non-form ones),
  defaulting to the signed-in user. Each checks `canEditRecruitingProfile`, runs `getPlayerPro`
  on the owner, uses the owner id for storage paths and writes, and sets `updated_by` to the
  actor on every profile write.
- Modify: `apps/web/src/app/(app)/players/me/page.tsx`: use `loadRecruitingProfileForEditor`;
  show "Last edited by <name>, <date>" when set.
- Create: `apps/web/src/app/(app)/players/profile/[userId]/page.tsx` (404 unless
  `canEditRecruitingProfile`; same editor components with `ownerUserId` threaded through as a
  prop to each editor component, which adds the hidden field) and `…/[userId]/goals/page.tsx`
  (the Task 9 personal goals page for that login).
- Modify: the editor components (`ProfileEditor`, `PublishToggle`, `HighlightsManager`,
  `GalleryManager`, `PhotoUpload`, `CreateProfileForm`) to accept optional `ownerUserId`.
- Modify: the roster player page: for a parent viewer of a player with a login, a "Recruiting
  page" link to `/players/profile/<userId>` and "Personal goals" to `…/goals`.
- Modify: `apps/web/src/components/layout/Sidebar.tsx` (next to the existing `hasPlayerProfile` →
  "My Profile" item) and the app layout that feeds it: a new prop `childProfiles: { userId:
  string; firstName: string }[]`, one item each labelled `Recruiting: <first name>` linking to
  `/players/profile/<userId>`. The layout computes it with `listEditableChildProfiles(db, userId)`,
  added to `player-profile-access.ts`: the children with a login that `canEditRecruitingProfile`
  allows, deduplicated by login.
- Modify: `apps/web/src/lib/app-paths.ts`: confirm `/players/me` is listed per subfolder; add
  `/players/profile` (CLAUDE.md: `(app)/players` is listed per subfolder because of
  `(auth)/players/signup`). The disk-walk test enforces it.
- Test: `apps/web/src/lib/__tests__/player-profile-access.test.ts`,
  `apps/web/src/app/(app)/players/me/__tests__/actions-owner.test.ts`

- [ ] **Step 1: Write the failing tests:** access: owner yes, linked active parent yes, removed
  parent no, unrelated user no. `listEditableChildProfiles`: one entry per child login even when
  the child has rows on two teams; a child without a login is left out. Actions: a parent's `updateProfileAction` with `ownerUserId`
  writes the owner's row with `updated_by` = the parent; Pro is checked on the owner (mock
  `getPlayerPro` and assert its argument); an unrelated user with `ownerUserId` gets an error and
  no write; no `ownerUserId` behaves as before (existing tests stay green).
- [ ] **Step 2: Run** both files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** them plus the existing `players/me/__tests__` and the app-paths disk-walk
  test. Expected: PASS.
- [ ] **Step 5: Commit** `feat(players): let linked parents edit a child's recruiting page`

---

### Task 11: Mobile screens

**Files:**
- Create: `apps/mobile/src/features/player-development/development-api.ts`: `useDevelopment(teamId,
  playerId, seasonId?)`, `useNotes(teamId, playerId, section)` (infinite query on `nextCursor`),
  `useDevelopmentPlayers()`, and mutations for every Task 8 route, each invalidating the
  development query. Responses parsed with the Task 2 response schemas via `apiClient`.
- Create: `apps/mobile/src/features/player-development/GoalsScreen.tsx` (segments Goals / Player
  section / Coach notes; Coach notes rendered only when `data.coachNotes` is present; season
  picker; goal add/edit sheet; note composer with goal picker; long-press edit/delete gated by
  `canEdit` / `canDelete`)
- Create: `apps/mobile/app/(tabs)/more/roster/[playerId]/goals.tsx` (renders `GoalsScreen` for the
  active team)
- Create: `apps/mobile/app/(tabs)/more/goals/index.tsx` and `…/goals/[teamId]/[playerId].tsx`
  (list from `useDevelopmentPlayers`, grouped by team; one row → `router.replace` straight to it;
  the detail renders `GoalsScreen` with the route's team, not the active team)
- Modify: `apps/mobile/app/(tabs)/more/roster/[playerId]/index.tsx`: a "Goals & notes" row
  pushing `goals`
- Modify: `apps/mobile/app/(tabs)/more/index.tsx`: a "Goals" row shown when
  `useDevelopmentPlayers()` returns at least one row (hidden while loading or on error)
- Test: `apps/mobile/src/features/player-development/__tests__/development-api.test.ts`,
  `…/__tests__/GoalsScreen.test.tsx`

- [ ] **Step 1: Write the failing tests:** API: paths and bodies per route (mock `apiClient`
  as `features/roster/__tests__/documents-api.test.ts` does); `useNotes` passes `cursor`.
  Screen: Coach notes segment absent without `coachNotes`, present with it; no-season and
  no-login messages; a note's line breaks render.
- [ ] **Step 2: Run** `pnpm --filter mobile test -- player-development`. Expected: FAIL.
- [ ] **Step 3: Implement.** Online-only, no WatermelonDB changes; offline shows the standard
  `describeApiError` message.
- [ ] **Step 4: Run** the tests and `pnpm --filter mobile test -- no-raw-colors`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(mobile): add goals and notes screens`

---

### Task 12: Docs and full verification

**Files:**
- Modify: `CLAUDE.md`: a **PlayerDevelopment** glossary row (tables; the access table in one
  paragraph; `services/player-development/`; the routes; the web section, `/players/me/goals`,
  `/players/profile/[userId]`; the mobile screens; coach notes never leave coaches; parents edit
  the recruiting page with an active membership). Add a Database bullet for migration
  `20261220000000` ("apply before deploying the web code that reads it; mobile builds call the new
  routes, so deploy the web first"). Extend the **PlayerPro** row with the parent rule and
  `updated_by`.

- [ ] **Step 1: Update CLAUDE.md** as above.
- [ ] **Step 2: Run** `pnpm type-check && pnpm lint && pnpm test`. Expected: all pass. Report any
  failure verbatim; don't claim success otherwise.
- [ ] **Step 3: Run** CodeRabbit (`~/.local/bin/coderabbit review --agent --committed --base main
  -c CLAUDE.md`) and fix real findings.
- [ ] **Step 4: Commit** `docs: describe player goals and notes`

Before merging, the migration must be applied to the production database (the project's only
Supabase environment). That's the user's call, after confirming the target. Merging to `main`
auto-deploys the web.
