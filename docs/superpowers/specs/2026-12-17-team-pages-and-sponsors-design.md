# Team pages and team sponsors — design

Date: 2026-12-17. Status: draft for approval.

## Why

Teams in a league are reachable only incidentally. The public team page
(`/l/[slug]/team/[teamId]`, **TeamStatPage**) is linked from a team's name on
the league home, mostly from Standings, and a league can turn Standings off.
League-owned teams (opponent teams the league added as members) have no page.
The organization home (`/o/[slug]`) lists leagues but no teams.

Teams also raise money by selling sponsorships, usually for jerseys and other
costs. The team page should thank those sponsors with each sponsor's photo
and link, the way the league home's "Our sponsors" block does.

## Goals

1. Every team in a league can be reached from the league home and from the
   organization home, whatever sections the league has turned on.
2. League-owned teams get a team page.
3. A team's page can show sponsors (name, photo, optional link, optional
   dates), managed by the team's coaches or by league admins.

## Non-goals

- Pages for historical teams (from an import). They stay plain text and are
  never listed.
- A page for a team that is in no league. A team page exists only under a
  league.
- Announcements on team pages. Only sponsors.
- Click or view counting for sponsors, and online payment for sponsorships.
- A team-owned URL or slug. The page stays under the league's slug.

## Anti-goals

- Light must stay pixel-identical on pages that aren't changing (theming rule).
- A coach must never be able to change a league's or organization's items, or
  another team's sponsors.
- A signed-out visitor must never see team names of a league whose visibility
  is `signed_in` (on the organization home included).
- Older mobile builds must keep working: response fields are added only as
  optional (**AppVersionWarning** compatibility rule).

## Decisions (made with Chance)

- **Which teams get a page:** app teams (including **LeagueManagedTeam**s,
  which are real `teams` rows) and league-owned teams. A league-owned team is
  an `opponent_teams` row with `league_id` = this league, `linked_team_id` null
  (not a **LeagueRosterRecord**) and `is_historical` false, that has an active
  `league_members` row in this league. Historical teams get none.
- **Who manages a team's sponsors:** the team's coaches, for their own team,
  and league admins, for any team in their league. A league-owned team has no
  coaches, so only league admins (and platform admins) manage its sponsors.
- **Plan:** either plan. An app team may have sponsors when its features
  include `Feature.CUSTOM_BRANDING`, or when any league it is an active member
  of includes `Feature.LEAGUE_MANAGEMENT`. A league-owned team uses its own
  league's plan only.
- **Approach for storage:** a third owner in the existing promotions system
  (below).
- **Organization home:** each league card gets an expandable list of its
  teams.

## Approaches considered

Sponsor storage:

- **A — Third owner in the shared promotions core (chosen).** New
  `team_sponsor_ads` table, display column on `teams` and `opponent_teams`, the
  `lib/services/promotions/` core gains team owners, and `PromotionsManager`
  gets a sponsors-only mode. This reuses upload, dates, ordering, stale-edit
  checks and the display components, and sponsors follow the team into any
  league.
- **B — A team column on `league_sponsor_ads`.** Rejected. An app team in two
  leagues would keep two lists, and coaches would need writes on a league
  table that the current guards keep closed to them.
- **C — A separate sponsor feature for teams.** Rejected. It duplicates most
  of the promotions code for no gain.

Organization home:

- **A — Teams listed under each league card (chosen).** One click from the
  organization to any team.
- **B — Leave it to the league home's Teams section.** Rejected: two clicks.

## Design

### 1. Who is a team of a league

A new pure helper and a loader (`lib/league-home/league-teams.ts`) define
which teams belong to a league. A **league team** is an app team (`team_id`) or
a league-owned team (above) that either is an active `league_members` member
or has any snapshot row in this league, in any season or source. Each one
carries its name, logo, kind (`team` / `opponent_team`) and division. Every
new surface uses this definition, filtered as follows (builder check, Claude's
call):

- **Page lookup and links:** every league team. A team that left the league
  keeps its page, and its name stays linked in past seasons, so shared links
  don't break.
- **Teams section on the league home:** the league teams of the season being
  shown, meaning those with a standings row in it. When the shown season is
  the league's current season, active members are added even with no row yet.
- **Organization home:** active members only (today's teams).

### 2. Team page for both kinds

- URL unchanged: `/l/[slug]/team/[id]`. The loader (`getTeamStatPageData`,
  `getTeamMeta`) works out the kind. The id is an app team when a snapshot row
  or a listed team has that `team_id`, and a league-owned team when it has
  that `opponent_team_id` and the team is league-owned by this league. Any
  other id is a 404 (no id from another league may leak a name, as today).
- **No 404 for a listed team with no rows in the season.** A team listed in
  §1 that has no snapshot rows for the chosen season shows its header with a
  0-0 record and "No games this season", and its sponsors. Today such a page
  is a 404, so a Teams link to a team that hasn't played would break.
- **League-owned team content:** the snapshot stores only standings rows for
  them (record, runs, streak, division) in live seasons, and no player lines.
  The page shows the hero and record, and leaves out the team stat panel and
  batting and pitching tables when it has no rows for them. Name and logo come
  from `opponent_teams`.
- **`opponent_teams.stats_visible` (decided with Chance):** a league-owned
  team's page always exists with its record, rank, division and sponsors (its
  record is already public in the standings). Its team stat panel and batting
  and pitching tables show only when `stats_visible` is true (default false,
  switched on League Admin's opponent team page). The server leaves the rows
  out when it is false, so they never reach the client. The same rule applies
  to the mobile league team response. App teams are unaffected.
- **Rank** counts every team in the standings, app and league-owned, instead
  of app teams only. App teams' ranks can change in leagues with league-owned
  members. That's intended, since it matches the standings table.
- **Links:** every place that links a team today (standings, leaders,
  spotlights, recent and upcoming games, awards, league stats) also links a
  league-owned team's name. Historical teams stay unlinked. `teamHref` is
  unchanged. Callers that test `team_id` before linking now also accept a
  league-owned `opponent_team_id`, using the set of listed teams so a
  historical team's id is never linked.

### 3. Teams section on the league home

- An always-shown **Teams** section on `/l/[slug]`. It isn't a configurable
  section and can't be turned off, because that would bring back the gap. It
  sits right before the footer.
- A compact grid of logo plus name, grouped by division when the league has
  divisions, each linking to the team page for the season the page shows.
  "No teams yet." when the league has none.
- Sketch:

  ```
  Teams
  ── North ─────────────────────────────
  [◎ Tigers]   [◎ Cubs]    [◎ Rays]
  ── South ─────────────────────────────
  [◎ Hawks]    [◎ Owls]
  ```

- Mobile league home: an optional `teams` field on the league home response
  (never added to `sections`, whose enum older apps parse strictly) and a
  Teams list on the mobile league home opening the mobile league team screen.

### 4. Teams on the organization home

- Each card in `LeagueButtons` keeps its link to the league home and gains a
  "Teams (N)" disclosure (`<details>`, no client JS) listing that league's
  listed teams, each linking to `/l/<league slug>/team/<id>`.
- `loadOrganizationHomeData` reads the shown leagues' listed teams in one
  query. For a league with `visibility = 'signed_in'`, the list is left out
  for signed-out visitors (the page reads the user, as the league page does),
  and the card shows the league link only.

### 5. Team sponsors — data

Migration `<timestamp>_team_sponsor_ads.sql`:

- `team_sponsor_ads`: the `league_sponsor_ads` columns (sponsor name 1–80,
  photo path required, optional http(s) link, optional start and end dates
  with `time_zone`, `sort_order`, `created_by`, `created_at`, `updated_at`),
  keyed by exactly one of `team_id` (→ `teams`, on delete cascade) or
  `opponent_team_id` (→ `opponent_teams`, on delete cascade), check
  `team_sponsor_ads_one_owner`. RLS on with no policies (service role only).
- `teams.sponsor_ads_display` and `opponent_teams.sponsor_ads_display`
  (`hidden` / `constant` / `slideshow`, default `hidden`), changed only by the
  service role (guard triggers, HINT `promotion_display_change_not_allowed`,
  as `20261212000001` does for leagues), since RLS lets coaches update their
  own `teams` row.
- `insert_team_sponsor_ad` and `move_team_sponsor_ad` (service role only),
  under a per-team advisory lock, limit `MAX_TEAM_SPONSOR_ADS` = 30 (HINT
  `promotion_limit_reached`), as `insert_organization_promotion` and
  `move_league_promotion` do.
- Photos in the `league-media` bucket at `teams/<id>/ads/<uuid>.<ext>` and
  `opponent-teams/<id>/ads/<uuid>.<ext>`.
- Apply the migration before deploying the web code that reads it (CLAUDE.md
  Database list gets the entry).

### 6. Team sponsors — services and gate

- `PromotionOwner` gains `{ kind: 'team' }` and `{ kind: 'opponent_team' }`.
  These owners support the sponsor ad kind only. Announcements for them are
  refused at the type level where practical, and by the services otherwise.
  `promotionTable`, `ownerColumn`, `ownerTable`, `mediaPrefix` and
  `promotionErrorArea` (new ErrorLog area `team.sponsors`) cover them.
- `lib/services/teams/team-sponsors.ts`: `loadTeamSponsorsAdmin`,
  `saveTeamSponsorAd`, `deleteTeamSponsorAd`, `moveTeamSponsorAd`,
  `setTeamSponsorDisplay`, wrapping the shared core.
- **Who** (`authorizeTeamSponsorWrite`):
  - app team: an active `team_members` head coach, assistant coach or athletic
    director of the team (the roles the branding action allows), or a league
    admin of any league the team is an active member of, or a platform admin;
  - league-owned team: a league admin of its league, or a platform admin.
  - Then the **plan** (`teamSponsorsAllowed`): for an app team, its features
    include `custom_branding` (`loadFeatures`) or any league it is an active
    member of includes `league_management` (`leaguePromotionsAllowed`); for a
    league-owned team, its league includes `league_management`. Otherwise
    `forbidden` "This team's plan doesn't include sponsors." A feature lookup
    failure refuses, as branding does.
- `POST /api/league/media` takes exactly one of `leagueId`, `organizationId`,
  `teamId` or `opponentTeamId`, and only `sponsorAds` for the team owners,
  authorized by `authorizeTeamSponsorWrite`.

### 7. Team sponsors — where they're managed (web only)

- **Coaches:** a Sponsors section on the team admin page
  (`/teams/[teamId]/admin`), shown to the roles above. When the plan doesn't
  allow it, a short note shows what plan it needs instead of the form, as
  Team Branding does.
- **A team in no league** (builder check, Claude's call): sponsors would show
  nowhere, so the gate also requires the app team to be an active member of
  at least one league. Its coaches see a note instead of the form: "Sponsors
  show on your team's page on your league's site. They're available once your
  team is in a league." The services and media route refuse with `conflict`.
- **League admins:** a Sponsors card on `/league/admin/teams/[teamId]` (app
  and league-managed teams) and `/league/admin/opponent-teams/[opponentTeamId]`
  (league-owned teams). No `/teams/*` links on these pages, since those change
  the active team.
- **Platform admins:** the same card on the platform admin league team page
  and league roster page (`…/leagues/[leagueId]/teams/[teamId]`,
  `…/rosters/[opponentTeamId]`).
- All render `PromotionsManager` in a sponsors-only mode (one list, one
  display choice), with server actions bound to the team owner.

### 8. Team sponsors — display

- On the web team page, an "Our sponsors" block right after the team stat
  panel (after the hero when there's no panel), drawn by the league home's
  `Sponsors` component (white Light-island tiles, `rel="sponsored noopener
  noreferrer"`), with `PromotionRefresh` reloading at the next start or end.
- Shown only while current and allowed by the plan (§6), whatever league page
  the team is viewed under. An app team in two leagues shows the same sponsors
  on both.
- Mobile league team screen: an optional `sponsorAds` field on the league team
  response (the same shape the league home uses), drawn with the existing
  `PromoBlocks` sponsor component. The mobile screen also opens league-owned
  teams, since the web loader now serves them.

## Constraints

- The theming rules: no raw colors, Light unchanged, logos on `.logo-chip`,
  sponsor photos on white Light islands.
- `/api/m/v1` additive-only rule.
- A new ErrorLog area (`team.sponsors`) goes in the CLAUDE.md list.
- Tests: the listed-team rule, team-page kind resolution and no-404 rule, the
  rank change, the gate (each role, each plan path, league-owned team), the
  guard triggers and functions (pgTAP), the media route's new owners, the
  `stats_visible` rule, the no-league refusal, and the
  organization home's signed-in-only hiding.

## Left to the builder

- Exact component names, file split, and how `PromotionsManager`'s
  sponsors-only mode is expressed.
- Query shapes, including reading listed teams for several leagues at once.
- Copy for empty states and plan notes, following existing wording.
- The CLAUDE.md glossary entries (extend **TeamStatPage** and **SponsorAd**,
  or add **TeamSponsor**).
