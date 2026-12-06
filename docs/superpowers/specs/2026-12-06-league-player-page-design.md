# League player page — design

Date: 2026-12-06
Status: draft, awaiting approval

## Intent

Every player in a league gets a page of their own showing their stats from
every season they played, like the back of a baseball card: just the numbers,
season by season, with career totals. No analysis, no highlights, no charts.
Fans, parents, players and coaches all use it; the page serves all of them the
same way.

Today player names on the public league site (leaders, league stats, team
pages, spotlights) lead nowhere. The Pro recruiting page (`/p/[handle]`) has
career stats, but only from games scored in the app, never imported seasons,
and only for Pro players.

Many players are minors, so a league says whether its players may be minors,
and if so only signed-in people who belong to the league see its player pages.

## Goals

- A page per player, reached from any player name on the league site.
- One row per season per team, across **every league** the player has lines
  in, live and imported seasons alike, with a career line.
- Numbers that match the league pages exactly (same stat lines, same season
  source rules, same opt-out handling).
- A traded, released or departed player keeps every past season, under the
  team they played it for, in every kind of league.
- A per-league "players may be minors" setting that limits who sees player
  pages.

## Non-goals

- Mobile app screen (web only for now; mobile league screens keep unlinked
  names). The mobile league-admin scoring settings screen does not get the
  minors switch either.
- Fielding table, advanced stats (QAB%, hard-hit %, K%, wOBA), game logs,
  splits, charts, photos, bios, jersey, position.
- Fixing player identity: if an import marked a known player **(new)**, the
  page shows two people. Merging players is separate work.
- Games of a team that has since **left** the league: the live builder only
  looks at active member teams' games, and that stays as it is.
- Links from the signed-in app's League Stats / Team Comparison pages.
- Open Graph image for the page.
- The minors setting hides player **pages** only; names and numbers on the
  leaders, league stats and team pages keep today's rules.

## Anti-goals

- A player page that disagrees with that league's leaders or team page.
- Showing anything a league's own pages would hide from the same viewer
  (a `signed_in` league's seasons to the public, an opted-out player's numbers
  to the public), or a minors league's player page to someone outside it.
- Leaking another league's team or player data through a URL guessed under
  this league's slug.

## Approaches

1. **Widen the existing league stat lines (chosen).** The three snapshot
   builders (live, SchedulesGames, imported) write more counts into
   `league_player_stat_snapshot.stats`; the page reads the player's rows from
   every league. Fast reads, numbers identical to the league pages, imports,
   settled reconciliations, manual results and import de-duplication already
   handled. Cost: one snapshot rebuild so existing seasons get the new counts.
2. **Compute per page view** from `game_events` and historical rows, like
   `computeCareerStats`. No rebuild, but replays a career's games on every
   view and would re-implement rules that live only in the snapshot builders
   (one book per league game, overrides, manual results, one copy per imported
   game) — the way the page drifts from the league pages. Rejected.
3. **A separate per-player career table.** Duplicates option 1 with a new table
   to keep in step. Dropped.

Decided in conversation:

- **Identity across leagues:** the record in the URL plus any other `players`
  rows linked to the same account (`players.user_id`, set only by an accepted
  invitation — never match by email, per **PlayerPro**). Unlinked records stay
  separate.
- **Fix live crediting here** (section 2), even though it also changes leaders
  and team pages in leagues where teams create their own games.
- **Minors setting** (section 3): who may see, and existing leagues' defaults,
  as the user chose.

## Constraints from the codebase

- `league_player_stat_snapshot` holds, per `(league_id, season, source)`, a
  `scope = 'season'` row per player (whole season, shown under the latest
  team) and `scope = 'team'` rows. SchedulesGames and imported builders write
  real per-team rows; the live builder for team-created games writes a copy of
  the season row under the player's **current** team (fixed in section 2).
  All go through `combinePlayerStats`
  (`apps/web/src/lib/league-snapshot/aggregate.ts`).
- Its `stats` blob today has only: avg, obp, slg, ops, homeRuns, rbi, hits,
  runs, doubles, triples, walks, qabPct, hardHitPct, era, whip, strikeoutsP,
  fieldingPct. `plate_appearances` and `innings_pitched_outs` are columns.
- A season shows one source: live once played, else import (`chooseSeasonView`,
  `league_snapshot_seasons`). Every league page filters by it.
- League visibility is `public` or `signed_in` (`resolveVisibility`).
- Games scored in the app produce no W/L/SV decisions and no home runs allowed
  (pitching). They do record `STOLEN_BASE` events, which the batting reducer
  doesn't tally yet; manual results store `sb`
  (`league_game_manual_batting_lines.sb`), dropped by `lineToBattingStats`.
  Imports often carry SB, GS, W, L, SV, HR allowed (`BattingCounts`,
  `PitchingCounts`).
- ERA is per the league's **StatInnings**, already applied in the stored `era`.
- `stats` is JSONB: adding keys needs no migration; the mobile wire reads only
  existing keys.
- `compareSeasonNames` sorts **newest first** and ranks names without a
  recognizable year/term after every ranked name.

## Design

### 1. Wider stat lines

`combinePlayerStats` writes these extra keys (counts, integers):

| Key | Live / scheduled | Import |
|---|---|---|
| `battingGames` | `BattingStats.gamesAppeared` | games played on batting lines |
| `atBats` | `atBats` | `ab` |
| `strikeoutsB` | `strikeouts` | `so` |
| `hitByPitch` | `hitByPitch` | `hbp` |
| `sacrificeFlies` | `sacrificeFlies` | `sf` |
| `sacrificeHits` | `sacrificeHits` | `sh` |
| `stolenBases` | new `BattingStats.stolenBases` (below) | `sb` |
| `pitchingGames` | `PitchingStats.gamesAppeared` | `g` when every pitching line has it, else games played on pitching lines (new path: `pitchingStatsFromCounts` ignores `g` today) |
| `hitsAllowed` | `hitsAllowed` | `h` |
| `runsAllowed` | `runsAllowed` | `r` |
| `earnedRunsAllowed` | `earnedRunsAllowed` | `er` |
| `walksAllowed` | `walksAllowed` | `bb` |
| `gamesStarted`, `wins`, `losses`, `saves`, `homeRunsAllowed` | — (absent) | `gs`, `w`, `l`, `sv`, `hr` |

Rules:

- A key a source doesn't have is **left out** of the blob, never written as 0,
  so the page can tell "none" from "not recorded".
- Batting keys only when the player has a batting line, pitching keys only with
  a pitching line (existing keys keep today's always-written behaviour).
- Import-only keys (and `stolenBases`, `pitchingGames` from imports) reach
  `combinePlayerStats` through an optional per-player "extra counts" map only
  the imported builder passes. Inside one scope's group of lines, a key is
  written only when **every** line in the group has it (a partial sum is never
  written). *(Builder-check call.)*
- **Stolen bases from the app** *(my call)*: add `stolenBases` (and
  `caughtStealing` if the event model makes it free) to `BattingStats`,
  tallied by `deriveBattingStats` from `STOLEN_BASE` events credited to the
  runner, and carried from manual batting lines by `lineToBattingStats` /
  `manualLinesToBattingStats`. A `BattingStats` field is additive; check that
  other consumers (stats pages, wire) ignore unknown fields.

After deploy, run the league snapshot rebuild once
(`GET /api/cron/rebuild-league-snapshots`); the 6-hourly job does it anyway.
Until a league is rebuilt its rows lack the new keys and those cells show "—".

### 2. Credit live seasons to the team that played them

In `recomputeTeamGameSnapshot` (`lib/league-snapshot/recompute.ts`), for
leagues where teams create their own games:

- The players counted are everyone in the `game_lineups` of the season's games
  (non-guest, or guest with `count_toward_stats`, as the reducers already
  decide), not the current roster of member teams. Names come from `players`
  by id (whatever team, or none, they are on now). Opt-out from
  `league_players` as today.
- A player's **team** line for team T comes from the games whose
  `games.team_id = T`: run the reducers per team over that team's games (or
  split events by game → team), so a player traded mid-season gets one
  `scope = 'team'` row per team.
- The **season** line is the player's whole season across teams, shown under
  the team of their latest game (same rule as the imported builder's
  `latestTeam`).
- Team stats, standings and spotlights keep their current inputs; check that
  per-team roster aggregation (`rosterIds` at ~line 206) uses the new per-team
  lines rather than current `players.team_id`.

Effect, stated in the PR and CLAUDE.md: in those leagues, leaders and team
pages now credit a traded player's past games to the team they played for,
and released or departed players stay on past seasons' leaders and team pages.

### 3. "Players may be minors"

- New column `leagues.players_may_be_minors boolean not null` (migration).
  Backfill: `false` for levels `adult` and `adult_recreation`, `true` for every
  other level and for a null level (the user's choice; admins change it). New
  leagues: default `true` in the column.
- Setup wizard (`(app)/league/setup/league-setup-wizard.tsx`, step 1 with the
  level): a checkbox "Some players may be under 18", pre-set from the level
  (unchecked for adult/adult recreation) until the admin touches it; saved with
  the league. Add the field to `leagueSetupStep1Schema`.
- League admin (`(app)/league/admin`, the league details area): the same
  switch, saved by league admins (and platform admins from the platform admin
  league page) through a service that authorizes like the other league
  settings services (`authorizeLeagueStaff`, admin only, `allowPlatformAdmin`).
  RLS lets any staff update `leagues`, so the service enforces admin.
- Who may see a minors league's player pages: a signed-in user who is a
  platform admin, holds an active `league_staff` seat in the league (organization
  admins hold derived seats), or is an active `team_members` member of a team
  with an active `league_members` row in the league. Helper
  `canViewLeaguePlayerPages(db, leagueId, userId)` in `lib/league-home/`
  (service role).
- This applies **per league on the page**: the page league must pass, or the
  page shows a "Sign in with an account in this league to see player pages"
  view (signed-out) or a "Player pages in this league are visible to its
  members" view (signed in, not a member). Seasons from **another** league are
  shown only if that league passes too (its visibility and its minors rule);
  otherwise its rows are left out silently.
- In a minors league, player names on the public pages still link to the page;
  the page itself does the gating.

### 4. Route and data loading

Page: `/l/[slug]/player/[playerId]`
(`apps/web/src/app/l/[slug]/player/[playerId]/page.tsx`), always Light, the
league's theme from `[slug]`. URL builder `playerHref(slug, playerId)` in a
non-server-only `lib/league-home/player-href.ts` (as `team-href.ts`).

Loader `getPlayerPageData(slug, playerId, viewer)` in
`lib/league-home/player-load.ts` (service role, `server-only`; `viewer` = the
signed-in user id or null):

1. League by slug; not found → 404; `resolveVisibility` blocked → the team
   page's blocked view; minors rule fails → the views in section 3.
2. The page player must have at least one snapshot row **in this league**;
   otherwise 404 (no browsing another league's player under this slug).
3. Player set = `{playerId}` ∪ every `players.id` with the same non-null
   `user_id`. For a **public** (signed-out) viewer, the join is dropped — only
   `{playerId}` — when the player has `public_opt_out` in any league they have
   rows in. *(My call, from the earlier privacy choice; a minors league never
   shows a public viewer anything.)*
4. Read all `league_player_stat_snapshot` rows for that player set, every
   league, both scopes, both sources (paged past the PostgREST row cap).
5. For each league in the result: load the league (name, slug, visibility,
   `players_may_be_minors`, `scoring_settings` for **StatInnings**) and its
   `league_snapshot_seasons`; keep, per season, only the source that league's
   pages show (`chooseSeasonView` rule).
6. Drop each league this viewer can't see (visibility, minors rule).
7. Public viewer: drop rows with `public_opt_out`. If that leaves the page
   league with no rows, 404.

### 5. Rows

Each table (batting, pitching) lists, **oldest first** (reverse of
`compareSeasonNames`, then league name, then team name; unranked season names
fall where `compareSeasonNames` puts them, reversed):

- one row per `(league, season, team)` from `scope = 'team'` rows;
- when a player has two or more teams in one league-season, a **Total** row
  under them from that season's `scope = 'season'` row;
- a **Career** row at the bottom.

A season appears in batting only with batting data (`plate_appearances > 0`),
in pitching only with `innings_pitched_outs > 0`. An empty table isn't shown.

Columns:

- Season, League, Team. Team links to that league's team page with `?season=`
  for an app team (**TeamStatPage**); historical teams unlinked. League links
  to that league's home and is shown only when the player has seasons in more
  than one league.
- Batting: G, PA, AB, R, H, 2B, 3B, HR, RBI, BB, SO, SB, AVG, OBP, SLG, OPS.
- Pitching: G, GS, W, L, SV, IP, H, R, ER, BB, SO, HR, ERA, WHIP.
- GS, W, L, SV and pitching HR are shown only when at least one shown row has
  the key; SB likewise. On rows without it: "—".
- Any missing count (old snapshot, not rebuilt) → "—".

Season and Total rows show the stored rates, so each matches its league's
pages. Career line:

- Counts are sums of the shown seasons (multi-team seasons counted once, from
  their Total row).
- AVG = H/AB, OBP = (H+BB+HBP)/(AB+BB+HBP+SF), SLG from total bases
  (H + 2B + 2×3B + 3×HR over AB), OPS = OBP+SLG, WHIP = (BB+H)/IP — reuse the
  formulas in `battingStatsFromCounts` / `pitchingStatsFromCounts`.
- Career ERA = ER × N / IP with N = **the page league's** StatInnings. When the
  shown leagues use different N, a footnote: "Career ERA is per N innings;
  season ERAs use each league's setting."
- A career cell whose inputs are missing on any counted row shows "—".

Formatting reuses `formatStat` (`.311`, `3.42`, IP `24.1`).

### 6. Header

Player name (`memberDisplayName` signed in, `publicDisplayName` public, as the
team page), from the page league's newest row; under it, the team of their
newest season in this league (linked). Breadcrumb back to the league home.

Metadata: title "‹public name› — ‹league name›" for everyone (metadata is
cached and shared); `robots: noindex` when the league is `signed_in` or minors.

### 7. Links into the page

Every player name on the public league site links to `playerHref`:
`LeaderBoard`, the league stats `PlayerStatsTable`, the team page tables
(`SortablePlayerTable`), and spotlights (player of the week). Not linked when
that row is opted out for this viewer, or for ids prefixed `PLACEHOLDER_PREFIX`.

### 8. Testing

- `combinePlayerStats`: new keys written, absent ones omitted; imported extra
  counts written only when every line has them.
- Batting reducer: stolen bases from `STOLEN_BASE` events; manual lines carry
  `sb`.
- Live builder: a player traded mid-season gets two team rows and one season
  row under the latest team; a released player keeps their season; past games
  stay with the team that played them.
- Minors: backfill by level; wizard pre-set from level; admin-only save;
  `canViewLeaguePlayerPages` for staff, org admin, team member of an active
  member team, an inactive member, an outsider, a platform admin.
- Pure page helpers (`lib/league-home/player-page.ts`): source per
  league-season, visibility/minors/opt-out filtering, public join drop,
  Total/Career rows without double counting, career formulas, ERA basis and
  footnote, optional columns, "—" for missing counts, oldest-first order.
- Loader with a mocked client: 404 for an id with no rows in this league;
  account-linked record pulled in from another league; a minors other league
  dropped for a non-member.
- Link components: names link, opted-out ones don't.
- pgTAP: the backfill and column default.

### 9. Docs

CLAUDE.md: new **LeaguePlayerPage** glossary entry (route, identity join,
minors rule); a **PlayersMayBeMinors** note on the league; update
**HistoricalImport**'s "player and career pages don't show them" (league
player pages now do; Pro career pages still don't); note the changed live
crediting under **PlayerTransfer**; under Database, the migration and the
one-time rebuild.

## Left to the builder

- Component split and styling within the existing `/l/[slug]` look.
- How snapshot reads for other leagues are batched.
- How the extra-counts map is threaded through the imported builder.
- How the live builder splits reducers by team (per-team event subsets or a
  per-game team key).
- Wording of the minors switch help text and the gated views.
