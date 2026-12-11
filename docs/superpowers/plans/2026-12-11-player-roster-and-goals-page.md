# Goals & notes page and minimal player roster: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give goals and notes their own `/goals` page with a sidebar item, and show players and parents a minimal roster.

**Architecture:** A team-scoped `(app)/goals` route renders the existing `GoalsAndNotes` component through `loadPlayerDevelopment`, so access rules don't change. A pure `goalsLanding` helper decides who lands where. The roster page branches early on `seesEveryPlayer`: viewers who don't see every player get `MinimalRoster`, fed by `loadMinimalRoster`, which never reads contact columns.

**Tech Stack:** Next.js 14 App Router (server components), Supabase service-role client, jest.

**Spec:** `docs/superpowers/specs/2026-12-11-player-roster-and-goals-page-design.md`

## Global Constraints

- Web only; no mobile, migration or `/api/m/v1` change.
- No raw hex or unthemed hues in `components/` or `app/` (`no-raw-colors` test).
- A minimal-roster viewer's data contains no email, phone, invitation, parent, stats or disabled-player fields.
- Coaches, staff and scorekeepers keep today's roster page unchanged.

## Review Focus

- A player whose active team has no roster row for them (or a parent with no linked child there): `/goals` shows an empty state, never a crash or a redirect loop.
- A team without `player_development`: no sidebar item; visiting `/goals` shows the plan refusal message.
- A player opening another player's `/goals/[playerId]`: 404, same as an unknown id.
- A member of two teams: `/goals` and `/goals/[playerId]` use the active team; a player id from another team is a 404.
- A minimal-roster viewer: the loader's selected columns contain no `email` or `phone`.

---

### Task 1: Sidebar item and path registries

**Files:**
- Modify: `apps/web/src/lib/workspace/sidebar-menu.ts` (team menu, after Stats)
- Modify: `apps/web/src/lib/app-paths.ts` (`APP_PATH_PREFIXES` gains `'/goals'`)
- Modify: `apps/web/src/lib/workspace/workspace-paths.ts` (`WORKSPACE_PATH_KINDS` gains `goals: 'team'`)
- Test: `apps/web/src/lib/workspace/__tests__/sidebar-menu.test.ts`

**Interfaces:** Produces the menu item `link('/goals', 'Goals & notes', 'team')`, shown when `teamFeatures` includes `Feature.PLAYER_DEVELOPMENT`.

- [ ] Test `should add Goals & notes after Stats when the plan has goals and notes`: with `teamFeatures: [Feature.PLAYER_DEVELOPMENT]`, hrefs contain `/goals` at the index right after `/compliance`; without it, no `/goals`.
- [ ] Run it, see it fail; implement; run the sidebar, workspace-paths and app-paths suites, see them pass.
- [ ] Commit `feat(web): Goals & notes sidebar item`.

### Task 2: `/goals` landing and player pages

**Files:**
- Create: `apps/web/src/lib/player-development/goals-landing.ts`, test in `__tests__/goals-landing.test.ts`
- Create: `apps/web/src/app/(app)/goals/page.tsx`, `apps/web/src/app/(app)/goals/[playerId]/page.tsx`
- Modify: `apps/web/src/app/(app)/teams/[teamId]/roster/[playerId]/development-actions.ts` (`rosterPage` also returns `/goals/${playerId}`)

**Interfaces:**
- `interface GoalsChoice { playerId: string; firstName: string; lastName: string; jerseyNumber: string | null }`
- `goalsLanding(choices: GoalsChoice[], seesEveryPlayer: boolean): { kind: 'redirect'; playerId: string } | { kind: 'pick'; choices: GoalsChoice[] } | { kind: 'empty' }`

- [ ] Tests: no choices → `empty`; one choice and not `seesEveryPlayer` → `redirect` to it; one choice and `seesEveryPlayer` → `pick` (a coach of a one-player team still sees the list); several → `pick`, sorted by last then first name.
- [ ] Implement; tests pass.
- [ ] `/goals`: signed-in user, active team (`getActiveTeam`) or the no-team message; plan lacks the feature → `planRefusalMessage(Feature.PLAYER_DEVELOPMENT)`; choices are the team's active players (`players` with `team_id`, `is_active`, ordered by last name) when `seesEveryPlayer(getRosterAccess(...))`, else `listDevelopmentPlayers` rows for the active team; then render per `goalsLanding`.
- [ ] `/goals/[playerId]`: `loadPlayerDevelopment(db, user.id, { teamId: activeTeam.id, playerId })`; `not_found`/`forbidden` → `notFound()`; heading from `data.player`; "← All players" when the landing for this viewer is `pick`; then `<GoalsAndNotes initial teamId playerId />`.
- [ ] Revalidation: `rosterPage(input)` returns both pages.
- [ ] Type-check, lint, run tests; commit `feat(web): Goals & notes page`.

### Task 3: Roster player page links out

**Files:** Modify `apps/web/src/app/(app)/teams/[teamId]/roster/[playerId]/page.tsx`

- [ ] Replace the `<GoalsAndNotes …>` block with a card linking "Goals & notes →" to `/goals/${playerId}`, shown when `development?.ok`; drop the now unused import.
- [ ] Type-check, lint, existing tests pass; commit `feat(web): roster player page links to Goals & notes`.

### Task 4: Minimal roster

**Files:**
- Create: `apps/web/src/lib/roster/minimal-roster.ts`, test `apps/web/src/lib/roster/__tests__/minimal-roster.test.ts`
- Create: `apps/web/src/app/(app)/teams/[teamId]/roster/MinimalRoster.tsx`
- Modify: `apps/web/src/app/(app)/teams/[teamId]/roster/page.tsx` (early branch after the access check and self-heal)

**Interfaces:**
- `MINIMAL_PLAYER_COLUMNS = 'id, first_name, last_name, jersey_number, primary_position, user_id'`
- `loadMinimalRoster(db, teamId, viewerUserId): Promise<{ players: Array<{ id; firstName; lastName; jerseyNumber: string | null; position: string | null; canOpen: boolean }>; staff: Array<{ id; name; role }> }>` — staff are active `team_members` in `STAFF_ROLES`, names from `user_profiles` (`first_name, last_name` only); `canOpen` is the viewer's own row or a `parent_player_links` child.
- `MinimalRoster({ teamId, roster })` renders Players (`#`, Name, Pos) and Coaches & Staff (Name, Role).

- [ ] Tests: the select strings passed to the mocked client contain no `email` or `phone`; `canOpen` true only for the viewer's row and linked children; staff sorted head coach first, then by name.
- [ ] Implement; tests pass.
- [ ] Roster page: `if (!seesEveryPlayer(rosterAccess)) return <MinimalRoster …/>` right after the self-heal.
- [ ] Type-check, lint, full web jest; commit `feat(web): minimal roster for players and parents`.

### Task 5: Docs, mockup and review

- [ ] CLAUDE.md **PlayerDevelopment**: the web section lives at `/goals` (sidebar item, linked from the roster player page); **RosterAccess**: players and parents get the minimal roster.
- [ ] Update the player-view mockup (Goals & notes nav item, minimal roster).
- [ ] Commit; run CodeRabbit; fix real findings.
