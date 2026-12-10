# Player goals and notes, and parent-edited recruiting pages

Date: 2026-12-10

## Intent

A player's page should be where a coach and a player work on that player's development over a
season: what they're aiming for this season, what the player wants for themself, and an ongoing
conversation about it. Coaches also need a private place for frank notes about the player that the
player and parents never see.

Today the only notes about a player hang off a single practice (`practice_player_notes`) or game
(`game_player_notes`). They're split into fixed skill categories, and the roster player page shows
the practice ones as a dated history ("Development Notes"). Nothing in the app stores goals, there
is no running conversation about a player, and there is no per-player note that only coaches can
read: a player reads every practice note written about them, and a parent reads each child's.

Separately, the recruiting page (`/p/<handle>`, edited at `/players/me`) belongs to the player's
own login, so a parent can't help keep it up. Parents of younger players are the ones who actually
maintain these pages.

## Goals

1. **Season goals.** For a player on a team, for one of that team's seasons. Coaches and the player
   create them. A goal may carry a target on a stat, and its progress is read from that team's
   live stats for the season.
2. **Personal goals.** These belong to the player's login and follow them across teams. The player
   and their linked parents write them. Every team the player is on sees them unless the player
   hides them from that team.
3. **Player section.** A note thread for each player on each team. Coaches, the player and linked
   parents post in it, and a note may be attached to one goal. Everyone who can open the player's
   page reads it.
4. **Coach notes.** A private note thread for each player on each team. Only that team's coaches read
   or write it.
5. **Web and mobile** for goals and both note threads.
6. **Parents edit the recruiting page.** A parent linked to a player who has a login can create and
   edit that player's recruiting page, with the same rights the player has.

## Non-goals

- Push notifications or unread counts for new notes (a follow-up).
- Showing goals or notes on the recruiting page.
- Personal goals or a recruiting page for a player with no login. The section shows a short line
  saying the player needs to accept an invitation first.
- Recruiting-page editing on mobile (it stays web only, as today).
- Changing the existing practice and game notes, or the "Development Notes" history.
- Feeding goals or notes into the AI features (practice summary, drill recommendations).
- Comments, reactions or threads within a note. Each thread is one flat, newest-first list.

## Anti-goals (a failure even if it works)

- A coach-private note reaching a player, a parent, team staff, a league admin or another team,
  through any page, route, response or export.
- A note written on one team being visible on another team, including a note about a personal
  goal. Personal goals cross teams; notes never do.
- A parent able to read or change a child's goals or notes on a team where they aren't linked to
  that child's roster row.
- Light theme changing: new UI uses the themed classes only (see Theming in CLAUDE.md).

## Who can do what

"Coach" = an active `team_members` role that `isCoachRole` accepts on the team (head coach,
assistant coach, athletic director). "Player" = the user whose login is on the roster row
(`players.user_id`). "Parent" = a user with a `parent_player_links` row for that roster row.
"Viewer" = anyone `getPlayerAccess(db, teamId, playerId, userId).canView` lets in: coaches, team
staff and scorekeepers, league admins of a league the team is in, platform admins, the player,
and linked parents.

| | Read | Create | Edit / status | Delete |
|---|---|---|---|---|
| Season goals | viewers | coaches, player | coaches: any; player: their own | coaches: any; player: their own |
| Personal goals (on a team) | viewers, unless the player hid them from that team | player, parents | player, parents | player, parents |
| Player section notes | viewers | coaches, player, parents | the author | the author; head coach and athletic director: any |
| Coach notes | coaches | coaches | the author | the author; head coach and athletic director: any |

- **Active rows only for players and parents** (builder's call). `getPlayerAccess` doesn't check
  `players.is_active`, and taking a parent off a team leaves their `parent_player_links` row in
  place. So `loadDevelopmentAccess` adds its own checks on top: the player and parent rights
  above need the roster row active (`players.is_active` and an active `player_team_memberships`
  row on the team). A parent's rights also need an active `team_members` row on that team. A
  deactivated player and their parents keep nothing here; coaches still see everything.
- **Coach means the team role, never platform admin.** The roster page's existing `isCoach`
  comes from `getUserAccess`, which is true for platform admins. The coach-notes gate must use
  the `team_members` role through `isCoachRole`, never that flag.
- Team staff, scorekeepers, league admins and platform admins read goals and the player section
  but can't write, and never see coach notes. (Builder's note: this keeps coach notes to the
  people who coach the player. League admins and platform admins can already open the player
  page; they don't get the private thread.)
- A parent's season-goal rights are read-only; they take part through the player section.
- Personal goals are read by a team only when the player has an active roster row on that team
  (`players.user_id` = the player, the row active on the team) and hasn't hidden them from it.

## Data model

One migration, `supabase/migrations/20261220000000_player_goals_and_notes.sql`. Every new table
has RLS on with **no policies**: all reads and writes go through service-role services (the
pattern `league_awards` and the promotion tables use), because the rules span team roles, parent
links, logins and a private section, which RLS policies can't express without leaking columns.

### `player_season_goals`

| column | type | notes |
|---|---|---|
| id | uuid pk | |
| team_id | uuid not null → teams, on delete cascade | |
| player_id | uuid not null → players, on delete cascade | |
| season_id | uuid not null → seasons, on delete cascade | a team with no seasons can't have season goals (see Web UI) |
| title | text not null | 1–120 chars |
| details | text | ≤ 1000 |
| category | text not null | `hitting`, `pitching`, `fielding_catching`, `baserunning`, `athleticism`, `attitude`, `academic`, `other` |
| metric | text | null or a key of `GOAL_STAT_METRICS` |
| target_value | numeric | required when `metric` is set, else null |
| status | text not null default `active` | `active`, `achieved`, `dropped` |
| sort_order | smallint not null default 0 | |
| created_by | uuid → auth.users, on delete set null | |
| created_by_role | text not null | `coach` or `player`; decides who may edit it |
| created_at, updated_at | timestamptz | `updated_at` trigger-maintained |
| deleted_at | timestamptz | set by a delete (soft delete); null while live |

Checks: the category list, the status list, `(metric is null) = (target_value is null)`, and a
guard trigger that `season_id` belongs to `team_id`. At most 30 goals per player,
team and season (service check).

### `player_personal_goals`

| column | type | notes |
|---|---|---|
| id | uuid pk | |
| user_id | uuid not null → auth.users, on delete cascade | the player's login |
| title | text not null | 1–120 |
| details | text | ≤ 1000 |
| target_date | date | optional |
| status | text not null default `active` | `active`, `achieved`, `dropped` |
| sort_order | smallint not null default 0 | |
| created_by | uuid → auth.users, on delete set null | the player or a parent |
| created_at, updated_at | timestamptz | |
| deleted_at | timestamptz | set by a delete (soft delete); null while live |

At most 30 per player.

Both goal tables are soft-deleted so Undo can restore a goal with its id, status, order and
notes: every read, count, move and note goal link skips rows with `deleted_at` set (a note on
one shows unattached). Restore works within `GOAL_UNDO_WINDOW_MS` (10 minutes); each delete then
purges the player's goals deleted longer ago (that season's, or the login's), which is when
their notes' goal link is set null.

### `player_personal_goal_hidden_teams`

`(user_id uuid → auth.users on delete cascade, team_id uuid → teams on delete cascade,
created_at)`, primary key `(user_id, team_id)`. A row hides all of that player's personal goals
from that team. No row = shared, so a team the player joins later sees them by default. Only the
player changes this; parents don't, because it's the player's choice who sees their goals.

### `player_notes`

| column | type | notes |
|---|---|---|
| id | uuid pk | |
| team_id | uuid not null → teams, on delete cascade | |
| player_id | uuid not null → players, on delete cascade | |
| section | text not null | `shared` (player section) or `coach` (coach notes) |
| body | text not null | 1–4000 chars, plain text, line breaks kept |
| season_goal_id | uuid → player_season_goals, on delete set null | |
| personal_goal_id | uuid → player_personal_goals, on delete set null | |
| author_user_id | uuid → auth.users, on delete set null | |
| author_role | text not null | `coach`, `player` or `parent`, fixed at write time |
| author_name | text not null | copied at write time, so a removed account still reads |
| created_at, updated_at | timestamptz | `updated_at` shown as "edited" |

Checks: at most one of the two goal ids set; `section = 'coach'` implies `author_role = 'coach'`.
A guard trigger refuses a `season_goal_id` whose goal is on another team or player, and a
`personal_goal_id` whose goal belongs to a login other than the roster row's `user_id`. Index on
`(team_id, player_id, section, created_at desc)`.

### `player_profiles.updated_by`

Add `updated_by uuid → auth.users on delete set null`, written by every profile write, so the
player can see "Last edited by Mom, Dec 10". The owner can write the row through RLS, so a
`before insert or update` trigger sets `updated_by` to `auth.uid()` for any signed-in writer;
only the service role (no `auth.uid()`) records another login, the editor its actions checked.
No other recruiting-page schema change.

### Types

Update `packages/database/src/types/supabase.ts` for the new tables and column.

## Shared code (`@baseball/shared`)

- `validation/player-development.ts`: zod schemas for every service input (create, update and
  delete of each goal kind and note, a list request with a cursor, and hide and show of a
  team for personal goals). Mobile validates with the same schemas.
- `constants/player-goals.ts`:
  - `GOAL_CATEGORIES` (the eight above, with labels; the first six reuse the practice-note labels)
  - `GOAL_STAT_METRICS`: a fixed list, each with `key`, `label`, `kind` (`batting` / `pitching`),
    `better` (`higher` / `lower`), `format` (`rate3` like .400, `pct`, `count`, `era2`). v1 list:
    AVG, OBP, SLG, OPS, K% (lower), BB, H, HR, RBI, SB, ERA (lower), WHIP (lower), pitching K,
    K per N innings, BB per N innings (lower). The builder maps each key to the field on the
    per-player rows `loadTeamSeasonStats` already returns, and drops any the loader doesn't
    provide.
  - `GOAL_LIMIT` (30), `NOTE_MAX_LENGTH` (4000)
- `utils/goal-progress.ts` (pure, tested): `goalProgress(metric, current, target)` →
  `{ current, target, fraction 0–1, met: boolean }`, respecting `better`. A rate stat with no
  plate appearances or no outs reports `current: null`.

## Services (`apps/web/src/lib/services/player-development/`)

Signature `(db, actorUserId, input: unknown) → ServiceResult`, as every MobileApiLayer service.

- `authorize.ts`: `loadDevelopmentAccess(db, teamId, playerId, actorUserId)` →
  `{ canView, isCoach, isPlayer, isParent, canDeleteAnyNote, playerUserId, personalGoalsVisible }`.
  It builds on `getPlayerAccess`, adds the coach, player and parent checks (all scoped to the
  team, as `getPlayerAccess` scopes them), and reads the hidden-teams row. Every service
  starts here; nothing else decides access.
- `load-development.ts`: `loadPlayerDevelopment(db, actor, { teamId, playerId, seasonId? })` →
  the seasons offered (the team's seasons, active first; default the active one), season goals
  with progress (stats from `loadTeamSeasonStats` for that season, using the team's
  **StatInnings**), personal goals (or a reason they're absent: no login / hidden from this team),
  the first page of player section notes, and, **only when `isCoach`**, the first page of coach
  notes. The response leaves the `coachNotes` key out entirely for others, so a non-coach
  response can't carry it. It also returns per-item `canEdit` / `canDelete` flags so the
  clients never decide access.
- `season-goals.ts`: `createSeasonGoal`, `updateSeasonGoal` (title, details, category, metric,
  target, status, sort order), `deleteSeasonGoal` (soft), `restoreSeasonGoal` (Undo, same rights
  as delete, within the undo window), `moveSeasonGoal`.
- `personal-goals.ts`: `listPersonalGoals(db, actor, { playerUserId })` for the account page,
  `createPersonalGoal`, `updatePersonalGoal`, `deletePersonalGoal` (soft), `restorePersonalGoal`
  (Undo), `setPersonalGoalsHidden`
  (`{ teamId, hidden }`, the player only). The actor must be the player or a parent linked to any
  roster row of that login.
- `player-notes.ts`: `listPlayerNotes` (one section, cursor on `created_at, id`, 30 per page),
  `createPlayerNote`, `updatePlayerNote` (author only), `deletePlayerNote`. `listPlayerNotes`
  and `createPlayerNote` refuse `section = 'coach'` unless `isCoach` (answering `not_found`, not
  `forbidden`, so the response doesn't reveal that a coach thread exists).
- Every write that names a goal checks it belongs to this team and player (season) or to this
  player's login (personal), before the guard trigger does.
- Edits carry the row's `updated_at` (`expectedUpdatedAt`) and answer `conflict` when it changed,
  as the promotion services do.

### Recruiting page for parents

- `lib/player-profile-access.ts`: `canEditRecruitingProfile(db, actorUserId, ownerUserId)`: true
  when the actor is the owner, or the actor has a `parent_player_links` row to an active `players`
  row whose `user_id` is the owner, **and** the actor has an active `team_members` row on that
  row's team. A removed parent loses the right; a stale link alone grants nothing. The same
  parent test gates personal goals.
- The `/players/me` server actions take an optional `ownerUserId` (default: the signed-in user)
  and check it with `canEditRecruitingProfile`. Player Pro is checked on the **owner**
  (`getPlayerPro(owner)`), and storage paths use the owner's id. Every write sets `updated_by`.
- Parents reach it at `/players/profile/[userId]`, which renders the same editor components
  (`ProfileEditor`, `PublishToggle`, `HighlightsManager`, `GalleryManager`, `CareerStats`) for that
  player, and 404s unless `canEditRecruitingProfile`. Its data loading is new: `/players/me`
  reads through the signed-in user's client and owner-only RLS, so the parent page reads the
  owner's profile, highlights and photos with the service role after the check. Move the load into
  one shared loader that both pages call, so they can't drift. A parent creates the profile there when the
  child is covered by Player Pro and has none (`createRecruitingProfile` for the owner).
- Entry point: a parent sees "Recruiting page" on each linked child's roster player page (and in
  the sidebar's player menu, if they have children with logins) linking there. `/players/me`
  shows "Last edited by <name>, <date>" when the last editor wasn't the player.

## Web UI

On the roster player page (`/teams/[teamId]/roster/[playerId]`), a new **Goals & notes** section
goes above "Development Notes". It's a client component fed by `loadPlayerDevelopment`, with
server actions wrapping the services:

```
Goals & notes                                         Season: [Spring 2027 ▾]
┌ Season goals ───────────────────────────────────────────────── [+ Goal] ┐
│ OBP  .392 → .400  ▓▓▓▓▓▓▓▓▓░  from live stats · set by Coach Alvarez     │
│ Clean DP feeds                 active · set by Marcus           [⋯]     │
└─────────────────────────────────────────────────────────────────────────┘
┌ Personal goals (shared by Marcus) ─────────────── [+ Goal] (player/parent) ┐
│ Sub-6.8 sixty · by Jul 1 2027        Two campus visits                     │
└────────────────────────────────────────────────────────────────────────────┘
┌ Player section ─────────────────┐ ┌ Coach notes · only coaches see this ┐
│ [note box] [about: goal ▾][Post]│ │ [note box]                   [Post] │
│ Coach Alvarez · Coach · Nov 18  │ │ Coach Kim · Nov 20                  │
│ OBP goal is in reach… (on: OBP) │ │ Keep his pitch count light in March │
│ … Load more                     │ │ … Load more                         │
└─────────────────────────────────┘ └─────────────────────────────────────┘
```

- The coach notes card renders only for coaches. It has a lock label and a distinct tinted
  surface, so a coach never posts there by mistake.
- Personal goals: the player sees a "Hide from this team" switch on the card. Others see
  "Shared by <first name>". For a player without a login, the card shows one line: "Personal
  goals appear once <first name> accepts their invitation." It's hidden entirely from a team the
  player hid it from.
- Goal status changes (Achieved, Dropped) and edits open an inline form, with Undo for a delete.
- A team with no seasons: the Season goals card says "Season goals need a season" and, for
  coaches, links to the team's Seasons page (web and mobile both have one). Personal goals and
  both note threads work without a season.
- A player's own account gets `/players/me/goals`: all personal goals, plus a list of their
  current teams with a hide or show switch each. A parent reaches the same page for a child at
  `/players/profile/[userId]/goals`.
- Themed classes only; no `dark:` variants, no raw hex (the `no-raw-colors` test).

## Mobile UI

All online-only through `/api/m/v1` and `@tanstack/react-query`, with no WatermelonDB tables
(DataAccessRule (mobile)).

Routes (thin wrappers over the services; `requireApiUser`, `serviceResponse`):

- `GET /api/m/v1/teams/:teamId/players/:playerId/development[?seasonId=]`
- `POST /api/m/v1/teams/:teamId/players/:playerId/season-goals`, `PATCH|DELETE …/season-goals/:goalId`
- `GET|POST /api/m/v1/teams/:teamId/players/:playerId/notes?section=shared|coach[&cursor=]`,
  `PATCH|DELETE …/notes/:noteId`
- `GET|POST /api/m/v1/players/:userId/personal-goals`, `PATCH|DELETE …/personal-goals/:goalId`,
  `PUT …/personal-goals/hidden-teams/:teamId` (`{ hidden }`)
- `GET /api/m/v1/me/development-players`: the roster rows the user may open goals for: their own
  rows and each linked child's, by team, with the team name.

Screens:

- `apps/mobile/app/(tabs)/more/roster/[playerId]/goals.tsx`: Goals & notes for a roster player,
  linked from the player screen (`[playerId]/index.tsx`) for everyone the screen already lets in.
  It has segments Goals / Player section / Coach notes, the last shown to coaches only, with a
  season picker on Goals.
- `apps/mobile/app/(tabs)/more/goals/index.tsx`: "Goals" in More, shown to anyone
  `development-players` returns rows for (players and parents). It lists them by team, and a row
  opens the same goals screen. When there's exactly one row, it opens straight to that player.
- Keyboard and scroll props through `useKeyboardAppearance` / `useScrollIndicatorStyle`; colors
  through `useThemeColors` (mobile `no-raw-colors` test).

## Errors and edge cases

- A player is deactivated (`is_active = false`, still on the team): coaches keep everything
  through the roster's disabled players; the player and parents lose access (see Who can do what).
- A player is traded or released in a league (`fn_transfer_player` / `fn_release_player` move
  `players.team_id`, so the old team's roster page 404s for them): the old team's goals and notes
  are **kept but hidden**. Nothing is deleted, and nobody sees them, because every read is scoped
  to the team the player is now on. If the player returns to that team, they reappear. No
  former-players screen. Season-goal progress follows the same rule: `loadTeamSeasonStats`
  counts only current players, so a hidden goal has no progress to show anyway.
- Account deleted: personal goals cascade away; notes keep `author_name`.
- A season deleted: its season goals cascade (the season's games lose it the same way).
- Stats unavailable (loader error): goals render without progress and the error is reported with
  `reportError` (`area: 'player-development.stats'`); the section still loads.
- Every service failure goes through `reportError` with team, player and actor ids, never note
  bodies.

## Testing

- Pure: `goalProgress` (higher/lower, no-sample nulls, met), the zod schemas.
- Services (mocked `db`, as `practice-notes.test.ts` does): the access table above, row by row.
  In particular: coach notes never reach a non-coach (staff, league admin, player, parent);
  `section = 'coach'` answers `not_found`; a parent linked on another team gets nothing; hidden
  personal goals are absent; the 30-goal limit; `expectedUpdatedAt` conflicts; a goal id from
  another team or player is refused.
- `canEditRecruitingProfile` and the parent path through the profile actions, including Pro
  checked on the owner.
- pgTAP (`supabase/tests/database`): `anon` and `authenticated` can't select, insert, update or
  delete any of the four tables; the guard triggers refuse cross-team goal links and a season of
  another team.
- Route tests for the new `/api/m/v1` routes in the existing route-test style.
- Mobile: the screens' access-driven rendering (coach segment absent for non-coaches).

## Docs

Add a **PlayerDevelopment** glossary entry in CLAUDE.md (tables, the access table, the service
directory, the routes, the screens, the parent recruiting-page rule), and note the migration in
the Database section ("apply before deploying the web code that reads it; mobile builds call the
new routes, so deploy the web before shipping one").

## Approaches considered

1. **New dedicated tables, service-role services, mobile through `/api/m/v1` (chosen).** It
   matches how the recent features (awards, player documents, roster) are built. The access
   rules span team roles, parent links, logins and a private section, and one service is the
   single place that enforces them.
2. **One combined journal table for goals and notes** (with a kind and an owner type). Fewer
   tables, but team-owned and login-owned rows would share one set of rules, which is where a
   leak would come from. Rejected.
3. **Reuse practice notes** (for example, a "season" pseudo-practice). It would mix with real
   practices, the practice list, attendance and the AI practice summary, and can't hold personal
   goals. Rejected.

## Decided with the user

- Season goals per team; personal goals on the player's login, shared with teams.
- Coaches get a private notes section and can also post in the player's section.
- Linked parents edit the recruiting page once the child has a login.
- Web and mobile in the first release.
- After a league trade or release, the old team's goals and notes are kept but hidden until the
  player returns to that team.

## Calls made in this document (check these)

- Personal goals are shared with every team by default, and only the player (not parents) can
  hide them from a team.
- Parents read season goals but don't create them, and take part through the player section.
- Staff, scorekeepers, league admins and platform admins read goals and the player section but
  never coach notes, and write nothing.
- Head coaches and athletic directors can delete anyone's note (moderation); others delete only
  their own.
- Goals can track a stat from a fixed list, with progress from the team's live stats for the
  season. There's no hand-entered progress; a goal without a stat is just active, achieved or
  dropped.
- No notifications in v1.
- Player and parent rights need an active roster row, and a parent's need an active team
  membership too; a leftover parent link grants nothing.
- Season goals always belong to a season; a team without one sets one up first.

## Left to the builder

- Exact component split, file names inside the service directory, and the server-action names.
- The mapping from each `GOAL_STAT_METRICS` key to the stats loader's row fields.
- Copy, empty states and loading states, within the sketches above.
- Whether the season picker and notes paging share one client component across web sections.
