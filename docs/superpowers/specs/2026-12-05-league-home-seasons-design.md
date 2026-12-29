# League home: public link, one season list, Start new season

Date: 2026-12-05

## Intent

A league's home page (`/l/<slug>`) is the league's public face: anyone with the
link should see standings and leaders without signing in. Visitors should also
be able to find every past season, both the seasons played in InningLink and the
seasons a league admin imported from Home Team Online, in one list. The page
shows the league's current season by default and moves on only when a league
admin starts the next season.

## What exists today (findings)

- **Public link.** The middleware lets `/l/*` through without auth
  (`apps/web/src/middleware.ts`), and the home, team and stats loaders read
  with the service role. A league with `visibility = 'public'` (the default) is
  open to anyone with the link and also listed at `/leagues`. A league admin
  can set "Signed In Users Only", which shows signed-out visitors a sign-in
  wall. **No change needed.**
- **Seasons shown.** `resolveSeason` (`lib/league-home/league-context.ts`)
  picks `?season=`, else `leagues.current_season`, else the newest snapshot
  season. The list is the distinct `league_standings_snapshot.season` values,
  sorted **alphabetically** (so "Summer 2025" sorts above "Spring 2026"). The
  hero shows the list as pills only when there are two or more seasons.
- **Current season.** `leagues.current_season` is written only by the setup
  wizard (`"<Term> <Year>"`). Nothing lets an admin change it later. Schedule
  publishing deliberately leaves it alone.
- **Imported history.** `historical_player_game_stats` /
  `historical_team_game_stats` (season named by the required
  `season_label`, e.g. "Summer 2009", plus `season_year`) are read by nothing
  outside the import service.
- **Around the League** for a league whose teams create their own games reads
  the latest completed and scheduled games **without a season filter**, so a
  past season shows this season's games.

## Goals

1. One season picker on the league home (and the league stats page, which
   shares `resolveSeason`) listing every InningLink season and every imported
   season, newest first by date.
2. Imported seasons show standings (when the import had team records), team
   stats and player leaderboards, through the same pages as played seasons:
   web home, web stats page, mobile league home.
3. League admins get **Start new season**: it sets the league's current season
   and creates or activates that season on every member team.
4. The home page defaults to the current season.

## Non-goals

- No change to visibility rules or the `/leagues` directory.
- No team stat page for historical (imported-only) teams; their names render
  without a link, as opponent rows do today.
- No mobile UI for Start new season (web league admin only). Mobile picks up
  the new season list for free through `loadLeagueHome`.
- Imported history on player profile or career pages stays out of scope.

## Anti-goals

- A live snapshot rebuild must never delete imported rows, and an import must
  never overwrite played-season rows.
- Starting a season must never move or delete existing games or stats.
- Light theme pixels unchanged except the new picker (public pages are always
  Light).

## Approaches considered

1. **Write imported seasons into the existing snapshot tables (chosen).**
   Import commit and undo rebuild the imported part of the snapshot for that
   league-season. Every reader already reads the snapshots, so the home page,
   stats page, team pages and mobile get imported seasons with little reader
   work. Cost: a migration to mark row source and let historical (opponent)
   teams sit in the player and team stat snapshots.
2. **Read the historical tables directly when an imported season is picked.**
   No migration, but a second standings/leaders path in each reader, roughly
   four times the reader code, with drift risk. Rejected.
3. **A separate "League history" page.** Rejected by the user: one list.

## Design

### 1. Snapshot source marker (migration)

- Add `source text not null default 'live' check (source in ('live','import'))`
  to all four snapshot tables.
- `league_player_stat_snapshot` and `league_team_stat_snapshot` gain
  `opponent_team_id uuid references opponent_teams(id) on delete cascade`,
  with `team_id` made nullable and exactly one of the two set, the same way
  `20260604000001` did for standings. Their primary keys include `team_id`,
  so replace them with partial unique indexes (one per team kind), as that
  migration did.
- Include `source` in the uniqueness, so a live row and an imported row for
  the same league, season and team can coexist.
- `clearLeagueSeasonSnapshots` / `replaceLeagueSeasonSnapshot` (and the
  scheduled-league writer) delete only `source = 'live'` rows.
- Regenerate `packages/database/src/types/supabase.ts`.

### 2. Building an imported season's snapshot

New module `apps/web/src/lib/league-snapshot/imported/` with
`rebuildImportedSeasonSnapshot(db, leagueId, season)`:

- **Imported season name** (my call): the trimmed `season_label` when it
  contains a four-digit year, else `"<season_label> <season_year>"`. Two
  years both labelled "Summer" stay apart, and every imported name has a year
  to sort by. Matching against live names is exact after trimming (live names
  come from `seasonFor`, so they're already canonical).
- Reads the league's **completed** import batches whose name (above) is the
  season. One season can come from several batches, so it is always rebuilt
  from all of them, never per batch.
- **Overlapping batches** (my call, revised after review): the wizard lets an
  admin import the same season twice with only a warning, so summing every
  batch could publish doubled stats, while a season can also be imported in
  parts. Per player, team and stat kind (batting, pitching and fielding are
  separate kinds), and per team for team records:
  - a season line beats game rows, whatever order they were imported in:
    the newest batch's season lines count and every game row is left out
    (a season of 10 hits stays at 10 when a later batch adds a 2-hit game);
  - with no season line, game rows from separate batches add up, one copy
    per game: a game is its source game id, else its date and opponent, and
    the newest batch that has a game counts with every row it has for it, so
    two games on one date in one batch both count and a re-imported game
    counts once (two games of 1 and 2 hits from two batches total 3);
  - game rows with neither id nor date count only from the newest batch.
- **Which batches** (revised after review): each completed batch's season is
  the one its commit saved (`import_batches.mapping.season`), else read off
  one of its rows; history is read only for the season's own batches (paged),
  and the season list comes from the batches, not a scan of every history
  row. The rebuild writes through `replace_league_import_snapshot`
  (`20261209000001`): one transaction that locks the league's completed
  batches and refuses when they aren't the ones the rebuild read (an import
  committed or undone meanwhile), so the rebuild reads again and retries, up
  to five passes, then throws. Game rows with no game id that an earlier
  import has on the same date and opponent are counted in the import preview,
  which warns: they replace that import's lines for those games.
- Players: sums per-game and season-summary rows per player per team. It
  derives rate stats with the shared reducers (`pitchingStatsFromCounts`,
  the batting equivalents) at the league's `statInnings`. It writes
  `scope = 'season'` (combined across teams, under the latest team) and
  `scope = 'team'` rows, as the live writers do. Rows with no `player_id`
  (older "history only" rows) are skipped. `public_opt_out` comes from the
  player row; names from the player row, else the imported name.
- Standings: from `historical_team_game_stats` W/L/T and runs. A season with
  no team records gets no standings rows (leaders and team stats only).
- Team stats: summed from the players' lines per team.
- No spotlights (no game dates to window on).
- Replaces only `source = 'import'` rows for that league-season.
- Called at the end of `commitHistoricalImport` and `rollbackHistoricalImport`.
  Its failure is reported (`reportError('league.snapshot', …)`) and never fails
  the commit, since the cron heals it.
- The cron route also rebuilds every imported season of every league (the
  distinct `season_label` of completed batches). That self-heals and backfills
  imports committed before this change.

### 3. Which rows a season shows

- **What "played" means** (my call): both live writers seed a 0-0 standings
  row for every member team on every rebuild, and the cron rebuilds every
  season name any member team has, even one with no games. So a season counts
  as played only when its live rows show play: a live standings row with
  W+L+T > 0, or any live player stat row. The writers keep seeding 0-0 rows,
  since an early-season 0-0 table is intended.
- **Played wins.** When a league-season is played (above), readers use only
  live rows for it. Imported rows for that season stay stored but hidden.
  Otherwise, when it has `import` rows, readers use those; else the live
  (empty) rows. (Builder's call where to centralize this: one helper that
  returns the season's source, used by the home, stats and team loaders.)
- Imported seasons show no "Around the League" section and no spotlights. The
  hero counters use the standings (games = sum of W+L+T over teams / 2) or
  show "—" when there are none.

### 4. One season list, sorted by date

- A shared `listLeagueSeasons`-style reader returns the distinct seasons across
  `league_standings_snapshot` and `league_player_stat_snapshot` (both
  sources), plus `leagues.current_season` even when it has no rows yet.
- New pure `compareSeasonNames` in `@baseball/shared`: it parses a four-digit
  year and a term (Spring < Summer < Fall < Winter, since Winter Y runs
  December Y into February Y+1; no term sorts after Winter in that year) and
  sorts newest first. Names with no year sort last, alphabetically.
  `resolveSeason` uses it.
- Default season: `?season=` when the league has that season (an unknown one
  falls back, so the picker shows the season the page shows), else
  `current_season`, else the newest.
- **Picker.** The hero's pills become a "Season" select (a native `<select>`
  inside a GET form, so no client JS) once there are two or more seasons, with
  imported seasons marked "(imported)". It also renders in the Standings
  heading fallback when the hero is disabled, and on the stats page in place
  of today's switcher. Text sketch:

  ```
  ┌ Hero ───────────────────────────────────────────┐
  │ [logo] Metro Adult League                       │
  │ 8 teams · 42 games · Fall 2026 season           │
  │ Season: [ Fall 2026            ▾ ]              │
  │          Fall 2026 (current)                    │
  │          Spring 2026                            │
  │          Summer 2009 (imported)                 │
  └─────────────────────────────────────────────────┘
  ```

- **Empty current season.** When the selected season is the current season and
  is not played yet (section 3: no game or stat line, only seeded 0-0 rows or
  none), the page shows the standings and leaders sections' empty
  states with one note: "Fall 2026 hasn't started yet — see Spring 2026", which
  links to the newest played season.

### 5. Around the League follows the season

For leagues whose teams create their own games, the recent and upcoming
queries are limited to games whose `season_id` is one of the member teams'
seasons with the selected name (`resolveLeagueSeasonGameIds` logic). Imported
seasons have none. Scheduled leagues already filter by `league_games.season`.

### 6. Start new season

- Service `startLeagueSeason(db, actorUserId, input)` in
  `apps/web/src/lib/services/league-admin/league-seasons.ts`. It follows the
  MobileApiLayer service shape, so a mobile route can wrap it later.
- Input: `{ leagueId, term, year }` with `term` one of `SEASON_TERMS`,
  validated by a new `startLeagueSeasonInputSchema` in `@baseball/shared`. The
  name comes from `seasonFor(term, year)`, so league and team names always
  match.
- **Winter everywhere** (user's decision): add `'Winter'` to `SEASON_TERMS`,
  with dates in `TERM_DATES` running December 1 of the year through the last
  day of February of the next year (`seasonFor` handles the year rollover and
  leap years). This makes Winter available on the team Seasons pages too, web
  and mobile, which read `SEASON_TERMS`. It's a request input that gains a
  value, so older app builds keep working; they just don't offer Winter.
- Authorized with `authorizeLeagueStaff` as league admin, with
  `allowPlatformAdmin`. Managers are refused.
- Steps:
  1. For each active member **platform team** (`league_members.team_id`,
     `is_active`): if the team has a season with that name, activate it; else
     create it with `seasonFor` dates and activate it. Reuse the write logic
     behind `createTeamSeason` / `setActiveTeamSeason` (extract an
     authorization-free core; the league admin isn't a coach on these teams).
     That includes taking in the team's dateless-season games and keeping one
     active season. Opponent-team members have no seasons and are skipped.
     **Teams in another league** (user's decision): when a team is also an
     active member of another league whose `current_season` is the team's
     current active season's name, the new season is created on the team but
     the team's active season is left alone. The result names these teams
     (`notSwitched`, with team and other league names), so the admin can sort
     it out with the coach.
  2. Set `leagues.current_season` to the name.
  3. Rebuild the league snapshot for the new season (it clears to empty
     cleanly).
- Idempotent: running it again for the same season re-activates and creates
  only what's missing. Partial failure: the teams that failed are named in the
  result (`failed`, with team names), `current_season` is still set, and the
  admin can press it again to retry.
- Choosing an **earlier** season than the current one is allowed but asks
  first ("Fall 2026 is earlier than the current season Spring 2027. Make it
  current?").
- UI: a "Season" card on the league admin page (`(app)/league/admin`), shown
  to league admins. It shows the current season and a term + year picker
  (default: the term after the current one), and a confirm dialog listing what
  happens: "Teams in this league will switch to Fall 2026. The league home
  will show Fall 2026; past seasons stay in the season list." Managers see the
  current season read-only. The same card also goes on the platform admin
  league page (`/admin/organizations/[organizationId]/leagues/[leagueId]`),
  as scoring settings and league staff are, since platform admins hold no
  league seat (my call).
- For scheduled leagues the same action applies. `current_season` is already
  the default season for new league games and the League Games page, so they
  follow.

## Constraints

- Migrations go to prod before merge (merge auto-deploys to Render), and the
  web code that reads `source` must not deploy first.
- After deploy, run the cron rebuild once so imported seasons already
  committed get their snapshot rows (CLAUDE.md note, like earlier rebuilds).
- `/api/m/v1` responses only gain optional fields. `loadLeagueHome`'s
  `seasons` stays `string[]`; an optional `importedSeasons: string[]` may be
  added for the "(imported)" mark.

## Left to the builder

- Where the played-wins helper lives, and the exact SQL for the partial unique
  indexes.
- Exact copy of the empty-season note and the confirm dialog, within the
  meaning above.
- Whether the select auto-submits (a tiny client component) or uses a "Go"
  button. Either is fine if it works without JS.
- Test coverage per CLAUDE.md: pure helpers (season sort, imported
  aggregation, played-wins choice), the service (auth, idempotency, partial
  failure), the writers' source filter, and pgTAP for the migration's
  constraints.
