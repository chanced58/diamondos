# Workspace Selector Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the sidebar's team header and League dropdown with a workspace selector (teams, organizations, leagues). The sidebar then shows only the menu of the workspace the page belongs to.

**Architecture:** Pure modules in `apps/web/src/lib/workspace/` map a path to a workspace kind, resolve the shown workspace from the path, cookies and the user's seats, and build the menu. The middleware remembers the workspace kind in a cookie and forwards `?leagueId=`. The app layout resolves the workspace and passes it to `Sidebar`, which renders `WorkspaceSelector` and the built menu.

**Tech Stack:** Next.js 14 App Router, TypeScript, Jest (`renderToStaticMarkup` for components), Supabase JS.

**Spec:** `docs/superpowers/specs/2026-12-10-workspace-selector-design.md`

## Global Constraints

- Web only (`apps/web`); mobile untouched.
- Platform admin panel (`/admin/*` for platform admins) unchanged.
- No raw hex or unthemed hues in `components/` or `app/` (`no-raw-colors` test); use themed classes or `var(--app-*)`.
- Cookie `active-workspace`: value `team`, `league` or `organization:<slug>`; httpOnly, `sameSite: 'lax'`, path `/`, max age one year (`60 * 60 * 24 * 365`).
- Request header `x-league-id`: always set or deleted by the middleware (never passes a client value).
- Middleware writes no cookie on prefetch requests (`next-router-prefetch` header present, or `purpose`/`sec-purpose` header containing `prefetch`).
- Every cookie value is a hint; readers check it against what the user holds.
- Selector shows only with 2+ workspaces; with one, the brand block renders as today.
- File names kebab-case; components PascalCase; tests read like sentences.

## Review Focus

1. A user with exactly one team and nothing else must see the same sidebar as today (Next up card, team items, no selector). Pinned in Task 4 (`buildSidebarMenu`) and Task 6 (Sidebar).
2. A league-only staff member (no team) must still reach Messages, Tournaments and Admin (create team). Pinned in Task 4.
3. A stale cookie (`organization:<slug>` the user no longer admins, `team` with no team) must fall back without crashing. Pinned in Task 3.
4. On `/organization/<auto-slug>`, the sidebar shows that league's menu with Organization active, and the selector marks that league as current. Pinned in Task 3 and Task 4.
5. A failed or refused switch must leave the page as it was and show an inline error. Pinned in Task 5.

Plan refinement of the spec (my call): in the league menu, **League Admin** and **League Players** show whatever the plan, because those pages aren't plan-gated. Without that, a league on a free plan would have an empty menu. Awards (any plan, per CLAUDE.md **LeagueAward**) is admin-only. Games, Fields, Schedule Builder, Announcements, Import Data and League Home follow `canShowLeagueNav` as today.

---

### Task 1: Path → workspace kind

**Files:**
- Create: `apps/web/src/lib/workspace/workspace-paths.ts`
- Test: `apps/web/src/lib/workspace/__tests__/workspace-paths.test.ts`

**Interfaces:**
- Produces:
  - `type WorkspaceKind = 'team' | 'league' | 'organization'`
  - `contextKindForPath(pathname: string, opts: { isPlatformAdmin: boolean }): WorkspaceKind | null`
  - `organizationSlugForPath(pathname: string): string | null` (the slug from `/organization/<slug>…`, URI-decoded)
  - `ADMIN_ONLY_LEAGUE_PATHS: readonly string[]` = `['/league/admin/announcements', '/league/admin/awards', '/league/admin/import']`
  - `isAdminOnlyLeaguePath(pathname: string): boolean` (segment-boundary match)
  - `WORKSPACE_PATH_KINDS: Readonly<Record<string, WorkspaceKind | null | 'by-subpath'>>`: one entry per top-level `(app)` folder (`admin`, `analytics`, `bullpen`, `compliance`, `dashboard`, `games`, `league`, `live`, `messages`, `organization`, `players`, `practices`, `schedule`, `settings`, `teams`, `tournaments`, `training`); `league`, `admin` and `players` are `'by-subpath'`.

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  ['/organization/boise-mens-baseball', 'organization'],
  ['/organization/boise-mens-baseball/home', 'organization'],
  ['/league/admin', 'league'], ['/league/admin/games/abc', 'league'], ['/league/setup', 'league'],
  ['/league', 'team'], ['/league/', 'team'],
  ['/dashboard', 'team'], ['/games/1/score', 'team'], ['/teams/t1/roster', 'team'], ['/messages', 'team'],
  ['/practices', 'team'], ['/compliance', 'team'], ['/tournaments', 'team'], ['/live/x', 'team'],
  ['/schedule', 'team'], ['/bullpen', 'team'], ['/analytics', 'team'],
  ['/settings/appearance', null], ['/training', null], ['/players/me', null], ['/players/profile/u1', null],
  ['/leagues', null],
])('should map %s to %s for a non-platform admin', (path, kind) => {
  expect(contextKindForPath(path, { isPlatformAdmin: false })).toBe(kind);
});
it('should map /admin and /admin/create-team to team for a non-platform admin', …);
it('should map /admin to null for a platform admin', …);
it('should read the organization slug from the path', () => {
  expect(organizationSlugForPath('/organization/boise-mens-baseball/home')).toBe('boise-mens-baseball');
  expect(organizationSlugForPath('/league/admin')).toBeNull();
});
it('should treat announcements, awards and import as admin-only league pages', …); // and '/league/admin/players' false, '/league/admin/awardsx' false
it('should list every top-level (app) folder', () => { /* readdirSync(app/(app)) dirs not starting with '_' or '(' each a key of WORKSPACE_PATH_KINDS */ });
it('should list every league page that resolves its league with preferAdmin', () => {
  /* walk app/(app)/league/admin for page.tsx files whose source contains 'preferAdmin: true';
     each file's route path must satisfy isAdminOnlyLeaguePath */
});
```

- [ ] **Step 2: Run to verify it fails.** Run `pnpm --filter web exec jest src/lib/workspace/__tests__/workspace-paths.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `workspace-paths.ts`. Strip trailing slashes before matching. `contextKindForPath` reads `WORKSPACE_PATH_KINDS` for the first segment and resolves the `'by-subpath'` entries: `league` (exactly `/league` → team; `/league/admin…` and `/league/setup…` → league; else null), `admin` (team unless platform admin → null), `players` → null.
- [ ] **Step 4: Run to verify it passes.**
- [ ] **Step 5: Commit** `feat(workspace): map app routes to workspace kinds`.

### Task 2: Workspace cookie and middleware

**Files:**
- Create: `apps/web/src/lib/workspace/workspace-cookie.ts` (pure; imported by the edge middleware, so no `next/headers`)
- Modify: `apps/web/src/lib/request-path.ts` (add `LEAGUE_ID_HEADER = 'x-league-id'`)
- Modify: `apps/web/src/middleware.ts`
- Test: `apps/web/src/lib/workspace/__tests__/workspace-cookie.test.ts`, `apps/web/src/__tests__/middleware.test.ts`

**Interfaces:**
- Consumes: `contextKindForPath`, `organizationSlugForPath` (Task 1); `ACTIVE_LEAGUE_COOKIE` (`lib/league-admin/active-league-cookie.ts`). Importing that file pulls in `next/headers`; move the constant into `workspace-cookie.ts` and re-export it from `active-league-cookie.ts`.
- Produces:
  - `ACTIVE_WORKSPACE_COOKIE = 'active-workspace'`, `WORKSPACE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365`
  - `type RememberedWorkspace = { kind: 'team' } | { kind: 'league' } | { kind: 'organization'; slug: string }`
  - `parseWorkspaceCookie(value: string | null | undefined): RememberedWorkspace | null` (unknown or empty → null; `organization:` with an empty slug → null)
  - `formatWorkspaceCookie(w: RememberedWorkspace): string`
  - `isPrefetchRequest(headers: Headers): boolean`

- [ ] **Step 1: Write the failing tests.**
  - The cookie test round-trips the three kinds, and parses `'bogus'`, `''`, `'organization:'` and `undefined` to `null`.
  - In the middleware test, change the `@supabase/ssr` mock so a test can return a signed-in user (a module-level `let mockUser` read by `getUser`). Add tests that read `response.cookies.get(...)` and the forwarded request header `x-middleware-request-x-league-id`:
    - `should remember the organization workspace on /organization/boise-mens-baseball` → `active-workspace` = `organization:boise-mens-baseball`
    - `should remember the league workspace and league on /league/admin/games?leagueId=L1` → `active-workspace` = `league`, `active-league-id` = `L1`
    - `should remember the team workspace on /dashboard`
    - `should not touch active-workspace on /settings/appearance`
    - `should not write active-league-id on /league?leagueId=L1` (the `/league` page is team kind)
    - `should write no workspace or league cookie on a prefetch request` (header `next-router-prefetch: 1`)
    - `should forward leagueId as x-league-id and drop a client-sent x-league-id when the query has none`
- [ ] **Step 2: Run to verify it fails.**
- [ ] **Step 3: Implement.**
  - In `middleware`, next to `PATHNAME_HEADER`, set `LEAGUE_ID_HEADER` from `request.nextUrl.searchParams.get('leagueId')`, or delete it when absent. This must happen before the first `NextResponse.next({ request })`.
  - After the existing `active-team-id` block, and only for a signed-in user on a non-prefetch request:
    - When `contextKindForPath(pathname, { isPlatformAdmin: false })` is non-null, set `active-workspace`. Platform admins hold no seats, so readers ignore the value for them.
    - On a `/league/admin…` path with `leagueId`, set `active-league-id` with the same options `setActiveLeagueAction` uses.
- [ ] **Step 4: Run both test files to verify they pass.**
- [ ] **Step 5: Commit** `feat(workspace): remember the workspace kind in the middleware`.

### Task 3: Resolve the shown workspace and the selector options

**Files:**
- Modify: `packages/database/src/queries/organizations.ts` (`getOrganizationsForUser` also selects `logo_url, auto_created`; return type gains `logo_url: string | null; auto_created: boolean`)
- Create: `apps/web/src/lib/workspace/resolve-workspace.ts`
- Test: `apps/web/src/lib/workspace/__tests__/resolve-workspace.test.ts`

**Interfaces:**
- Consumes: `WorkspaceKind` (Task 1), `RememberedWorkspace` (Task 2), `pickLeagueSeat` / `pickAdminSeat` (`lib/league-admin/resolve-admin-league.ts`), `LeagueSeat` (`@baseball/database`).
- Produces:
  ```ts
  interface WorkspaceTeam { id: string; name: string; subtitle: string | null; logoUrl: string | null }
  interface WorkspaceOrganization { id: string; name: string; slug: string; logoUrl: string | null; autoCreated: boolean }
  type Workspace =
    | { kind: 'team'; team: WorkspaceTeam }
    | { kind: 'league'; league: LeagueSeat; viaOrganization: WorkspaceOrganization | null } // set when reached through an automatic organization's page
    | { kind: 'organization'; organization: WorkspaceOrganization };
  interface WorkspaceOptions {
    teams: WorkspaceTeam[];
    organizations: WorkspaceOrganization[];                        // automatic ones excluded
    leagueGroups: Array<{ label: string; leagues: LeagueSeat[] }>; // by organization_name, null → 'Other leagues'
  }
  function resolveWorkspace(input: {
    pathKind: WorkspaceKind | null;
    pathOrganizationSlug: string | null;
    requestedLeagueId: string | null;
    adminOnlyLeaguePage: boolean;
    remembered: RememberedWorkspace | null;
    rememberedLeagueId: string | null;
    activeTeam: WorkspaceTeam | null;
    activeTeamLeagueId: string | null;
    seats: LeagueSeat[];
    organizations: WorkspaceOrganization[];
  }): Workspace | null;
  function buildWorkspaceOptions(teams: WorkspaceTeam[], seats: LeagueSeat[], organizations: WorkspaceOrganization[]): WorkspaceOptions;
  function workspaceCount(options: WorkspaceOptions): number;
  function workspaceKey(w: Workspace): string; // 'team:<id>' | 'league:<id>' | 'organization:<id>'
  ```
  Teams, organizations and leagues within a group are sorted by name (`localeCompare`), then id.

- [ ] **Step 1: Write the failing tests** (fixtures: team North Star; organization Boise Mens (`autoCreated: false`); seats MSBL 18+ and MSBL 33+ under it; one automatic organization `solo-league-org` whose one seat is "Solo League"):
  - `should show the organization named in the path when the user admins it`
  - `should show the automatic organization's league, marked via that organization, on its page`
  - `should fall back to the remembered workspace when the path names an organization the user doesn't admin`
  - `should show the requested league on a league page when the user holds that seat`
  - `should ignore a requested league the user holds no seat in and use the remembered league`
  - `should use the first admin seat on an admin-only league page when the remembered seat is a manager seat`
  - `should show the active team on a team page`
  - `should fall back to the remembered workspace on a team page when the user has no team`
  - `should use the remembered organization on a context-free page`
  - `should resolve a remembered automatic organization to its league`
  - `should ignore a stale remembered organization and show the active team`
  - `should fall back to team, then first seat, then first organization when nothing is remembered`
  - `should return null for a user with no team, seat or organization`
  - `should leave automatic organizations out of the selector options and group leagues by organization`
  - `should count teams, real organizations and seats` (fixture → 4)
- [ ] **Step 2: Run to verify it fails.**
- [ ] **Step 3: Implement** per the spec's steps 1–4.
  - League step: `(adminOnlyLeaguePage ? pickAdminSeat : pickLeagueSeat)(seats, { requestedLeagueId, rememberedLeagueId, activeTeamLeagueId })`, only when `seats.length > 0`.
  - Fallback step 4 order: remembered (if still held), active team, `pickLeagueSeat(seats, { rememberedLeagueId, activeTeamLeagueId })`, first real organization, then first automatic organization's league.
  - An automatic organization resolves to the seat whose `organization_id` equals its id. When there is none, fall through.
- [ ] **Step 4: Run to verify it passes**, plus `pnpm --filter web exec jest src/lib/services/me` (load-me still compiles and passes).
- [ ] **Step 5: Commit** `feat(workspace): resolve the shown workspace`.

### Task 4: Menu builder

**Files:**
- Create: `apps/web/src/lib/workspace/sidebar-menu.ts`
- Test: `apps/web/src/lib/workspace/__tests__/sidebar-menu.test.ts`

**Interfaces:**
- Consumes: `Workspace` (Task 3), `canShowLeagueNav` (`lib/league-tier.ts`), `Feature`.
- Produces:
  ```ts
  type MenuIcon = 'dash' | 'sched' | 'prac' | 'stats' | 'msg' | 'admin' | 'team' | 'plus' | 'gear';
  type MenuItem =
    | { type: 'link'; href: string; label: string; icon: MenuIcon; external?: boolean; badge?: string }
    | { type: 'switch'; key: string; label: string; icon: MenuIcon; target: { kind: 'league'; id: string } }
    | { type: 'heading'; label: string };
  function buildSidebarMenu(input: {
    workspace: Workspace | null;
    hasTeam: boolean;                     // the user has an active team (member or entered)
    teamId: string | null;
    teamLeague: { id: string; name: string; slug: string | null } | null; // the active team's league
    teamFeatures: Feature[] | undefined;
    leagueFeatures: Feature[] | undefined; // the shown league's in league context, else the team league's
    leagueSchedulesGames: boolean;
    organizationLeagues: Array<{ id: string; name: string }>; // organization context only
    isPlatformAdmin: boolean;
    showTraining: boolean; isCertified: boolean;
    hasPlayerProfile: boolean;
    childProfiles: Array<{ userId: string; firstName: string }>;
  }): { context: MenuItem[]; always: MenuItem[] };
  ```
  Team context also applies when `workspace` is null (zero-context user: today's team menu).

- [ ] **Step 1: Write the failing tests** (assert on hrefs and labels):
  - `should give a team workspace today's team items and no league admin items`: Dashboard `/dashboard`, Schedule `/games`, Stats `/compliance`, Messages `/messages`, Tournaments `/tournaments`, Roster `/teams/<id>/admin`, Admin `/admin`; no `/league/admin` href.
  - `should add the team's League page and League Home only when canShowLeagueNav allows`
  - `should give an admin seat every league item with its leagueId`: `/league/admin?leagueId=L1`, `/league/admin/players?leagueId=L1`, `/league/admin/announcements?leagueId=L1`, `/league/admin/awards?leagueId=L1`, `/league/admin/import?leagueId=L1`, and `/l/<slug>` external.
  - `should add League Games, Fields and Schedule Builder only when the league schedules games`
  - `should show League Admin, League Players and Awards on a free plan but hide plan-gated items`
  - `should give a manager seat only League Admin and League Players`
  - `should add an Organization link to a league reached through its automatic organization`: href `/organization/<slug>`, also present when the seat's organization is automatic and in the user's organizations.
  - `should give an organization Overview, Home page, Public page and a switch per league`: `/organization/boise`, `/organization/boise/home`, `/o/boise` external, heading `Leagues`, switch items `{ kind: 'league', id }`.
  - `should keep Messages, Tournaments and Admin in league and organization menus for a user with no team`
  - `should leave Messages, Tournaments and Admin out of league and organization menus for a user with a team`
  - `should put Training, My Profile, Recruiting and Appearance in the always group`; Training carries badge `!` when not certified; Platform Admin `/admin` only for platform admins.
- [ ] **Step 2: Run to verify it fails.**
- [ ] **Step 3: Implement.**
  - Labels and order follow today's `Sidebar.tsx` team items. Practices shows when `teamFeatures` includes `PRACTICE_PLANNING`.
  - The team's League item is labeled with the league name.
  - Appearance href is `/settings/appearance`.
- [ ] **Step 4: Run to verify it passes.**
- [ ] **Step 5: Commit** `feat(workspace): build sidebar menus per workspace`.

### Task 5: Switch action and selector component

**Files:**
- Create: `apps/web/src/lib/workspace/workspace-destination.ts` (pure)
- Create: `apps/web/src/lib/workspace/switch-workspace-action.ts` (`'use server'`)
- Create: `apps/web/src/components/layout/use-workspace-switch.ts` (client hook)
- Create: `apps/web/src/components/layout/WorkspaceSelector.tsx`
- Delete: `apps/web/src/components/layout/LeagueSwitcher.tsx`; `setActiveLeagueAction` stays (the organization page's league "Open" uses it)
- Test: `apps/web/src/lib/workspace/__tests__/workspace-destination.test.ts`, `apps/web/src/lib/workspace/__tests__/switch-workspace-action.test.ts`, `apps/web/src/components/layout/__tests__/WorkspaceSelector.test.tsx`

**Interfaces:**
- Consumes: `leagueSwitchDestination`, `formatWorkspaceCookie`, `ACTIVE_WORKSPACE_COOKIE`, `WORKSPACE_COOKIE_MAX_AGE`, `ACTIVE_LEAGUE_COOKIE`, `Workspace`, `WorkspaceOptions`, `workspaceKey`, `getTeamsForUser`, `getLeagueSeatsForUser`, `getOrganizationsForUser`.
- Produces:
  - `workspaceDestination(target: { kind: 'team' } | { kind: 'league'; id: string } | { kind: 'organization'; slug: string }, pathname: string, search: string): string`:
    - team → `/dashboard`
    - league → `leagueSwitchDestination(pathname, new URLSearchParams(search), id) ?? '/league/admin?leagueId=<id>'`
    - organization → `/organization/<encoded slug>`
  - `switchWorkspaceAction(input: { kind: WorkspaceKind; id: string }): Promise<{ ok: true; slug?: string } | { ok: false }>`. It sets `active-workspace`. For a team it also sets `active-team-id` (httpOnly false, 30 days, as the middleware does); for a league, `active-league-id`. It refuses (ok false, nothing set) an id the user doesn't hold: no user, a team not in `getTeamsForUser`, a league not in seats, an organization not in `getOrganizationsForUser`. An organization switch returns its `slug`.
  - `useWorkspaceSwitch(): { switchTo(target: { kind: WorkspaceKind; id: string }): Promise<void>; pending: boolean; error: string | null }`. It calls the action, then `router.push(workspaceDestination(…, pathname, window.location.search))`. Messages: refused → `Could not switch to that workspace.`; thrown → `Could not switch. Please try again.`; each also logs `console.error('[workspace-switch] …', kind, id)`.
  - `<WorkspaceSelector workspace={Workspace | null} options={WorkspaceOptions} collapsed={boolean} fallbackName={string} />`:
    - Fewer than 2 workspaces: renders today's brand markup (logo or `BrandMark`, `sb-team`, `sb-team-sub`) with no button.
    - Otherwise: a `button` with `aria-haspopup="menu"` and `aria-expanded`, and a `role="menu"` list with `role="menuitemradio"` items and `aria-checked` on the current one (`workspaceKey`).
    - Sections Teams, Organizations, then Leagues by group label. Empty sections are omitted.
    - Sub-line: team → its `organization` text else `Team`; league → `League · <organization_name>` (no `·` part when null); organization → `Organization`.
    - Keyboard: ArrowUp/ArrowDown move focus, Enter/Space choose, Escape closes and returns focus to the button.
    - An error shows in `role="alert"` under the button.
    - `collapsed`: only the logo shows, still the button (title = current name).
    - Logo: team `logoUrl`, league seat `logo_url`, organization `logoUrl`, else `BrandMark`.

- [ ] **Step 1: Write the failing tests.**
  - Destination: each kind; a league switch from `/league/admin/games?season=2026` keeps the path and season; from `/dashboard` it goes to `/league/admin?leagueId=L2`.
  - Action: mock `next/headers` cookies and the queries.
    - `should refuse a team the user is not on and set no cookie`, and the same for a league and an organization.
    - `should set active-workspace and active-league-id for a held league`
    - `should set active-team-id for a held team`
    - `should return the slug for a held organization`
  - Selector (`renderToStaticMarkup`; mock `next/navigation` as in `Sidebar.test.tsx`):
    - `should render a plain brand block with one workspace`
    - `should render Teams, Organizations and Leagues sections with the current one checked`
    - `should show League · Boise Mens Baseball under a league`
  - With `@testing-library/react` (already a web dev dependency), mock `switchWorkspaceAction`:
    - `should move focus with the arrow keys and close on Escape, returning focus to the button`
    - `should push the destination after a held switch`
    - `should show "Could not switch to that workspace." and stay put when the switch is refused`
    - `should show only the logo button when collapsed`
- [ ] **Step 2: Run to verify it fails.**
- [ ] **Step 3: Implement.** Styles use existing `sb-*` classes plus themed utilities only.
- [ ] **Step 4: Run to verify it passes**, plus `pnpm --filter web exec jest src/__tests__/no-raw-colors.test.ts`.
- [ ] **Step 5: Commit** `feat(workspace): add the workspace selector and switch action`.

### Task 6: Wire the layout and sidebar

**Files:**
- Modify: `apps/web/src/app/(app)/layout.tsx`
- Modify: `apps/web/src/components/layout/Sidebar.tsx`
- Test: `apps/web/src/components/layout/__tests__/Sidebar.test.tsx`

**Interfaces:**
- Consumes: everything above.
- `Sidebar` props change:
  - Remove `leagueOptions`, `organizations`, `leagueId`, `leagueName`, `leagueSlug`, `isLeagueAdmin`.
  - Add `workspace: Workspace | null`, `workspaceOptions: WorkspaceOptions`, `menu: { context: MenuItem[]; always: MenuItem[] }`.
  - Keep `teamName`, `teamOrg`, `teamId`, `logoUrl`, colors, `isPlatformAdmin`, `userName`, `userRole`, `userInitials`, `isCertified`; `teamFeatures` stays for nothing else, so drop it if unused.
  - The layout calls `buildSidebarMenu`; `Sidebar` renders it.

- [ ] **Step 1: Update and add failing Sidebar tests.**
  - Rewrite the three existing tests to pass a `menu` built with `buildSidebarMenu`. Their assertions stay valid.
  - Add `should show the Next up card only in a team workspace`.
  - Add `should render a switch item as a button, not a link`.
  - Add `should not render the League dropdown`: no `id="league-switcher"`.
  - Add `should keep team branding colors only in a team workspace`.
- [ ] **Step 2: Run to verify it fails.**
- [ ] **Step 3: Implement.**
  - **Sidebar:**
    - Replace the brand block with `<WorkspaceSelector>` (the platform admin panel keeps its `Platform Admin` brand) and remove the `LeagueSwitcher` block.
    - Render `menu.context`, then a divider and `menu.always`. Keep the active-item logic, comparing hrefs without their query string.
    - Map `MenuIcon` to `Icon.*`. Switch items call `useWorkspaceSwitch().switchTo`.
    - The `isAdminPanel` branch is unchanged.
  - **Layout:**
    - Read `headers().get(PATHNAME_HEADER)` and `headers().get(LEAGUE_ID_HEADER)`, and the cookies `active-workspace` and `active-league-id`.
    - Build `WorkspaceTeam` from the active team: `subtitle` = `organization`, `logoUrl` = `logo_url`. For a platform admin's entered team, use the team only.
    - Map organizations to `WorkspaceOrganization`, then call `resolveWorkspace` and `buildWorkspaceOptions`.
    - `leagueFeatures`, `leagueSchedulesGames` and access: read for the shown league when the workspace is a league, else for the team's league (today's reads). `getLeagueAccess` is no longer needed for the menu, since the seat role decides admin.
    - Load `getLeaguesForOrganization(db, id)` only in organization context, non-fatal, logging `[app-layout] organization leagues lookup failed user=<id> org=<id>`.
    - Keep `sidebarRoleLabel`; pass the shown league's seat role.
- [ ] **Step 4: Run the web suite.** Run `pnpm --filter web exec jest` and `pnpm --filter web type-check` (or `pnpm type-check`). Expected: all pass.
- [ ] **Step 5: Manual check.** Run `pnpm dev:web` and sign in as described in the memory note's local E2E setup. If local sign-in is blocked, render each workspace's Sidebar markup from a test instead and record that the browser check was not done.
- [ ] **Step 6: Commit** `feat(workspace): show one workspace's menu in the sidebar`.

### Task 7: Documentation

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Update CLAUDE.md.**
  - Add a **WorkspaceSelector** glossary row: workspace kinds, `contextKindForPath` and its disk-walk test (a new top-level `(app)` folder must be added to `WORKSPACE_PATH_KINDS`), the `active-workspace` cookie, the `x-league-id` header, prefetch skipping, automatic organizations resolving to their league, and the menu rules.
  - In **Organization**, replace the `LeagueSwitcher` sentences with the selector, keeping `pickSidebarLeague` / `leagueSwitchDestination` accurate.
  - In the Theming section's `APP_PATH_PREFIXES` bullet, add that a new `(app)` folder also needs a `WORKSPACE_PATH_KINDS` entry.
- [ ] **Step 2: Commit** `docs: document the workspace selector`.
