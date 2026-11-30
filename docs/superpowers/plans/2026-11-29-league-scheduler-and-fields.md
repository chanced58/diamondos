# League Scheduler and Playing Fields Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** League and organization admins save playing fields, assign league games to them without double-booking, and build a season schedule from settings as a draft they review and publish.

**Architecture:** A `playing_fields` table owned by an organization or a standalone league; `league_games` gains a field, a length and an exclusion constraint. A pure generator in `@baseball/shared` turns settings into placed games; drafts live in two tables; one SQL function creates league games (one or many) in a single transaction. Web services follow the existing `(db, actorUserId, input) → ServiceResult` pattern behind server actions.

**Tech Stack:** Postgres (Supabase migrations, pgTAP), TypeScript, zod, Next.js 14 App Router, jest.

**Spec:** `docs/superpowers/specs/2026-11-29-league-scheduler-and-fields-design.md` — read it first; this plan does not repeat its reasoning.

## Global Constraints

- Applies only to leagues with `schedules_games = true`.
- Never run `supabase` CLI / Docker locally. pgTAP tests are written here and run in CI (`database` job). Applying migrations to production is a separate step that needs Chance's explicit confirmation; do not apply them as part of a task.
- Before the migration that drops `league_fields`, `league_schedule_templates`, `league_schedule_slots` is applied anywhere, confirm they hold no rows; if any do, stop and ask.
- No WatermelonDB schema change. No mobile UI.
- Services: validate input with a zod schema from `packages/shared/src/validation/`, authorize with `authorizeLeagueStaff` (`apps/web/src/lib/services/league-admin/authorize.ts`), return `ServiceResult`; never throw. Mutations need `requireAdmin: true`; reads allow managers.
- Typed date + time → instant only through `zonedDateTimeToUtc` (`@baseball/shared`); render with `formatInTimeZone` / `utcToZonedDateTime`.
- Web UI: themed Tailwind classes only (no raw hex, no `dark:`); the `no-raw-colors` test must pass. New route folders under `(app)/league/admin` are already covered by `THEMED_PATH_PREFIXES` (`/league`).
- Field display name: `park_name – name` (en dash, spaces) when a park is set, else `name`.
- Default game length 120 minutes. Days of week are `0` (Sunday) … `6` (Saturday). Weeks run Monday–Sunday in the field's time zone.
- Conventional Commits; commit after each task; end commit messages with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- After each migration task, hand-edit `packages/database/src/types/supabase.ts` to match (types cannot be regenerated without a local stack).

## Review Focus

1. **More matchups than slots** — every required matchup is either placed, already scheduled, or listed in `unplaced`; none vanish. (Task 6)
2. **Odd number of teams** — the generator gives byes instead of failing or pairing a team with itself. (Task 5)
3. **Daylight-saving weekend** — a 9:00 window on the day clocks change still starts games at 9:00 local. (Task 4)
4. **Another league books the field between draft and publish** — publish creates nothing and names the clashing games. (Tasks 2, 9)
5. **Unusable settings** — a window shorter than the game length, close before open, no fields, end date before start: rejected with a message, or zero slots and everything unplaced, never a crash. (Tasks 4, 6)

---

### Task 1: Database — playing fields and field bookings

**Files:**
- Create: `supabase/migrations/20261130000001_playing_fields.sql`
- Create: `supabase/tests/database/playing-fields.test.sql`
- Modify: `packages/database/src/types/supabase.ts`

**Produces (names later tasks rely on):**
- Table `playing_fields(id, organization_id, league_id, name, park_name, address, latitude, longitude, place_id, time_zone not null, notes, is_active default true, created_by, created_at, updated_at)`; check exactly one of `organization_id` / `league_id`; unique index on `(coalesce(organization_id, league_id), lower(name)) where is_active`.
- `league_games.field_id uuid references playing_fields(id) on delete set null`, `duration_minutes int not null default 120 check (between 30 and 480)`, `ends_at timestamptz not null` (backfilled, then maintained by `before insert or update` trigger `league_games_set_ends_at`).
- Constraint `league_games_field_no_overlap`: `exclude using gist (field_id with =, tstzrange(scheduled_at, ends_at, '[)') with &&) where (field_id is not null and status <> 'cancelled')`.
- `can_league_use_field(p_league_id uuid, p_field_id uuid) returns boolean` (stable, security definer): true when the field's owner is the league's organization, or the league itself when it has none.
- Trigger on `league_games` (insert / update of `field_id`): raises with HINT `field_not_usable_by_league` when `can_league_use_field` is false.
- Attach: extend the existing league `organization_id` change handling so that when a league gains an organization its `playing_fields` rows get `organization_id` set and `league_id` null; on an active-name clash append ` (<league name>)`.
- Detach guard: setting `leagues.organization_id` to null raises HINT `league_has_games_on_organization_fields` when the league has a `scheduled` league game with `scheduled_at > now()` and non-null `field_id`; otherwise it nulls `field_id` on the league's remaining games.
- RLS on `playing_fields`: select for `is_league_staff` of any league that can use the field; no insert/update/delete policies.
- Drops `league_fields`, `league_schedule_templates`, `league_schedule_slots` (and their policies).

- [ ] **Step 1: Write `playing-fields.test.sql`** (follow `organizations.test.sql` for setup helpers). Assertions:
  - owner check rejects a row with both or neither owner;
  - two active fields named `Field 1` / `field 1` under one owner are refused; allowed once one is inactive;
  - two league games on one field at 09:00 and 10:00 with 120 minutes → second raises `23P01`; a cancelled first game does not block; games with null `field_id` never block;
  - `ends_at` equals `scheduled_at + 120 min` on insert and follows an update of `duration_minutes`;
  - two leagues in one organization cannot book the same field at overlapping times;
  - a standalone league's game cannot use another league's field (HINT `field_not_usable_by_league`);
  - attaching a league moves its fields to the organization, clash renamed;
  - detaching with a future scheduled game on a field raises HINT `league_has_games_on_organization_fields`; with only past/completed games it succeeds and nulls `field_id`;
  - a league manager can select usable fields; an authenticated coach cannot; nobody but service role can insert.
- [ ] **Step 2: Write the migration.** `create extension if not exists btree_gist` is already present (facility bookings); keep the statement idempotent.
- [ ] **Step 3: Update `supabase.ts`** for the new table, columns and function; remove the three dropped tables.
- [ ] **Step 4: Verify** — `pnpm type-check` passes (pgTAP runs in CI).
- [ ] **Step 5: Commit** — `feat(db): playing fields and league game field bookings`

### Task 2: Database — schedule drafts and atomic league game creation

**Files:**
- Create: `supabase/migrations/20261130000002_league_schedule_drafts.sql`
- Create: `supabase/tests/database/league-schedule-drafts.test.sql`
- Modify: `packages/database/src/types/supabase.ts`

**Produces:**
- `league_schedule_drafts(id, league_id, season text not null, settings jsonb not null, status text check in ('draft','published','discarded') default 'draft', created_by, created_at, updated_at, published_at)`; partial unique index on `(league_id) where status = 'draft'`.
- `league_schedule_draft_games(id, draft_id on delete cascade, home_team_id, away_team_id, field_id references playing_fields on delete set null, starts_at timestamptz not null, duration_minutes int not null, check home <> away)`.
- RLS: select for `is_league_staff(league_id)` on both; no client writes.
- Function, `security definer`, execute granted to `service_role` only:

```sql
create_league_games(
  p_league_id uuid, p_season text, p_actor uuid, p_games jsonb, p_draft_id uuid default null
) returns jsonb  -- [{ "league_game_id", "home_game_id", "away_game_id" }] in input order
```
  Each `p_games` element: `home_team_id, away_team_id, scheduled_at, time_zone, duration_minutes, field_id, venue_name, address, latitude, longitude, place_id, home_season_id, away_season_id, home_opponent_team_id, away_opponent_team_id` (`home_opponent_team_id` = the *away* team's roster record, set on the home row, and vice versa). For each: insert `league_games`, then the home `games` row (`location_type 'home'`, `scorer_side 'home'`) and away row (`'away'`, `paired_game_id` = home) with the same columns `createLeagueGame` writes today plus `address, latitude, longitude, place_id`, then back-link. Before inserting, raise HINT `team_double_booked`, DETAIL = the element's index, if either team has a non-cancelled league game overlapping `[scheduled_at, scheduled_at + duration)` (including earlier elements of the same call). When `p_draft_id` is given, set that draft `published`, `published_at = now()` in the same transaction; raise if it is not in `draft` status.

- [ ] **Step 1: Write the pgTAP test.** Assertions: a second `draft` row for one league is refused; three valid games produce 3 `league_games` and 6 `games` rows correctly paired and carrying `address`/`latitude`; a batch whose third game clashes with an existing field booking raises `23P01` and leaves **zero** new rows; a batch putting one team in two overlapping games raises HINT `team_double_booked`; with `p_draft_id` the draft ends `published`; `authenticated` cannot execute the function.
- [ ] **Step 2: Write the migration.**
- [ ] **Step 3: Update `supabase.ts`.**
- [ ] **Step 4: Verify** — `pnpm type-check`.
- [ ] **Step 5: Commit** — `feat(db): schedule drafts and transactional league game creation`

### Task 3: Shared — field and schedule contracts

**Files:**
- Create: `packages/shared/src/validation/playing-fields.ts`, `packages/shared/src/validation/league-schedule.ts`
- Create: `packages/shared/src/utils/playing-field.ts`
- Modify: `packages/shared/src/validation/league-games.ts`, the package's validation and utils index files
- Test: `packages/shared/src/utils/__tests__/playing-field.test.ts`, `packages/shared/src/validation/__tests__/league-schedule.test.ts`

**Produces:**

```ts
// utils/playing-field.ts
export function fieldDisplayName(field: { name: string; parkName?: string | null }): string;

// validation/playing-fields.ts  (all strict)
createPlayingFieldInputSchema  // { leagueId, name 1..100, parkName? ..100, address? ..300, latitude?, longitude?, placeId?, browserTimeZone?, notes? ..500 }
updatePlayingFieldInputSchema  // { leagueId, fieldId, ...same optionals, nullable to clear }
playingFieldIdInputSchema      // { leagueId, fieldId }
listPlayingFieldsInputSchema   // { leagueId, includeInactive?: boolean }

// validation/league-schedule.ts
export const scheduleSettingsSchema; export type ScheduleSettings = {
  season: string;                       // 1..50
  startDate: string; endDate: string;   // YYYY-MM-DD, end >= start, span <= 366 days
  daysPlayed: number[];                 // 0..6, non-empty, unique
  fields: { fieldId: string; windows: { day: number; opens: string; closes: string }[] }[]; // HH:MM, closes > opens, non-empty
  gameLengthMinutes: number;            // 30..480
  datesOff: string[];
  matchups: { mode: 'balanced'; gamesPerOpponent: number }                       // 1..10
          | { mode: 'division_weighted'; sameDivision: number; otherDivision: number }; // 1..10, 0..10
  allowDoubleheaders: boolean;
  maxGamesPerWeek: number | null;       // 1..14
};
generateScheduleInputSchema   // { leagueId, settings }
draftGameInputSchema          // { leagueId, draftGameId?, homeTeamId, awayTeamId, fieldId, date, time, durationMinutes } home != away
draftGameIdInputSchema        // { leagueId, draftGameId }
leagueIdInputSchema           // reuse if one exists
```
- `createLeagueGameInputSchema` gains `fieldId?: uuid`, `durationMinutes?: 30..480`, `season?: 1..50`; `timeZone` becomes optional (required by a refine only when `fieldId` is absent); refine: not both `fieldId` and `venueName`. `updateLeagueGameInputSchema` gains `fieldId?: uuid | null`, `durationMinutes?`, and `venueName` becomes nullable (null clears).

- [ ] **Step 1: Write failing tests.** `fieldDisplayName({name:'Field 2', parkName:'Riverside Park'})` → `'Riverside Park – Field 2'`; without park → `'Field 2'`. Settings schema rejects: `endDate < startDate`, empty `daysPlayed`, a window with `closes <= opens`, empty `fields`, `gameLengthMinutes: 20`; accepts `otherDivision: 0`. Create-league-game schema: accepts `fieldId` without `timeZone`; rejects neither; rejects `fieldId` + `venueName`.
- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- playing-field league-schedule` → FAIL.
- [ ] **Step 3: Implement and export.**
- [ ] **Step 4: Run** → PASS; `pnpm type-check`.
- [ ] **Step 5: Commit** — `feat(shared): playing field and schedule settings contracts`

### Task 4: Shared — slot builder

**Files:**
- Create: `packages/shared/src/utils/league-schedule/slots.ts`, `packages/shared/src/utils/league-schedule/types.ts`
- Test: `packages/shared/src/utils/league-schedule/__tests__/slots.test.ts`

**Produces:**

```ts
// types.ts
export type ScheduleField = { id: string; timeZone: string };
export type ScheduleSlot = { fieldId: string; startsAt: string; endsAt: string; localDate: string; weekKey: string }; // ISO instants; weekKey = Monday's local date
export type BookedGame = { fieldId: string | null; homeTeamId: string; awayTeamId: string; startsAt: string; endsAt: string; countsTowardMatchups: boolean };

// slots.ts
export function buildScheduleSlots(settings: ScheduleSettings, fields: ScheduleField[], booked: BookedGame[]): ScheduleSlot[];
```
Slots: for each date in range that is in `daysPlayed` and not in `datesOff`, for each chosen field with a window that day, pack back-to-back starts from `opens` while `start + gameLength <= closes` (local wall time via `zonedDateTimeToUtc`); drop any slot overlapping a `booked` game on that field; sort by `startsAt`, then `fieldId`. Fields in `settings.fields` missing from `fields` are skipped.

- [ ] **Step 1: Write failing tests.**
  - Sat window 09:00–17:00, 135-minute games, `America/Chicago`, one Saturday → starts 09:00, 11:15, 13:30 local (three; 15:45 would end 18:00).
  - Review Focus 3: 2027-03-14 (US clocks spring forward), window 09:00–13:00, 120 min → first `startsAt` is `2027-03-14T14:00:00.000Z`.
  - A date in `datesOff` and a weekday not in `daysPlayed` yield nothing.
  - A booked game 11:30–13:00 on the field removes the 11:15 slot only (the 09:00 slot ends at 11:15, so a booking from 11:00 would remove both).
  - Review Focus 5: window 09:00–10:00 with 120-minute games → `[]`.
  - `weekKey` for Sunday 2027-04-04 is `2027-03-29`.
- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- slots` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(shared): schedule slot builder`

### Task 5: Shared — required matchups

**Files:**
- Create: `packages/shared/src/utils/league-schedule/matchups.ts`
- Test: `packages/shared/src/utils/league-schedule/__tests__/matchups.test.ts`

**Produces:**

```ts
export type ScheduleTeam = { id: string; divisionId: string | null };
export type Matchup = { teamA: string; teamB: string; sameDivision: boolean; meeting: number }; // meeting 1..n for the pair
export function requiredMeetings(a: ScheduleTeam, b: ScheduleTeam, matchups: ScheduleSettings['matchups']): number;
/** Rounds in play order: each round is a set of matchups in which no team appears twice. Already-scheduled meetings are removed. */
export function buildMatchupRounds(teams: ScheduleTeam[], matchups: ScheduleSettings['matchups'], booked: BookedGame[], seed: number): Matchup[][];
```
`sameDivision` is true only when both `divisionId`s are non-null and equal; balanced mode ignores divisions. Rounds come from the circle method over the (seed-shuffled) team list, repeated up to the largest required count, keeping in pass *k* only pairs whose required count ≥ *k*; `booked` games with `countsTowardMatchups` reduce a pair's count from its last meetings first.

- [ ] **Step 1: Write failing tests.**
  - 4 teams, balanced 2 → 12 matchups total, each pair exactly twice, no team twice in a round.
  - Review Focus 2: 5 teams, balanced 1 → 10 matchups, every round has 2 games (one bye), no self-pairing.
  - 2 divisions of 3, weighted 2/1 → same-division pairs 2 each (12), cross pairs 1 each (9).
  - weighted 2/0 → no cross-division matchups.
  - A team with `divisionId: null` is `sameDivision: false` against everyone.
  - One booked A-vs-B game counting toward matchups, balanced 2 → A/B appears once.
  - Same seed → identical output; fewer than 2 teams → `[]`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(shared): balanced and division-weighted matchup rounds`

### Task 6: Shared — placement, checks and summary

**Files:**
- Create: `packages/shared/src/utils/league-schedule/generate.ts`, `check.ts`, `summary.ts`, `index.ts` (re-export; add to the package utils index)
- Test: `packages/shared/src/utils/league-schedule/__tests__/generate.test.ts`, `check.test.ts`, `summary.test.ts`

**Produces:**

```ts
export type PlannedGame = { homeTeamId: string; awayTeamId: string; fieldId: string; startsAt: string; durationMinutes: number };
export type GenerateInput = { teams: ScheduleTeam[]; fields: ScheduleField[]; settings: ScheduleSettings; booked: BookedGame[]; seed: number };
export type GenerateResult = { games: PlannedGame[]; unplaced: { teamA: string; teamB: string; sameDivision: boolean }[]; warnings: string[] };
export function generateLeagueSchedule(input: GenerateInput): GenerateResult;

export type DraftCheck = { blocking: 'field_overlap' | 'team_overlap' | null;
  flags: ('outside_window' | 'day_not_played' | 'date_off' | 'over_daily_limit' | 'over_weekly_limit')[] };
export function checkPlannedGame(game: PlannedGame, others: PlannedGame[], booked: BookedGame[], settings: ScheduleSettings, fields: ScheduleField[]): DraftCheck;

export type TeamScheduleSummary = { teamId: string; games: number; home: number; away: number; sameDivision: number; otherDivision: number; doubleheaders: number; required: number };
export function summarizeSchedule(teams: ScheduleTeam[], settings: ScheduleSettings, games: PlannedGame[], booked: BookedGame[]): TeamScheduleSummary[];
```

Placement (the algorithm the signature does not determine): take rounds in order and slots in time order; keep a cursor so round *n+1* never starts before the first slot after round *n*'s last placed game. For each matchup pick the lowest-cost free slot that satisfies the hard rules — team has no overlapping game; per-day limit 1, or 2 when `allowDoubleheaders` and the day's other game is a different opponent; `maxGamesPerWeek` by `weekKey`. Cost, in order: a doubleheader (large penalty, larger for a team whose doubleheader count exceeds the league minimum or who had one the previous `weekKey`; smaller when the second game is the adjacent slot at the same park), then days since the cursor, then the team's use of that field and of that start time. Home team: the one with fewer home games so far; ties → opposite of the pair's previous meeting; else seeded. A matchup with no legal slot goes to `unplaced`. Warnings: weighted mode with fewer than two divisions; zero slots; teams fewer than 2.

- [ ] **Step 1: Write failing tests.** A helper asserts the hard rules on any result (no field overlap incl. `booked`; no team overlap; daily/weekly limits; every game inside a window on a played day not in `datesOff`).
  - 6 teams, balanced 2, two fields, Saturdays for 12 weeks, 120 min, 09:00–17:00 → `unplaced` empty, 30 games, hard rules hold, every team's home/away differ by ≤ 1, each pair's two meetings have opposite home teams and are ≥ 3 weeks apart.
  - Review Focus 1: same league, one field, 4 Saturdays, 09:00–13:00 → `games.length + unplaced.length === 30`, hard rules hold.
  - Doubleheaders: 5 teams, one field, Saturdays, 3 slots/day, `allowDoubleheaders: true`, balanced 2 → no team plays the same opponent twice in a day; doubleheader counts differ by ≤ 1 across teams; no team has doubleheaders in consecutive weeks while another has fewer.
  - `allowDoubleheaders: false` → no team twice in a day.
  - `booked` game on Field 1 Sat 09:00 from another league → nothing placed there.
  - Review Focus 5: settings whose only window is shorter than the game → `games` empty, all matchups in `unplaced`, a warning; no throw.
  - Same input twice → deep-equal results; 30 teams / balanced 1 over 20 weeks finishes in < 1000 ms.
  - `checkPlannedGame`: overlapping field → `blocking: 'field_overlap'`; same team overlapping elsewhere → `'team_overlap'`; a Wednesday game when only Saturday is played → `blocking: null`, flags include `'day_not_played'`.
  - `summarizeSchedule`: counts games/home/away/division split, `doubleheaders` = days with two games, `required` from `requiredMeetings`, `booked` games counted.
- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- league-schedule` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; `pnpm type-check`.
- [ ] **Step 5: Commit** — `feat(shared): league schedule generator`

### Task 7: Web service — playing fields

**Files:**
- Create: `apps/web/src/lib/services/playing-fields/playing-fields.ts`
- Test: `apps/web/src/lib/services/playing-fields/__tests__/playing-fields.test.ts` (mock the Supabase client the way `services/league-games/__tests__` does)

**Produces:**

```ts
export type PlayingField = { id: string; name: string; parkName: string | null; displayName: string; address: string | null;
  latitude: number | null; longitude: number | null; placeId: string | null; timeZone: string; notes: string | null;
  isActive: boolean; sharedWithOrganization: boolean };
export async function fieldOwnerForLeague(db, leagueId): Promise<{ organization_id: string } | { league_id: string } | null>;
export async function listPlayingFields(db, actorUserId, rawInput): Promise<ServiceResult<{ fields: PlayingField[]; sharedWithOrganization: boolean }>>;
export async function createPlayingField(db, actorUserId, rawInput): Promise<ServiceResult<{ fieldId: string }>>;
export async function updatePlayingField(db, actorUserId, rawInput): Promise<ServiceResult<{ fieldId: string }>>;
export async function deactivatePlayingField(db, actorUserId, rawInput): Promise<ServiceResult<{ fieldId: string }>>;
/** Service-internal: the field if this league may use it and it is active. */
export async function loadUsableField(db, leagueId, fieldId): Promise<PlayingField | null>;
```
Rules: time zone = `tzLookup(lat, lng)` when coordinates exist, else valid `browserTimeZone`, else `invalid` ("Pick the address from the list or set a time zone."). Unique-name violation → `conflict` "A field with that name already exists." `deactivatePlayingField` → `conflict` "This field has N scheduled games. Move or cancel them first." when any league has a `scheduled` future game on it. `updatePlayingField`: for the field's `scheduled` games with no `game_events` on either team row, rewrite `venue_name`, `address`, `latitude`, `longitude`, `place_id` on `league_games.venue_name` and both `games` rows; when `time_zone` changes, recompute each such game's `scheduled_at` to keep its local clock time and write `time_zone` to all three rows; a `23P01` or team overlap from that → revert the field and answer `conflict` "Changing the time zone would make games overlap." A field the league cannot use → `not_found`.

- [ ] **Step 1: Write failing tests:** manager can list, cannot create (`forbidden`); owner is the organization for an org league and the league otherwise; zone derived from coordinates beats the browser zone; no coordinates and no browser zone → `invalid`; deactivate with 2 future games → `conflict` with "2 scheduled games"; update with a new name rewrites `venue_name` on scheduled games only; zone change keeps 09:00 local.
- [ ] **Step 2: Run** `pnpm --filter web test -- playing-fields` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(fields): playing field services`

### Task 8: Web service — league games on fields

**Files:**
- Modify: `apps/web/src/lib/services/league-games/league-games.ts`
- Modify: `apps/web/src/app/api/m/v1/league-admin/[leagueId]/games/route.ts` (pass the new optional inputs through; no other change)
- Test: `apps/web/src/lib/services/league-games/__tests__/league-games.test.ts` (extend)

**Consumes:** `create_league_games` (Task 2), `loadUsableField` (Task 7), schemas (Task 3).

**Produces:**
- `createLeagueGame`: resolves the season as `input.season ?? leagues.current_season`; with `fieldId` loads the field (`not_found` if unusable/inactive), uses its zone and copies display name + address columns; builds one element and calls `create_league_games`. `rollbackCreate` is deleted. Errors: `23P01` → `conflict` "`<display name>` already has a game at that time."; HINT `team_double_booked` → `conflict` "One of these teams already has a game at that time."
- Exported helper for Task 9: `buildLeagueGameRows(db, leagueId, season, games: { homeTeamId; awayTeamId; scheduledAt: string; durationMinutes: number; field: PlayingField | null; venueName?: string; timeZone: string }[]) → ServiceResult<Json[]>` — checks active membership and roster records for every team once, runs `ensureTeamSeason` per team once, returns the RPC elements.
- `updateLeagueGame`: accepts `fieldId` (null clears the field), `durationMinutes`, `venueName: null` (clears); setting a field clears typed venue and switches the zone, keeping the local clock time; same two conflict messages (team overlap checked in the service before writing).
- `listLeagueGames`: items gain `fieldId`, `durationMinutes`, `season`; add `listLeagueGameSeasons(db, actorUserId, { leagueId }) → ServiceResult<{ seasons: string[]; currentSeason: string | null }>` (distinct `league_games.season`, plus the current one).

- [ ] **Step 1: Write failing tests:** create with a field writes field zone, display name and address into the RPC payload and ignores a client `timeZone`; create with `season: 'Spring 2027'` uses it; RPC `23P01` → `conflict` with the field's display name; unusable field → `not_found`; update `fieldId: null` + `venueName: null` clears both on all three rows; update moving a team into an overlapping game → `conflict`; existing tests still pass with a typed venue.
- [ ] **Step 2: Run** `pnpm --filter web test -- league-games` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(league-games): assign games to fields and create them atomically`

### Task 9: Web service — schedule drafts

**Files:**
- Create: `apps/web/src/lib/services/league-schedule/schedule-drafts.ts`
- Test: `apps/web/src/lib/services/league-schedule/__tests__/schedule-drafts.test.ts`

**Consumes:** generator, `checkPlannedGame`, `summarizeSchedule` (Task 6); `listPlayingFields`, `loadUsableField` (Task 7); `buildLeagueGameRows`, `create_league_games` (Tasks 8, 2).

**Produces:**

```ts
export type DraftGameView = PlannedGame & { id: string; check: DraftCheck };
export type ScheduleDraftView = { draftId: string | null; settings: ScheduleSettings | null; lastSettings: ScheduleSettings | null;
  games: DraftGameView[]; unplaced: GenerateResult['unplaced']; summary: TeamScheduleSummary[]; warnings: string[];
  teams: { id: string; name: string; divisionId: string | null }[]; divisions: { id: string; name: string }[]; fields: PlayingField[] };
export async function loadScheduleDraft(db, actorUserId, rawInput /* { leagueId } */): Promise<ServiceResult<ScheduleDraftView>>;
export async function generateScheduleDraft(db, actorUserId, rawInput /* generateScheduleInputSchema */): Promise<ServiceResult<{ draftId: string }>>;
export async function saveDraftGame(db, actorUserId, rawInput /* draftGameInputSchema */): Promise<ServiceResult<{ draftGameId: string }>>;
export async function removeDraftGame(db, actorUserId, rawInput): Promise<ServiceResult<null>>;
export async function discardScheduleDraft(db, actorUserId, rawInput /* { leagueId } */): Promise<ServiceResult<null>>;
export async function publishScheduleDraft(db, actorUserId, rawInput /* { leagueId } */): Promise<ServiceResult<{ gamesCreated: number }>>;
```
Rules:
- Internal `loadBooked(db, leagueId, season, fieldIds, range)`: non-cancelled `league_games` of this league and season (`countsTowardMatchups: true`) plus non-cancelled games of any league on those fields in the range (`false`), de-duplicated.
- `generateScheduleDraft`: admin only; league must have `schedules_games`; every `settings.fields[].fieldId` must be usable (`invalid` otherwise); weighted mode with fewer than two divisions → `invalid` "Division weighting needs at least two divisions."; teams = active `league_members` with `team_id`; seed = a stable hash of `leagueId + season`; replaces the open draft's games and settings (creates the draft if none). `unplaced` is not stored: `loadScheduleDraft` recomputes it as required meetings minus draft games minus booked.
- `loadScheduleDraft` (managers may read): `lastSettings` = the latest published or discarded draft's settings when no draft is open; each game's `check` is computed against live `booked`.
- `saveDraftGame`: refuses (`conflict`, message naming field or team) only when `check.blocking` is set; flags are allowed.
- `publishScheduleDraft`: no open draft → `not_found`; empty → `invalid`; any game with `check.blocking` → `conflict` listing them ("Sat 3 Apr 9:00 Riverside Park – Field 1"); else `buildLeagueGameRows` + `create_league_games(..., p_draft_id)`; a `23P01` / `team_double_booked` from the RPC → `conflict` "The schedule changed while you were publishing. Nothing was created; review the draft and try again." On failure report through `reportError` with area `league.schedule`.

- [ ] **Step 1: Write failing tests:** manager → `forbidden` on generate, ok on load; generate stores games and settings and a second generate replaces them; weighted with one division → `invalid`; `saveDraftGame` onto an occupied field → `conflict`, onto a Wednesday → ok with `day_not_played` flag on reload; Review Focus 4: publish when the RPC raises `23P01` → `conflict` with the "Nothing was created" message and the draft still `draft`; publish success passes `p_draft_id` and returns `gamesCreated`; recomputed `unplaced` shrinks when a draft game for that pair is added.
- [ ] **Step 2: Run** `pnpm --filter web test -- schedule-drafts` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `feat(league-schedule): draft, edit and publish services`

### Task 10: Web UI — Fields page and organization card

**Files:**
- Create: `apps/web/src/app/(app)/league/admin/fields/page.tsx`, `FieldsClient.tsx`, `actions.ts`
- Create: `apps/web/src/components/fields/FieldForm.tsx`, `FieldList.tsx` (shared by both screens)
- Modify: `apps/web/src/app/(app)/organization/[orgSlug]/OrganizationOverviewClient.tsx` and its page/actions (Fields card; act through any league of the organization the admin holds a seat in — the first league; with no leagues show "Add a league to manage fields.")
- Modify: `apps/web/src/lib/league-admin/league-switch-destination.ts` (`/league/admin/fields` and `/league/admin/schedule` join `LIST_PAGES`) and its test
- Modify: the league admin navigation in `apps/web/src/app/(app)/league/admin/LeagueAdminClient.tsx` (links "Fields" and "Schedule", shown when `schedules_games`)

**Consumes:** Task 7 services. `page.tsx` follows `league/admin/games/page.tsx` (`resolveAdminLeague`, the "turn on league scheduling" message, client keyed by league id).

Behavior: list columns Name (display name) / Address / Time zone / Notes / Edit; inactive fields behind a "Show inactive" toggle; heading line "Shared with every league in `<organization name>`" for an organization league. `FieldForm`: Name, Park (optional), `AddressAutocomplete` (name `venue`), Notes, hidden `BrowserTimeZoneInput`; managers see the list read-only. Service `conflict` / `invalid` messages render inline.

- [ ] **Step 1:** Extend the `leagueSwitchDestination` test: `/league/admin/fields?leagueId=a` → same path with the new id. Run → FAIL.
- [ ] **Step 2:** Implement the pages, components and actions.
- [ ] **Step 3:** Run `pnpm --filter web test -- league-switch no-raw-colors themed-paths` → PASS; `pnpm type-check`; `pnpm lint`.
- [ ] **Step 4:** Drive it in the browser per Task 13's check (deferred there; local sign-in is blocked — see Task 13).
- [ ] **Step 5: Commit** — `feat(fields): league and organization field management pages`

### Task 11: Web UI — League Games with fields and seasons

**Files:**
- Modify: `apps/web/src/app/(app)/league/admin/games/page.tsx`, `LeagueGamesClient.tsx`, `actions.ts`

Behavior: the venue control in `AddGameForm` and `EditGameRow` becomes a select of active usable fields (display names) with "Other (type a venue)" last, revealing the text input, and "No venue" first; a Length (minutes) input defaulting to 120; the typed Time zone input is removed (send `browserTimeZone()` only when no field is chosen). A Season select above the table (`listLeagueGameSeasons`, default current, `?season=` in the URL) filters the list and sets the season for a new game. With no fields saved, a line under the select links to `/league/admin/fields`.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** `pnpm --filter web test -- no-raw-colors` → PASS; `pnpm type-check`; `pnpm lint`.
- [ ] **Step 3: Commit** — `feat(league-games): field picker, game length and season filter`

### Task 12: Web UI — Schedule builder

**Files:**
- Create: `apps/web/src/app/(app)/league/admin/schedule/page.tsx`, `actions.ts`, `ScheduleBuilderClient.tsx`, `ScheduleSettingsForm.tsx`, `DraftSummaryTable.tsx`, `DraftGameList.tsx`, `DraftGameDialog.tsx`

**Consumes:** Task 9 services; layout from the spec's draft sketch.

Behavior:
- No open draft → `ScheduleSettingsForm` prefilled from `lastSettings`: Season (text, default current), first/last day, day checkboxes, a row per active field with a checkbox and an opens/closes pair per played day, game length, dates off (add/remove dates), matchups radio (Balanced: one number; Division weighted: two numbers, disabled with the reason when fewer than two divisions), Allow doubleheaders, max games per week. Button "Build draft".
- Open draft → header "Schedule — `<season>` draft" with **Re-run** (opens the settings form; confirm "Re-running replaces this draft, including your changes."), **Discard** (confirm), **Publish N games** (confirm; disabled when N = 0). Warning lines for unplaced count, games with a blocking check, and generator warnings. `DraftSummaryTable`: Team / Games / Home / Away / In-div / Cross-div / DH, with "short N" when `games < required` (In-div/Cross-div hidden in balanced mode, DH hidden when doubleheaders are off). `DraftGameList`: games grouped by local date in the field's zone, each row time / field / "Away @ Home" / flag badges / Edit / Remove; then "Not placed" with a Place button that opens `DraftGameDialog` with the teams filled. `DraftGameDialog`: home, away, field, date, time, length; "Swap home and away".
- After publish: success line "N games created" linking to `/league/admin/games?season=<season>`.
- Managers see the draft read-only.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** `pnpm --filter web test -- no-raw-colors` → PASS; `pnpm type-check`; `pnpm lint`.
- [ ] **Step 3: Commit** — `feat(league-schedule): schedule builder page`

### Task 13: Detach message, docs and end-to-end check

**Files:**
- Modify: `apps/web/src/lib/services/organizations/platform-organizations.ts` (`detachLeague`: HINT `league_has_games_on_organization_fields` → `conflict` "This league has scheduled games on the organization's fields. Move or cancel them first.") and its test
- Modify: `CLAUDE.md` (glossary: **PlayingField**, **ScheduleDraft**; **LeagueGame** entry: field, length, `create_league_games`, season filter; note the dropped tables)

- [ ] **Step 1:** Add the failing `detachLeague` test; implement; run `pnpm --filter web test -- platform-organizations` → PASS.
- [ ] **Step 2:** Update `CLAUDE.md`.
- [ ] **Step 3:** Full check: `pnpm lint && pnpm type-check && pnpm test && pnpm format:check` → all pass.
- [ ] **Step 4:** End-to-end. Local sign-in is blocked and production is the only database, so this needs Chance: ask (popup) whether to apply the two migrations to production under the SHAKEDOWN protocol, after reporting the row counts of the three tables to be dropped. If yes: apply, reconcile `schema_migrations.version` to the file timestamps, then with a SHAKEDOWN league drive the services by script — create two fields, build a draft (6 teams, Saturdays, balanced 2), confirm the summary, publish, confirm both teams' `games` rows carry the field name and address and that a second game on the same field and time is refused — then tear the SHAKEDOWN data down. If no: say plainly that nothing was verified against a real database.
- [ ] **Step 5:** Run CodeRabbit (`~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`), fix real findings, re-run the full check.
- [ ] **Step 6: Commit** — `docs: playing fields and schedule builder` (plus any fix commits).
