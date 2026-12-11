# A Goals & notes page, and a minimal roster for players and parents

Date: 2026-12-11. Web only.

## Why

A player who signs in has no clear way to reach their goals and notes. They
sit at the bottom of the roster player page (Roster → their own name →
past the stats), and the sidebar doesn't link to them. The phone app already
gives them their own screen (More → Goals). The roster page also shows players
and parents much more than they need: every coach's email, phone and training
status, every parent's phone and email and which kids they're linked to,
pending invitations with email addresses, deactivated players, and season
stats for the whole team.

## Goals

1. **Goals & notes get their own page**, `/goals`, with a sidebar item for
   everyone on the team (players, parents, coaches, staff).
2. **Players and parents see a minimal roster**: teammates and coach names,
   nothing else.

## Non-goals

- Mobile. It already has More → Goals for players and parents, and coaches
  open a player's goals from the roster. The mobile roster isn't changed.
- Who may read or write which goal or note. `loadDevelopmentAccess` and the
  player-development services decide that today, and they stay as they are.
  This change moves where the section appears, not what it allows.
- The personal-goals pages `/players/me/goals` and
  `/players/profile/[userId]/goals`, and the practice "Development Notes"
  history on the player page. Both stay where they are.

## Anti-goals

- Hiding contact details only in the browser. For a minimal view the server
  doesn't read or send emails, phones, pending invitations, parent links or
  stats, so they never reach the page's HTML or client props.
- Changing what coaches, staff and scorekeepers see on the roster.

## Decisions made with you

- Roster for players and parents: **teammates plus coach names**. Player list
  with jersey, name and position only. Coaches listed by name and role. No
  email or phone, no parents section, no deactivated players, no stats, no
  invite tags.
- Goals page: **a sidebar item for everyone**. Players and parents land on
  their own (or their child's) goals; coaches and staff pick any player. The
  section comes off the roster player page.

## Approaches considered

1. **A team-scoped `/goals` route rendering the existing `GoalsAndNotes`
   component** (picked). One new route, same component, loader and server
   actions as today, so access rules and behavior don't change. Fits the
   sidebar's team menu and the workspace path registry.
2. **A tab on the roster player page.** Less code, but it keeps goals behind
   Roster → player, which is the discoverability problem you raised.
3. **Extend `/players/me/goals` to team goals.** That page is about one
   login's personal goals across teams. Mixing in team season goals and coach
   notes would blur two different things, and coaches have no "me" there.

## Design

### 1. `/goals` (new, `(app)/goals`)

- **Sidebar**: a "Goals & notes" item right after Stats in the team menu,
  shown when the active team's plan includes `Feature.PLAYER_DEVELOPMENT`
  (any role on the team). Not shown in league or organization menus.
- **Path registry**: add `/goals` to `APP_PATH_PREFIXES` and `goals: 'team'`
  to `WORKSPACE_PATH_KINDS` (the disk-walk tests require both).
- **`/goals`, no player chosen** (active team):
  - Viewers who see every player (`seesEveryPlayer`: coaches, staff,
    scorekeepers, league admins, platform admins): a list of the team's
    active players (jersey, name, position), each linking to
    `/goals/[playerId]`.
  - A player: redirect to their own roster row on the active team.
  - A parent: their linked children on the active team; with exactly one,
    redirect straight to them.
  - Nobody to show (or the team's plan lacks the feature): an empty state
    that says why (the plan refusal message for the latter).
- **`/goals/[playerId]`**: the player's name and jersey as the heading, a
  "← All players" link for viewers who have more than one player to choose
  from, then `GoalsAndNotes` fed by `loadPlayerDevelopment` with the active
  team, exactly as the roster player page does now. `not_found` or
  `forbidden` from the loader answers 404, so a player id doesn't reveal
  whether that player exists. The roster player page links with `?teamId=`, and
  the page loads that team when given: a league admin opening another team's
  roster keeps their own active team. "← All players" shows only on the
  active team, whose list `/goals` is.
- **Server actions**: reuse `roster/[playerId]/development-actions.ts`
  (move them to a shared place if that reads cleaner); every write also
  revalidates `/goals/[playerId]`.

### 2. Roster player page

The `GoalsAndNotes` section is removed. In its place, a one-line card
"Goals & notes →" linking to `/goals/[playerId]`, shown when the team's plan
includes goals and notes and the viewer can open them. Everything else on the
page stays.

### 3. Roster page: the minimal view

Decided per viewer with `seesEveryPlayer(rosterAccess)`. When it is false (a
player, a parent, or another member with no staff role), the page renders the
minimal view:

- **Players**: `#`, Name, Pos. No B/T, Yr, stat columns, invite tags or
  actions. The viewer's own row (player) or linked children (parent) still
  link to the player page; other names are plain text, as today.
- **Coaches & staff**: name and role only. No email, phone, training status,
  pending invitations or invite/edit controls.
- **Not shown**: the Parents section, Disabled players, "Manage users".
- **Not queried**: pending invitations, parent rows, other parents' links,
  profile emails and phones, season stats, disabled players. The one parent
  link read is the viewer's own (`parent_user_id` = the viewer), to know which
  children's names they may open.

Viewers who see every player keep today's page unchanged.

## Left to the builder

- Splitting the roster page so the minimal view is its own component and
  query path, rather than many `isMinimal &&` branches through the current
  file. Recommended: an early branch that loads the small data set and
  renders `MinimalRoster`.
- Whether the coach picker on `/goals` shows a goal count per player.
  Recommended: leave it out for now.
- Tests: the sidebar item (feature on and off, every role), the `/goals`
  landing rule (pure helper: who is redirected where), and the minimal
  roster's data (a test that its loader selects no email, phone or
  invitation columns). Update CLAUDE.md's **PlayerDevelopment** entry.
