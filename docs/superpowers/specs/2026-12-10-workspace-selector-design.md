# Workspace selector — design

Date: 2026-12-10 · Web only

## Intent

A user can hold several kinds of seat at once. Example: Chance Douglass is head
coach of North Star Charter High School (a team), organization admin of Boise
Mens Baseball (an organization), and through that league admin of MSBL 18+ and
MSBL 33+ (leagues). Today the web sidebar puts every one of those into one list
(team items, league admin items, an Organization link) with a League dropdown
in the middle, and the team header at the top always shows the team even on the
organization page. He wants one selector at the top to choose which
organization, league or team he is working on, with the sidebar showing that
one's admin view only.

## Goals

- One selector at the top of the sidebar listing every team, organization and
  league the user can manage, grouped by kind.
- The sidebar shows **only the chosen context's menu** (decided by the user),
  plus a few items that belong to no context.
- The menu always matches the page on screen.
- Users with one context see no selector and the menu they have today.

## Non-goals

- Mobile. The mobile app has its own TeamSwitcher; untouched.
- The platform admin panel (`/admin/*` for platform admins). Unchanged; a
  platform admin outside the panel keeps today's behavior except that a team
  they entered still shows its team menu.
- New pages. The menus link to pages that exist today.
- Permission changes. The selector lists only what the user already holds; every
  page keeps its own checks.

## Anti-goals

- The menu disagreeing with the page (org menu on League Admin, etc.).
- A switch that silently lands on another league's or team's data.
- Hiding a page a user could reach before with no way back to it.

## Approaches considered

- **A. The page decides the menu; the selector navigates (chosen).** Each app
  route belongs to a context kind (team, league, organization) or to none. The
  sidebar shows the menu for the page's context; on context-free pages it shows
  the remembered one. Choosing in the selector remembers the choice and goes to
  that context's home page. Pages link across contexts (the organization page's
  league "Open" buttons, League Admin's team pages), so this is the only way the
  menu can never disagree with the page.
- **B. The selector alone decides the menu.** Simpler, but following any
  cross-context link leaves the wrong menu showing. Rejected.
- **C. Separate URL area per context** (`/org/<slug>/…`, `/league/<slug>/…`).
  Cleanest model, but moves dozens of routes and links. Rejected as too large.

## Design

### Contexts

A context is `{ kind: 'team' | 'league' | 'organization', id }`. The user's
contexts:

- **Teams:** their active `team_members` teams (`getTeamsForUser`), any role. A
  platform admin who entered a team (`chooseActiveTeam` kind `entered`) has that
  one too.
- **Leagues:** their active `league_staff` seats (`getLeagueSeatsForUser`),
  admin or manager, org-granted included, set up or not.
- **Organizations:** their active `organization_staff` organizations
  (`getOrganizationsForUser`), **except automatic one-league organizations**
  (`organizations.auto_created`). Those mirror one league and would add a
  second entry for the same thing; their page stays reachable from that
  league's menu (below). *(Builder's call made in the design.)*

The selector shows when the user has two or more contexts.

### Which context the page is in

A pure function `contextKindForPath(pathname)` maps each `(app)` route:

| Kind | Paths |
|------|-------|
| organization | `/organization/<slug>` and below (the slug names the organization) |
| league | `/league/admin` and below, `/league/setup` and below |
| team | `/dashboard`, `/games`, `/practices`, `/compliance`, `/messages`, `/tournaments`, `/teams`, `/live`, `/schedule`, `/bullpen`, `/analytics`, exactly `/league` (the team's league page), and `/admin` and below for non–platform admins (the coach Admin page and create team) |
| none | `/settings`, `/training`, `/players/me`, `/players/profile` |

A disk-walk test (like `app-paths`) fails when a top-level `(app)` folder has no
entry, so a new route has to choose.

The context shown (`resolveWorkspace`, pure, called by the app layout):

1. Page kind **organization**: the organization whose slug is in the path, if
   the user admins it. An **automatic** organization resolves to its one
   league's context instead (league menu, its Organization item active), since
   its home page and `/o/<slug>` don't exist and the selector doesn't list it.
   *(Builder's call.)* If the user doesn't admin it, the page's own check
   refuses it; the sidebar falls back to step 4.
2. Page kind **league**: the league from the request's `?leagueId=` if the user
   holds that seat, else `pickLeagueSeat` (cookie, team's league, first
   seat). On the admin-only league pages (announcements, awards, import
   and the other pages that call `resolveAdminLeague` with `preferAdmin`) it
   uses `pickAdminSeat` instead, the same picker those pages use, so a
   remembered manager seat can't leave page and menu on different leagues.
   The list of those routes lives next to `contextKindForPath`, with a test
   that every page calling `preferAdmin` is in it. Every league-menu link also
   carries `?leagueId=<shown league>`. *(Builder's call.)*
3. Page kind **team**: the active team as today (`resolveActiveTeam`).
4. Page kind **none**, or the kind has nothing for this user (a league page for
   someone with no seat): the remembered context (cookie below) if still held,
   else the active team, else the first league seat, else the first
   organization.

The layout needs the query for step 2: the middleware forwards `leagueId` in a
request header (`x-league-id`, set or deleted on every request so a client value
never gets through), next to `PATHNAME_HEADER`.

### Remembering

- New cookie `active-workspace` holding `team`, `league` or
  `organization:<slug>`, httpOnly, one year. Readers always check it against
  what the user holds; an unheld value is ignored.
- The **middleware** writes it on every request to a page of kind team, league
  or organization, so context-free pages show the last context the user was in.
  It writes nothing (neither this cookie nor `active-league-id`) for prefetch
  requests (`next-router-prefetch` / `purpose: prefetch` headers), so merely
  viewing a page whose links are prefetched never changes the remembered
  context. A remembered `organization:<slug>` naming an automatic organization
  resolves to its league, as in step 1.
- On a request to `/league/admin` or below with `?leagueId=`, the middleware
  also writes `active-league-id` (as the existing switcher does after a
  switch), so the remembered league follows links like the organization page's
  "Open". Readers already ignore a league the user holds no seat in.
- `active-team-id` keeps working as today (middleware on `/teams/<id>/*`).
- Values taken from the URL are written only when well formed: a league or team
  id only when it is a UUID, an organization slug only when it is lowercase
  letters, digits and hyphens (at most 100); otherwise nothing is written (not
  even a bare `organization`). A crafted link could otherwise plant oversized
  one-year cookies and push every later request past the server's header limit.

### The selector

Replaces the sidebar's brand block (logo, name, sub-line) and the League
dropdown (`LeagueSwitcher` is removed; `leagueSwitchDestination` stays and is
reused).

- **Closed:** the current context's logo (team logo, league `logo_url`,
  organization logo, else `BrandMark`), its name, and a sub-line naming the kind
  ("Team", "League · Boise Mens Baseball", "Organization"). A chevron when there
  is a choice. With one context it renders exactly like today's brand block, no
  button.
- **Open:** a menu (button + `role="menu"` list, keyboard: arrows, Enter,
  Escape, focus returns to the button) with sections **Teams**,
  **Organizations**, **Leagues** (leagues grouped by organization name as the
  current switcher does), each sorted by name, the current one checked. Empty
  sections are left out.
- **Choosing** calls the server action `switchWorkspaceAction({ kind, id })`,
  which checks the user holds it (as `setActiveLeagueAction` does; a platform
  admin may also choose any existing team, as `chooseActiveTeam` lets them
  enter one), sets
  `active-workspace` and, for a team `active-team-id`, for a league
  `active-league-id`, and returns where to go:
  - team → `/dashboard`
  - league → `leagueSwitchDestination(pathname, search, id)` when already on a
    league page (keeps the section), else `/league/admin?leagueId=<id>`
    (League Admin sends an unfinished league to setup)
  - organization → `/organization/<slug>`

  The client then `router.push`es it. A refused or failed switch shows an inline
  error and leaves everything as it was (same pattern as `LeagueSwitcher`).
- Collapsed sidebar: the logo alone stays the button.
- An uploaded logo (team, league or organization) sits on `.logo-chip`, so a
  dark logo on a transparent background stays visible in Dark and Dugout;
  Light is unchanged.
- Colors: themed classes / `var(--app-*)` only (`no-raw-colors`). Team branding
  (`--team-sidebar-*`) applies only in team context.

### Menus

**Team** — as today's team items: Dashboard, Schedule, Practices (plan), Stats,
Messages, Tournaments, Roster, the team's League page and League Home (when the
team's league plan allows, `canShowLeagueNav`), Admin (non–platform admins).
The "Next up" card shows only here. League admin items no longer appear here.

**League** — League Admin, League Players, League Games / Fields / Schedule
Builder (when `schedules_games`), Announcements & sponsors, Awards, Import Data,
League Home (public, new tab). League Admin and League Players show on any plan,
to admins and managers (as their pages allow today); Awards to admins on any
plan; League Home to admins and managers when the league's plan includes league
management; the rest (League Games, Fields, Schedule Builder, Announcements &
sponsors, Import Data) to admins when the league's plan includes it. The plan is
the shown league's own (its `leagueFeatures`), never the user's team's, so a
paid team in another league unlocks nothing here. When the league's
organization is automatic and the user admins it: **Organization** →
`/organization/<slug>` (keeps today's way to its fields and settings).

**Organization** — Overview (`/organization/<slug>`), Home page
(`…/home`), Public page (`/o/<slug>`, new tab), then a **Leagues** heading
with one entry per league of the organization the user holds a seat in (the
switch action refuses any other; the heading is left out when none are left);
each switches to that league (same action) rather than being a plain link, so
the remembered league follows.

**Always, below the context menu** — Training (coaching role), My Profile,
Recruiting: <child>, Platform Admin (platform admins), Appearance.

**Users without a team keep what they reach today.** In league and organization
menus, a user with no team also gets Messages, Tournaments (creating one is how
league staff get a tournament team) and Admin (create team), below the context
menu. A user with **no context at all** (a self-signup Player Pro player, a
platform admin outside the panel who hasn't entered a team) gets today's team
menu unchanged. *(Builder's call, from the anti-goal.)*

### Data the layout loads

What it loads today, plus: organization `auto_created` and `logo_url`
(extend `getOrganizationsForUser`), the leagues of each listed organization for
the organization menu (`getLeaguesForOrganization`, only for the organization
shown), and the shown league's `logo_url` (already on the seat). Reads stay
non-fatal as today; a failed read leaves that section out and logs with the
user id.

## Testing

- `contextKindForPath`: every row of the table, trailing slashes, the bare
  `/league` vs `/league/admin` split, `/admin` for platform admins vs others;
  disk-walk test over `src/app/(app)`.
- `resolveWorkspace`: each step and fallback, stale cookie, unheld
  `?leagueId=`, automatic organization by URL, platform admin entered team.
- `switchWorkspaceAction`: refuses unheld team, league, organization; sets the
  right cookies; destinations.
- Middleware: writes `active-workspace` per kind, forwards and strips
  `x-league-id`, writes `active-league-id` only on `/league/admin*`, writes
  nothing on prefetch requests.
- Sidebar: menus per context, selector hidden with one context, Next up only
  in team context, no league items in team context, manager vs admin seat.
- `WorkspaceSelector`: grouping, sorting, current checked, keyboard, error.

## Left to the builder

File and component names beyond those above, the exact menu styling within the
existing `sb-*` classes, and the order of steps.
