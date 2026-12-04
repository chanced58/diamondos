# Platform Admin Panel: sign-in and nested structure

Date: 2026-12-04
Status: draft, awaiting approval

## Why

A platform admin can't be a coach, a league admin or an organization admin.
Today every sign-in lands on `/dashboard`, which is built for those roles,
so a platform admin lands on a page that shows them nothing. They reach the
admin panel only through a sidebar icon.

The admin panel is also flat: All Teams, All Leagues, Organizations and All
Users sit side by side. Nothing shows how they fit together. The platform
is now organized as **Organization → League → Team**, and the panel should
follow that shape so an admin can find any team or player by walking down
from its organization.

## Goals

1. A platform admin who signs in lands on the Platform Admin panel (`/admin`).
2. The panel is click-through pages: Organizations → an organization →
   its leagues → a league → its teams → a team. Breadcrumbs sit at the top
   of each page.
3. Each organization has a **Players** panel. It lists every roster player
   in that organization's leagues, with their current **League › Team**, or
   **Unassigned** when they are in a league but on no team. A **Pro** badge
   marks players who have a Player Pro account.
4. **Every league belongs to an organization.** A league made without one
   gets its own one-league organization automatically.
5. **Who schedules games is a per-league switch** that the organization
   admin controls. Being in an organization no longer forces a league to
   schedule its own games.
6. An **Independent teams** section, next to Organizations, lists teams
   that aren't in any league.

## Non-goals

- No change to what coaches, league admins or organization admins see when
  they sign in.
- No change to the mobile app. Platform admins work on the web.
- No platform-wide player search. Players are listed per organization.
- No change to Player Pro management (activation stays on its own page).
- No new editing tools in the tree pages. They link to the existing
  league and team admin pages for changes.

## Anti-goals (would count as failure even if it works)

- A platform admin who is also a tournament head coach (the one seat they
  can hold, see **TournamentCreatorSeat** in CLAUDE.md) losing access to
  their tournament team. They still land on `/admin`, and the team must stay
  reachable.
- A league whose games come from its coaches (switch off) losing stats or
  standings because it was put into an organization.
- A non-admin user ever being sent to `/admin`, or seeing admin data.

## Constraints

- The production database has no organizations, leagues or teams yet (checked
  2026-12-04), so there is no existing data to move. The migration still has
  to be safe to run on a database that has some.
- Migrations need approval of the target database before they're applied
  (prod is the only environment).
- Light theme must stay pixel-identical. New pages use themed classes only
  (the `no-raw-colors` test).
- `/admin/**` is already a themed path, so new routes under it need no
  `THEMED_PATH_PREFIXES` change. Check this.

## Approaches considered (panel layout)

1. **Click-through pages with breadcrumbs — chosen.** Each level is its own
   page and URL. You can bookmark or share any page, it works on a phone, and
   it builds on the existing `/admin/organizations/[organizationId]` and
   `/admin/leagues/[leagueId]` pages. The cost: moving between two leagues
   takes a step back.
2. **Expandable tree on one page.** You see everything at once, but it gets
   crowded with many leagues and doesn't fit a phone.
3. **Side-by-side columns (Finder style).** Fast to browse, but too wide for
   smaller screens.

## Design

### 1. Sign-in goes to Platform Admin

Make one helper, `postSignInPath(db, userId, requested)`. It returns
`/admin` for a platform admin when the requested path is the default
(`/dashboard`, or no path given). Any other user, or a deep link the user
asked for (`?next=` or `redirectTo`), keeps today's path.

Use it everywhere a signed-in user is sent to `/dashboard`:

- `app/auth/callback/route.ts` (magic link and invite links)
- `app/auth/callback/hash/page.tsx` and `/api/auth/set-session` (the hash
  flow)
- `app/(auth)/login/page.tsx` and `middleware.ts` (already signed in,
  visiting `/login`)

The `/dashboard` page also redirects platform admins to `/admin`, but **only
when they haven't entered a team**, meaning there is no `active-team-id`
cookie. Once an admin enters a team from the panel (which sets that cookie),
the team's Dashboard link and the panel's "Back to Team" link work as they do
today. Their own tournament team stays reachable the same way. *(Builder
check, my call.)*

### 2. Every league belongs to an organization

New migration:

- Create a one-league organization for any league that has none (named after
  the league, with a unique slug).
- **The league's admin becomes that organization's admin** (decided
  2026-12-04). Copy the league's active, direct (not org-granted) league
  admins into `organization_staff`, **except platform admins**. Every create
  path does the same for the league admin it names. A platform admin is never
  given an organization or league seat. Add a guard trigger on
  `organization_staff` and `league_staff`, like
  `prevent_platform_admin_team_membership`. `createLeagueAction` stops
  making the platform admin the league admin when no email is given; the
  league is created with no admin until one is invited.
- Make `leagues.organization_id` NOT NULL.
- Every code path that creates a league creates or picks an organization:
  - platform admin "Create league" (`admin/leagues/create`): choose an
    existing organization or "New organization (same name as the league)"
  - `inviteLeagueAdminAction` (`admin/leagues/actions.ts`, which makes a
    placeholder league and subscription for an invited league admin) moves
    onto the Organizations page as "Create league and invite admin" and makes
    a one-league organization. *(My call.)*
  - `createOrganizationLeague` already sets one
  - The unused `supabase/functions/create-league` edge function lets any
    signed-in user create a league, and it would break under NOT NULL.
    Delete it. *(My call.)*
- Detaching a league from an organization becomes **Move to another
  organization** (or "its own new organization"). A league can never be left
  without one. `detachLeague`'s future-games guard still applies to a move.
- **Moving out of a one-league organization:** the league's fields go with
  it, and the emptied automatic organization is deleted. This is the usual
  case, a standalone league joining a real organization. A move out of an
  organization that still has other leagues keeps today's rule: fields stay
  with the organization. *(My call.)*
- Playing fields: once every league has an organization, new fields belong
  to the organization. League-owned fields (`playing_fields.league_id`) stay
  allowed in the schema, so nothing has to move.

### 3. Who schedules games: a per-league switch

- Drop the rule that a league inside an organization must schedule its own
  games. Remove the `schedules_games` check from
  `guard_organization_league_rules`. Remove `guard_organization_league_members`,
  which refused league-owned opponent teams in organization leagues; a league
  with the switch off may use them again, as standalone leagues do today.
- The switch is `leagues.schedules_games`, as now. It appears on the
  organization admin page for each league, and on the platform admin league
  page. Organization admins and platform admins can change it.
  League admins see it but can't change it.
- `setLeagueSchedulesGames` is authorized for organization admins and
  platform admins, not league admins. An organization admin holds an
  org-granted league admin seat, so the check has to look at
  `organization_staff`, not the seat. The current switch in
  `LeagueAdminClient` becomes read-only, saying who can change it.
- **Starting value** *(my call)*: every create form (platform "Create league",
  "Create league and invite admin", the organization admin's "Create league")
  shows the switch. It defaults to **off**: coaches' games count, which is
  how standalone leagues work today.
- **Setup wizard** *(my call)*: `league/setup/actions.ts` branches on
  `schedules_games`, not on `organization_id != null`. With every league in
  an organization, the old test would give every youth league league-managed
  teams. While setup isn't finished (`setup_completed_at` is null), the
  wizard may still turn the switch on for an `adult` league, as today.
  After setup, only organization and platform admins change it.
- Trade-off the switch shows next to it: with it off, games coaches create
  count, and moving a player to another team rewrites where their past
  stats show. That was the reason the original rule existed.

### 4. Panel structure (click-through pages)

Sidebar for platform admins (replaces the current flat list):

```
Overview            /admin
Organizations       /admin/organizations
Independent teams   /admin/independent-teams
All Users           /admin/users
Player Pro          /admin/players
Import Data         /admin/imports
Billing             /admin/billing
Errors              /admin/errors
Site Branding       /admin/branding
```

**All Teams** and **All Leagues** leave the sidebar. Their pages redirect
to `/admin/organizations`. Create team and Create league move onto the pages
where they belong (see below).

Pages and breadcrumbs:

| Page | URL | Shows |
|---|---|---|
| Organizations | `/admin/organizations` | Each organization with league, team and player counts. "Create organization". |
| Organization | `/admin/organizations/[orgId]` | Tabs: **Leagues** (each league, its team count, its scheduling switch, Move) and **Players**. Organization admins. "Create league". |
| League | `/admin/organizations/[orgId]/leagues/[leagueId]` | Teams in the league with player counts, league admins, the scheduling switch, link to the existing league admin page. **Teams** means real teams (active `league_members.team_id`) and league-owned opponent teams (`league_members.opponent_team_id`, used by leagues with the switch off), marked "League roster, not on the app", with roster from `opponent_players` and no "Enter team". **Add team** adds an existing independent team to the league. *(My call.)* |
| Team | `/admin/organizations/[orgId]/leagues/[leagueId]/teams/[teamId]` | Roster (name, jersey, Pro badge), staff, and "Enter team" (today's `/teams/[id]/admin` link). |
| Independent teams | `/admin/independent-teams` | Teams in no active league, with member count and "Enter team". "Create team". |
| Independent team | `/admin/independent-teams/[teamId]` | Same as the Team page. |

Breadcrumb example: `Platform Admin › Metro Baseball › North League › Eagles`.

The existing `/admin/leagues/[leagueId]` page redirects to its nested URL.
Every nested page checks that the URL's parts match (the league is in that
organization, the team is in that league), and answers 404 if not.

The Overview page (`/admin`) keeps its quick links and error count. The
"Select Team Environment" grid goes away, because the tree replaces it.

### 5. Players panel (inside an organization)

`league_players` alone isn't a full list. Coaches who add one player at a
time, and teams joining a league, never write to it. So the list is a union
*(my call)*:

- every active player on a real team that is an active member of one of the
  organization's leagues (`player_team_memberships`), plus
- every `league_players` row in those leagues that is not guest-only and has
  no such team, shown as **Unassigned**.

League-owned opponent rosters (`opponent_players`) show on their team page,
not in this list, because they aren't app players. Columns:

| Player | Assignment | Pro |
|---|---|---|
| Sam Ortiz #12 | North League › Eagles | Pro |
| Jo Lee | North League › Unassigned | |

- **Assignment** is the player's active team membership
  (`player_team_memberships`, active) on a team that is an active member of
  that league. No such team means **Unassigned** (a free agent).
- A player registered in two of the organization's leagues gets one line per
  league.
- **Pro** shows when the player's account (`players.user_id`) has an
  active or trial Player Pro subscription.
- Filters: league, assigned or unassigned, name search. Sorted by last name.
- Page size of 100 with paging, since one organization can have thousands of
  players.
- Read-only. Each row links to the player's team page (or the league admin's
  Players page for unassigned players) for any changes.

### Data loading

New service module `apps/web/src/lib/services/platform-admin/`, using the
service-role client and `authorizePlatformAdmin`, with the usual
`ServiceResult` return:

- `loadOrganizationTree` (organizations with counts)
- `loadOrganizationLeagues`
- `loadLeagueTeams`
- `loadTeamRoster`
- `listOrganizationPlayers`
- `listIndependentTeams`

The pure logic gets unit tests:

- turning memberships into "League › Team" or "Unassigned"
- `postSignInPath`

The migration gets pgTAP tests:

- NOT NULL
- the backfill
- an organization league with the switch off is allowed
- an opponent-team member is allowed when the switch is off

## Left to the builder

- Exact counts and columns on the Organizations list.
- Empty states and their wording.
- Whether the Players tab is a URL segment (`/players`) or a `?tab=` query.
- How the slug for an automatic one-league organization is made unique
  (append `-2`, `-3`… is fine).
- Updating CLAUDE.md: the **Organization** and **SchedulesGames** glossary
  entries (the rule change, NOT NULL), a new **PlatformAdminPanel** entry,
  and a migration note.
