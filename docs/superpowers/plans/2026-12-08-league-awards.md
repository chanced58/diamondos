# League Awards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** League admins record a hand-entered League Champion per season and their own player or team awards, shown on a new league home section and a public awards page.

**Architecture:** Three new tables (`league_awards`, `league_award_winners`, `league_award_seasons`), RLS on with no policies, written only through service-role services in `lib/services/league-admin/`, behind server actions on a new League Admin page (also rendered on the platform admin league page). Public pages read through service-role loaders in `lib/league-home/`.

**Tech Stack:** Supabase Postgres (migration + pgTAP), Next.js 14 App Router (server actions, RSC), zod in `@baseball/shared`, jest.

**Spec:** `docs/superpowers/specs/2026-12-08-league-awards-design.md` — read it first; this plan does not repeat its reasoning.

**UI reference:** the approved throwaway preview at `apps/web/src/app/demo/league-awards/` (untracked). Port its layout and copy; Task 8 deletes it.

## Global Constraints

- Migration file `supabase/migrations/20261218000000_league_awards.sql` (confirm it is still the next free timestamp).
- **Never apply the migration to a database during this work.** Production is the only Supabase environment; applying it is a separate step the owner confirms before merge (merging to `main` deploys).
- RLS enabled on all three tables, **no policies**; only the service role reads or writes them.
- Champion name exactly `League Champion`; `recipient` values exactly `'player'` / `'team'`.
- Limits: award name 1–60 chars, description ≤ 200, note ≤ 200, season name 1–60, at most `MAX_LEAGUE_AWARDS = 30` custom awards per league. All text trimmed.
- Edit and remove: league admins and platform admins only (`authorizeLeagueStaff` with `requireAdmin: true, allowPlatformAdmin: true`). No plan gating anywhere.
- Every write refuses a league without `setup_completed_at` with `conflict` "Finish setting up the league first."
- Themed Tailwind classes only (no raw hex, no slate/sky/etc.); the `no-raw-colors` test enforces it.
- Web only. Do not add `awards` to the mobile `HOME_SECTIONS`; add no `/api/m/v1` routes.
- Conventional Commits, one commit per task, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Service shape: `(db, actorUserId, input: unknown) → Promise<ServiceResult<T>>` (`lib/services/result.ts`); validate with the shared zod schema first (`invalidInput`); map 40001/40P01 with `concurrentWriteRefusal`; report other failures with `reportError('league.awards', err, { … })` and answer `failed`.

## Review Focus

1. **A team or player row deleted after it won** — the award still shows the copied name, unlinked. Tested in Task 1 (pgTAP) and Task 7 (loader).
2. **Two admins enter a champion for the same season at once** — the second gets `conflict` "Another admin just entered this season's champion. Reload to see it.", never an overwrite. Tested in Task 5.
3. **An import is undone after its season got winners** — the season stays in the admin list (it has winners) and still shows publicly. Tested in Task 3.
4. **A signed-out visitor and a player who opted out** — shown as "First L." with no player-page link. Tested in Task 7.
5. **Award names differing only by case or spaces, including "league champion"** — refused with the duplicate-name message. Tested in Task 2 (schema) and Task 4 (23505 mapping).

---

### Task 1: Database tables, rules and functions

**Files:**
- Create: `supabase/migrations/20261218000000_league_awards.sql`
- Create: `supabase/tests/database/league-awards.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (add the three tables and two functions by hand, matching the migration)
- Modify: `CLAUDE.md` (Database section: one bullet — "Migration `20261218000000` (see **LeagueAward**) adds `league_awards`, `league_award_winners`, `league_award_seasons`, the League Champion row for every league and `insert_league_award` / `move_league_award`: apply it before deploying the web code that reads them, or the league home and League Admin → Awards fail to load")

**Interfaces:**
- Produces tables (columns exactly as the spec's Data model; plus `league_award_winners.player_name text not null default ''` and `team_name text not null`).
- Produces named indexes the services match on 23505: `league_awards_league_name_key` (`(league_id, lower(name))`), `league_awards_one_champion` (`(league_id) where is_champion`), `league_award_winners_one_champion` (`(award_id, season) where award_is_champion`), `league_award_winners_player_once` (`(award_id, season, player_id) where player_id is not null`), `league_award_winners_team_once` (`(award_id, season, coalesce(team_id, opponent_team_id)) where player_id is null and coalesce(team_id, opponent_team_id) is not null`), `league_award_seasons_league_season_key` (`(league_id, lower(season))`).
- Produces HINTs (SQLSTATE P0001): `award_limit_reached`, `award_champion_built_in`, `award_recipient_locked`, `award_winner_shape`, `award_winner_league_mismatch`.
- Produces `insert_league_award(p_league_id uuid, p_name text, p_description text, p_recipient text, p_actor uuid) returns uuid` and `move_league_award(p_award_id uuid, p_direction text) returns void` — `security definer`, `revoke all … from public, anon, authenticated`, grant to `service_role`; both take `pg_advisory_xact_lock(hashtext('league_awards:' || league_id))` like `insert_organization_promotion` / `move_league_promotion` (read those for the pattern).

- [ ] **Step 1: Write the pgTAP test** `league-awards.test.sql` (follow `league-promotions.test.sql` for setup: an auth user, a league, an app team in it, a historical opponent team, a player). Assertions:
  - inserting a league creates exactly one `league_awards` row with `is_champion`, name `League Champion`, recipient `team`;
  - a league created before the migration is covered by the backfill (assert no league lacks a champion row);
  - `delete`, `update name`, `update recipient` on the champion row throw P0001 HINT `award_champion_built_in`; `delete from leagues` of that league lives_ok and removes its awards;
  - a second champion winner for the same season throws 23505;
  - a player award winner with `player_id` null, and a team award winner with a `player_id`, throw `award_winner_shape`; a winner with both `team_id` and `opponent_team_id`, or neither, throws (check constraint or `award_winner_shape`);
  - a winner whose `league_id` differs from its award's throws `award_winner_league_mismatch`;
  - changing `recipient` on an award with a winner throws `award_recipient_locked`; on one without winners it lives;
  - `insert_league_award` 30 times lives, the 31st throws `award_limit_reached`; `sort_order` goes 0..29; `move_league_award(id, 'up')` swaps with the previous one and is a no-op at the top;
  - duplicate award name differing only in case throws 23505;
  - after deleting the winning team's `teams` row (or the player's `players` row), the winner row remains with `team_id` (or `player_id`) null and its `team_name` / `player_name` unchanged;
  - `anon` and `authenticated` can't select from any of the three tables (RLS, no policies).

- [ ] **Step 2: Write the migration.** Tables, indexes above, `updated_at` triggers (reuse the project's existing `set_updated_at`-style trigger function — grep migrations for the one promotions use), the `after insert on leagues` trigger creating the champion row, the backfill `insert … select from leagues`, the guard triggers (champion built in — skip the check when `not exists (select 1 from leagues where id = old.league_id)` so cascades pass; recipient locked; winner shape and league match; `award_is_champion` copied from the award before insert and on `award_id` change), the two functions, RLS enable, revokes.

- [ ] **Step 3: Static check.** Database tests can't run locally (no Docker). Run `node supabase/tests/prepare-isolated-database.mjs "$TMPDIR/awards-db"` if it runs without Docker; otherwise re-read the migration against every pgTAP assertion. The CI `database` job is the real gate: note in the commit body that it must pass.

- [ ] **Step 4: Update types and CLAUDE.md**, then `pnpm type-check` → exit 0.

- [ ] **Step 5: Commit** `feat(league-awards): add awards tables, champion rules and ordering functions`.

---

### Task 2: Shared schemas and constants

**Files:**
- Create: `packages/shared/src/validation/league-awards.ts`
- Modify: the shared barrel that exports `validation/*` (follow how `league-promotions` schemas are exported)
- Test: `packages/shared/src/validation/__tests__/league-awards.test.ts` (match the existing test location convention in that folder)

**Interfaces — Produces (all exported from `@baseball/shared`):**
```ts
export const LEAGUE_CHAMPION_AWARD_NAME = 'League Champion';
export const MAX_LEAGUE_AWARDS = 30;
export const COMMON_AWARD_NAMES = ['MVP', 'Cy Young', 'Rookie of the Year', 'Gold Glove', 'Silver Slugger', 'Reliever of the Year', 'Batting Title', 'Comeback Player'] as const;
export const awardRecipientSchema: z.ZodEnum<['player', 'team']>;
export type AwardRecipient = 'player' | 'team';
export const awardTeamRefSchema; // discriminated union on kind
export type AwardTeamRef = { kind: 'team'; teamId: string } | { kind: 'opponent'; opponentTeamId: string };
export const saveLeagueAwardInputSchema;   // { leagueId, id?, name, description = '', recipient, expectedUpdatedAt? }
export const deleteLeagueAwardInputSchema; // { leagueId, id }
export const moveLeagueAwardInputSchema;   // { leagueId, id, direction: 'up' | 'down' }
export const setLeagueChampionInputSchema; // { leagueId, season, team: AwardTeamRef, note = '', expectedUpdatedAt? }
export const clearLeagueChampionInputSchema; // { leagueId, season, expectedUpdatedAt }
export const saveAwardWinnerInputSchema;   // { leagueId, awardId, id?, season, playerId: uuid | null, team: AwardTeamRef, note = '', expectedUpdatedAt? }
export const removeAwardWinnerInputSchema; // { leagueId, id, expectedUpdatedAt }
export const addAwardSeasonInputSchema;    // { leagueId, season }
export const removeAwardSeasonInputSchema; // { leagueId, season }
```
All ids `z.string().uuid()`; text fields trimmed before length checks; `expectedUpdatedAt` a non-empty string, required when `id` is present (refine, message "Reload the page and try again.").

- [ ] **Step 1: Write failing tests:**
  - `should trim the award name and reject an empty one` — `'  MVP '` → `'MVP'`; `'   '` fails.
  - `should reject an award named League Champion in any case` — `'league champion '` fails with message `League Champion is built in.`
  - `should reject names over 60, descriptions and notes over 200, seasons over 60 characters`.
  - `should require expectedUpdatedAt when editing an award or winner`.
  - `should accept a team ref of either kind and reject one with both ids`.
- [ ] **Step 2:** `pnpm --filter @baseball/shared test -- league-awards` → FAIL (module missing).
- [ ] **Step 3: Implement** the schemas in `league-awards.ts`.
- [ ] **Step 4:** same command → PASS.
- [ ] **Step 5: Commit** `feat(shared): league award schemas and limits`.

---

### Task 3: Season and display helpers (pure)

**Files:**
- Create: `apps/web/src/lib/league-awards/seasons.ts`, `apps/web/src/lib/league-awards/public-names.ts`
- Test: `apps/web/src/lib/league-awards/__tests__/seasons.test.ts`, `…/__tests__/public-names.test.ts`

**Interfaces — Produces:**
```ts
// seasons.ts
export interface AwardSeason { season: string; isCurrent: boolean; addedHere: boolean; hasWinners: boolean }
export function mergeAwardSeasons(input: {
  snapshotSeasons: string[]; currentSeason: string | null; addedSeasons: string[]; winnerSeasons: string[];
}): AwardSeason[]; // union, deduped case-insensitively (first spelling wins, snapshot > current > added > winners), newest first by compareSeasonNames
export function missingChampionSeasons(seasons: AwardSeason[], championSeasons: ReadonlySet<string>): string[]; // every non-current season without a champion, newest first
export function pickSectionSeason(pageSeason: string, seasonsWithEntries: string[]): { season: string; isFallback: boolean } | null;
// public-names.ts
export function awardPlayerName(p: { firstName: string | null; lastName: string | null; copiedName: string }, isAuthed: boolean): string;
// signed in: "First Last" (copy when the row is gone); signed out: publicDisplayName ("First L.") from the parts, or from the copy split on the first space
export function awardPlayerLinkable(p: { playerId: string | null; optedOut: boolean }, isAuthed: boolean): boolean;
```

- [ ] **Step 1: Write failing tests:**
  - `should list a season that only has winners, e.g. after its import was undone` — snapshot `['2025 Summer']`, winners `['2023 Summer']` → both, newest first, `2023 Summer.hasWinners === true`.
  - `should merge "2015 summer" added here with "2015 Summer" from the snapshot once, keeping the snapshot spelling`.
  - `should mark the current season and never call it missing a champion`.
  - `should show the page season when it has entries, else the newest season with entries as a fallback, else null`.
  - `should show "Derek C." to signed-out viewers and "Derek Chen" to signed-in ones`, and `should fall back to the copied name when the player row is gone`.
  - `should not link an opted-out player for a signed-out viewer, nor a winner whose player row is gone`.
- [ ] **Step 2:** `pnpm --filter web test -- lib/league-awards` → FAIL.
- [ ] **Step 3: Implement** using `compareSeasonNames` (find its export via `lib/league-home/season-view.ts`) and `publicDisplayName` from `@baseball/shared`.
- [ ] **Step 4:** same → PASS.
- [ ] **Step 5: Commit** `feat(league-awards): season list and public name helpers`.

---

### Task 4: Known league players and teams loader; award types services

**Files:**
- Create: `apps/web/src/lib/services/league-players/known-league-players.ts` (moved out of the import service)
- Modify: `apps/web/src/lib/services/historical-import/historical-import.ts` (delete `loadLeagueTeams`, `loadLeaguePlayers` and the helpers only they use; import the moved ones)
- Create: `apps/web/src/lib/services/league-admin/league-awards.ts`
- Test: `apps/web/src/lib/services/league-admin/__tests__/league-awards.test.ts` (fake db in the style of `promotion-fake-db.ts`; add an `award-fake-db.ts` beside it if that one can't serve)

**Interfaces:**
- Produces (known-league-players.ts):
```ts
export interface KnownLeagueTeam { id: string; name: string; kind: 'team' | 'opponent' }
export interface KnownLeagueTeamLists { teams: KnownLeagueTeam[]; historicalTeams: KnownLeagueTeam[]; activeAppTeamIds: Set<string> }
export async function loadKnownLeagueTeams(db: SupabaseClient, leagueId: string): Promise<ServiceResult<KnownLeagueTeamLists>>;
export interface KnownLeaguePlayer { playerId: string; firstName: string; lastName: string; jerseyNumber: number | null; onRoster: boolean; teamName: string | null; importedOnly: boolean }
export async function loadKnownLeaguePlayers(db: SupabaseClient, leagueId: string, externalIdService: string | null): Promise<ServiceResult<Map<string, KnownLeaguePlayer>>>;
```
  Behavior unchanged for the import (it passes its `<platform>:<league>` key); `null` skips the `player_external_ids` read. The import's existing tests must still pass untouched.
- Produces (league-awards.ts):
```ts
export interface LeagueAwardType { id: string; name: string; description: string; recipient: AwardRecipient; isChampion: boolean; sortOrder: number; updatedAt: string; winnerCount: number }
export interface LeagueAwardWinner { id: string; awardId: string; season: string; playerId: string | null; playerName: string; jerseyNumber: number | null; team: AwardTeamRef | null; teamName: string; note: string; updatedAt: string }
export interface AwardTeamOption { ref: AwardTeamRef; name: string; group: 'league' | 'past' }
export interface AwardPlayerOption { playerId: string; name: string; jerseyNumber: number | null; teamName: string | null; currentTeam: AwardTeamRef | null; seasonTeams: Record<string, AwardTeamRef> }
export interface LeagueAwardsAdminView {
  leagueId: string; leagueName: string; setupComplete: boolean; currentSeason: string | null;
  seasons: AwardSeason[]; awards: LeagueAwardType[] /* champion first, then sort_order */;
  winners: LeagueAwardWinner[] /* created_at order */; teams: AwardTeamOption[]; players: AwardPlayerOption[];
  missingChampionSeasons: string[];
}
export async function loadLeagueAwardsAdmin(db, actorUserId, input: unknown /* { leagueId } */): Promise<ServiceResult<LeagueAwardsAdminView>>;
export async function saveLeagueAward(db, actorUserId, input: unknown): Promise<ServiceResult<{ id: string }>>;
export async function deleteLeagueAward(db, actorUserId, input: unknown): Promise<ServiceResult<null>>;
export async function moveLeagueAward(db, actorUserId, input: unknown): Promise<ServiceResult<null>>;
// internal, exported for Task 5:
export async function authorizeAwardsWrite(db, actorUserId, leagueId: string): Promise<ServiceResult<LeagueStaffAccess>>; // admin + setup check
export async function loadAwardContext(db, leagueId: string): Promise<ServiceResult<{ seasons: AwardSeason[]; teams: AwardTeamOption[]; players: Map<string, AwardPlayerOption>; currentSeason: string | null }>>;
```
- Team options (spec "Who can be picked"): `loadKnownLeagueTeams` teams → group `league`, historical → `past`, plus teams on `league_player_stat_snapshot` / `league_standings_snapshot` rows of the league and on its winners not already listed → `past`. Never an opponent team with `linked_team_id`.
- Players: `loadKnownLeaguePlayers(db, leagueId, null)` plus players on the league's `league_player_stat_snapshot` rows and its winners; `seasonTeams` from each player's snapshot rows (`team_id` → team ref, else `opponent_team_id`).
- Seasons: `mergeAwardSeasons` over `league_snapshot_seasons`, `leagues.current_season`, `league_award_seasons`, winner seasons.

Copy (exact):
- not set up: `Finish setting up the league first.`
- limit (HINT `award_limit_reached`): `A league can have at most 30 awards. Delete one first.`
- duplicate name (23505 `league_awards_league_name_key`): `The league already has an award called “{name}”.`
- recipient locked (HINT `award_recipient_locked`): `An award's “Given to” can't change once it has winners.`
- champion (HINT `award_champion_built_in`, or the id is the champion): `League Champion is built in and can't be changed or deleted.`
- stale edit: reuse `STALE_EDIT` from `lib/services/promotions/promotion-core.ts`.

- [ ] **Step 1: Write failing tests:**
  - `should refuse a league manager and a stranger, and admit a platform admin` (mock `authorizeLeagueStaff`, assert called with `{ requireAdmin: true, allowPlatformAdmin: true }`).
  - `should refuse every write for a league that hasn't finished setup` — `conflict`, exact copy; `loadLeagueAwardsAdmin` still answers ok with `setupComplete: false`.
  - `should create an award through insert_league_award with the trimmed name`; `should map award_limit_reached to the 30-award message`; `should map a case-only duplicate name (23505 league_awards_league_name_key) to the duplicate-name message`.
  - `should refuse an edit whose expectedUpdatedAt is stale`, `should refuse editing, deleting or moving the champion`.
  - `should list the champion first, then custom awards by sort_order, with winner counts`.
  - `should offer a team removed from the league when it is on a snapshot row, under Past teams, and never a roster record`.
  - `should give each player the team of their snapshot line per season`.
- [ ] **Step 2:** `pnpm --filter web test -- league-awards historical-import` → new tests FAIL, import tests PASS.
- [ ] **Step 3: Move the loaders, then implement** `league-awards.ts`.
- [ ] **Step 4:** same command → all PASS; `pnpm type-check` → exit 0.
- [ ] **Step 5: Commit** `feat(league-awards): award type services and a shared known-players loader`.

---

### Task 5: Champion, winner and added-season services

**Files:**
- Create: `apps/web/src/lib/services/league-admin/league-award-winners.ts`
- Test: `apps/web/src/lib/services/league-admin/__tests__/league-award-winners.test.ts`

**Interfaces:**
- Consumes: `authorizeAwardsWrite`, `loadAwardContext`, types from Task 4; schemas from Task 2.
- Produces:
```ts
export async function setLeagueChampion(db, actorUserId, input: unknown): Promise<ServiceResult<{ id: string }>>;
export async function clearLeagueChampion(db, actorUserId, input: unknown): Promise<ServiceResult<null>>;
export async function saveAwardWinner(db, actorUserId, input: unknown): Promise<ServiceResult<{ id: string }>>;
export async function removeAwardWinner(db, actorUserId, input: unknown): Promise<ServiceResult<null>>;
export async function addAwardSeason(db, actorUserId, input: unknown): Promise<ServiceResult<null>>;
export async function removeAwardSeason(db, actorUserId, input: unknown): Promise<ServiceResult<null>>;
```
- Every write validates season ∈ context seasons, team ∈ context teams, player ∈ context players (player awards only; team awards require `playerId: null`), and writes `player_name` ("First Last") and `team_name` copies from the context.
- Champion: no `expectedUpdatedAt` → plain insert; 23505 `league_award_winners_one_champion` → `conflict` `Another admin just entered this season's champion. Reload to see it.` With it → update `… where id = … and updated_at = expectedUpdatedAt`; zero rows → `STALE_EDIT`. Clear: delete guarded the same way.
- Winner duplicates (23505 `…_player_once` / `…_team_once`): `That player already has this award for {season}.` / `That team already has this award for {season}.`
- Unknown season / team / player (`invalid`): `That season isn't one of the league's seasons.` / `That team isn't in this league.` / `That player isn't in this league.`
- Added season: 23505 `league_award_seasons_league_season_key`, or a name matching any context season case-insensitively → `conflict` `The league already has a season called “{season}”.` Remove: only a row in `league_award_seasons` (else `conflict` `Only seasons added here can be removed.`), and only while it has no winners (else `conflict` `Remove this season's winners before removing the season.`).

- [ ] **Step 1: Write failing tests** — one per rule above, plus:
  - `should refuse a second champion for a season (unique violation) instead of overwriting the first` (Review Focus 2);
  - `should default nothing on the server: the team sent is the team saved` (the default is a UI concern);
  - `should copy the player's and team's names onto the winner`;
  - `should refuse a team award winner that names a player`.
- [ ] **Step 2:** `pnpm --filter web test -- league-award-winners` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** same → PASS.
- [ ] **Step 5: Commit** `feat(league-awards): champion, winner and added-season services`.

---

### Task 6: League Admin → Awards page

**Files:**
- Create: `apps/web/src/app/(app)/league/admin/awards/page.tsx`, `actions.ts`, `LeagueAwardsManager.tsx`, and components split from the preview: `ChampionCard.tsx`, `AwardWinnersCard.tsx`, `WinnerForm.tsx`, `PlayerPicker.tsx`, `AwardHistoryTable.tsx`, `AwardTypesPanel.tsx`, `AddSeasonForm.tsx` (same folder)
- Modify: `apps/web/src/app/(app)/league/admin/page.tsx` (Home Page section: "Awards →" link after "Announcements & sponsors →", admins only, `/league/admin/awards?leagueId=…`)
- Modify: `apps/web/src/app/(app)/admin/organizations/[organizationId]/leagues/[leagueId]/page.tsx` (render `LeagueAwardsManager` where it renders the promotions manager, under an "Awards" heading)
- Test: `apps/web/src/app/(app)/league/admin/awards/__tests__/LeagueAwardsManager.test.tsx`

**Interfaces:**
- Consumes: `LeagueAwardsAdminView` and the ten services (Tasks 4–5).
- Produces:
```ts
export interface LeagueAwardsActions { // each answers an error message or null, like PromotionActions
  saveAward(fields): Promise<string | null>; deleteAward(id: string): Promise<string | null>; moveAward(id: string, direction: 'up' | 'down'): Promise<string | null>;
  setChampion(fields): Promise<string | null>; clearChampion(season: string, expectedUpdatedAt: string): Promise<string | null>;
  saveWinner(fields): Promise<string | null>; removeWinner(id: string, expectedUpdatedAt: string): Promise<string | null>;
  addSeason(season: string): Promise<string | null>; removeSeason(season: string): Promise<string | null>;
}
export function LeagueAwardsManager(props: { view: LeagueAwardsAdminView; actions: LeagueAwardsActions; readOnly: boolean }): JSX.Element;
```
- `actions.ts`: one `'use server'` action per service taking `leagueId` plus fields, calling the service with the cookie user and the service-role client (copy the pattern of `league/admin/announcements/actions.ts`), answering `result.ok ? null : result.error`. Both pages use these actions.
- `page.tsx`: same shape as `announcements/page.tsx` (`resolveAdminLeague(…, { preferAdmin: true })`), plus `redirect('/league/setup?leagueId=…')` when the league isn't set up; title "Awards".
- `readOnly` = `!view.setupComplete` (platform admin page on an unset-up league), which disables every control and shows "Finish setting up the league to record awards."
- Behavior and copy from the preview and the spec's Admin page section: tabs By season / History / Award types; season select marks "(current)", "— no champion", "Added here"; Add earlier season box with ✕ on added seasons without winners; missing-champion banner; winner form defaults "Team that season" to `player.seasonTeams[season] ?? player.currentTeam`; "Given to" disabled once `winnerCount > 0`; Delete confirm names the winner count. Errors show in the page's alert like `PromotionsManager`; success calls `router.refresh()`.

- [ ] **Step 1: Write failing component tests:**
  - `should show League Champion first and the missing-champion banner naming 2023 Summer`;
  - `should default the team to the player's team that season when a player is picked`;
  - `should send expectedUpdatedAt when changing a champion`;
  - `should show the action's error message and keep the form open`;
  - `should disable every control when readOnly`.
- [ ] **Step 2:** `pnpm --filter web test -- LeagueAwardsManager` → FAIL.
- [ ] **Step 3: Implement** the page, actions and components (port from the preview; replace in-memory state with `view` + `actions`).
- [ ] **Step 4:** same → PASS; `pnpm --filter web test -- no-raw-colors app-paths` → PASS; `pnpm type-check` and `pnpm lint` → exit 0.
- [ ] **Step 5: Commit** `feat(league-awards): League Admin awards page`.

---

### Task 7: Public loader, league home section and awards page

**Files:**
- Create: `apps/web/src/lib/league-home/awards-load.ts`
- Create: `apps/web/src/app/l/[slug]/_components/AwardsSection.tsx`
- Create: `apps/web/src/app/l/[slug]/awards/page.tsx`, `apps/web/src/app/l/[slug]/awards/_components/AwardHistoryTable.tsx`
- Modify: `packages/shared/src/validation/league-home-theme.ts` (`ALL_SECTIONS`: insert `'awards'` right after `'standings'`)
- Modify: `apps/web/src/lib/league-home/load.ts` (`LeagueHomeData` gains `awards: { block: PublicAwardSeasonBlock; isFallback: boolean } | null` and `hasAwards: boolean`)
- Modify: `apps/web/src/app/l/[slug]/page.tsx` (`case 'awards'`), `apps/web/src/app/l/[slug]/_components/LeagueFooter.tsx` (`hasAwards` prop → "Champions & awards" link to `/l/{slug}/awards`)
- Test: `apps/web/src/lib/league-home/__tests__/awards-load.test.ts`; extend `packages/shared/src/validation/__tests__` theme test (or the existing `mergeWithThemeDefaults` test)

**Interfaces:**
- Consumes: Task 3 helpers.
- Produces:
```ts
export interface PublicAwardWinner { id: string; name: string; playerId: string | null /* null = no link */; teamName: string; teamId: string | null /* app team only, for teamHref */; note: string }
export interface PublicAwardSeasonBlock {
  season: string;
  champion: { teamName: string; teamId: string | null; note: string } | null;
  awards: Array<{ id: string; name: string; description: string; recipient: AwardRecipient; winners: PublicAwardWinner[] }>; // awards with winners only, in order
}
export interface PublicLeagueAwards { seasons: PublicAwardSeasonBlock[] /* only seasons with entries, newest first */; awards: Array<{ id: string; name: string; description: string; recipient: AwardRecipient }> }
export async function loadLeagueAwardsPublic(db: SupabaseClient, leagueId: string, isAuthed: boolean): Promise<PublicLeagueAwards>; // throws with the league id on a read error
export async function getLeagueAwardsData(slug: string, isAuthed: boolean): Promise<{ notFound: true } | { blocked: true; league: { name: string } } | { league: { name: string; slug: string; logoUrl: string | null }; awards: PublicLeagueAwards }>;
```
- Combined players (**LeaguePlayerCombine**): load `loadActiveMerges(db, leagueId)` once and show each player winner as `finalTarget(merges, playerId, season)` (`lib/league-snapshot/player-merges.ts`) — that player's name, link and opt-out. The stored `player_id` is never rewritten.
- Names: `awardPlayerName`, `awardPlayerLinkable` with `optedOut` from `league_players.public_opt_out` for this league (no row = false). Live team/player names when the row exists, else the copies.
- `getLeagueAwardsData` mirrors `getLeagueHistoryData`'s league lookup and `resolveVisibility` gate.
- League home: `hasAwards = seasons.length > 0`; `awards` from `pickSectionSeason(data.season, seasons.map(s => s.season))`. `AwardsSection` renders the champion banner (turf) and award cards (clay) as in the preview's `PublicAwards.tsx`, heading "Champions & Awards", the season named in the banner ("{season} League Champion"), "All champions & awards →" link; nothing when `awards` is null. Player names link via `playerHref`, app team names via `teamHref(slug, teamId, season)`.
- Awards page: hero-lite title "{league} · Champions & Awards", League Champions table then one table per award (season, winners with team and note), "No champions or awards yet." when empty; `metadata` title "Champions & Awards — {league}".

- [ ] **Step 1: Write failing tests:**
  - `mergeWithThemeDefaults should add awards, enabled, right after standings for a stored theme without it`;
  - `should leave out seasons with no champion and no winners`;
  - `should show a winner whose team row was deleted by its copied name, unlinked` (Review Focus 1);
  - `should show an opted-out player as "First L." without a link to a signed-out viewer, and in full to a signed-in one` (Review Focus 4);
  - `should keep winners of a season that is no longer in the snapshot` (Review Focus 3);
  - `should show a winner combined into another player for that season under the kept player's name and link`;
  - `getLeagueAwardsData should answer blocked for a signed-in-only league and a signed-out viewer`.
- [ ] **Step 2:** `pnpm --filter web test -- awards-load` and `pnpm --filter @baseball/shared test -- league-home-theme` → FAIL.
- [ ] **Step 3: Implement.** Confirm `withPromotionBlocks` and the mobile `HOME_SECTIONS` filter pass `awards` through / drop it respectively (mobile must drop it); the existing `load-league-home` tests must still pass.
- [ ] **Step 4:** tests → PASS; `pnpm --filter web test -- load-league-home league-home no-raw-colors app-paths` → PASS; `pnpm type-check` → exit 0.
- [ ] **Step 5: Commit** `feat(league-home): Champions & Awards section and awards page`.

---

### Task 8: Docs, preview removal, review

**Files:**
- Modify: `CLAUDE.md` (glossary: add a **LeagueAward** row after **LeagueAnnouncement**, summarizing the spec: tables, champion rule, player/team awards, several winners, name copies, added seasons, admins only, any plan, setup required, the section and `/l/[slug]/awards`, name rule, web only)
- Delete: `apps/web/src/app/demo/league-awards/` (untracked; `rm -r`)

- [ ] **Step 1:** Write the glossary row; delete the preview folder; `git status` shows no `demo/league-awards`.
- [ ] **Step 2:** `pnpm test` and `pnpm type-check` and `pnpm lint` → all pass.
- [ ] **Step 3: Commit** `docs: league awards in CLAUDE.md`.
- [ ] **Step 4:** `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`; fix real findings in follow-up commits (`fix(league-awards): …`), re-run until clean.
- [ ] **Step 5:** Report to the owner: branch ready, CI `database` job must pass, and the migration must be applied to production (owner confirms the target) before merge.
