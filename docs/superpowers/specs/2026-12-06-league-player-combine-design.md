# Combine league players — design

Date: 2026-12-06
Status: draft, awaiting approval

Calls made by the designer (check these): "all seasons" includes later seasons;
league admins and platform admins only (managers refused); a failed rebuild
after save still counts as saved, with the scheduled rebuild finishing it; a
fully combined duplicate's page redirects to the kept player; only lines from
the season's shown source are offered; undo rebuilds from the kept player's
seasons.

## Intent

A league's player pages (`/l/[slug]/player/[playerId]`, see
`2026-12-06-league-player-page-design.md`) show one record's seasons. The same
person often ends up as two records:

- the historical import's player matching missed them (a new player was made
  instead of matching the existing one);
- the player's name changed between seasons ("Bob Smith" → "Robert Smith");
- a coach entered only a first name ("Bob"), so one record may hold seasons of
  different people.

A league admin needs a small cleanup tool on the player page: combine another
record (the **duplicate**) into the page's player (the **kept player**), for
all of the duplicate's seasons or only the seasons the admin picks. Picking
seasons matters because "Bob" in 2024 may not be "Bob" in 2025.

## Goals

- On a league player page, league admins (and platform admins) can combine a
  duplicate into the page's player, choosing **all seasons** or **selected
  seasons** of the duplicate.
- After a combine, the chosen seasons count for the kept player everywhere the
  league's stats show: the player page, League Leaders, League Stats, team
  pages and spotlights. Two records in the same season and team add up into
  one line with rates recalculated.
- Live seasons (scored games, league games, hand-entered lines) and imported
  seasons alike.
- A combine can be undone; undo puts the stats back exactly as before.

## Non-goals

- Changing player records: rosters, team memberships, `players` rows, account
  links (`players.user_id`), invitations, guest identities and `league_players`
  rows are untouched. The duplicate record keeps existing.
- Changing the import's saved player matches (`player_external_ids`): a later
  import still suggests the duplicate for that source player. (With "all
  seasons", those later lines are combined anyway — see Seasons.)
- Box scores, roster pages, team Stats pages, Pro career pages, and the mobile
  League Stats and Team Comparison screens: they read games and roster records
  (`lib/stats/league-stats`), not the league snapshot, and stay as they are.
  (The mobile league home and mobile league team page *do* read the snapshot,
  through `getLeagueHomeData` / `getTeamStatPageData`, so combines show there
  with no mobile change.)
- Combining across leagues: a combine belongs to one league and moves only
  that league's lines. The duplicate's lines in other leagues stay with it.
- Splitting one season of a record between two people (a "Bob" season that
  was really two Bobs). The unit is a whole season of the duplicate.

## Anti-goals

- Never rewrite `game_events` or any recorded stat row. A combine is a saved
  instruction the snapshot rebuild applies; undoing it deletes nothing.
- Never publish an opted-out player's name or numbers because of a combine.
- Never make a stat show twice (in both records) or vanish (in neither).

## Approaches

1. **Saved combine applied by every snapshot rebuild (chosen).** A table of
   combines; the three snapshot builders (team-created games, league-scheduled
   games, imports) treat the duplicate's id as the kept player's id for the
   combined seasons before lines are added up. Covers live and imported
   seasons, fixes leaderboards as well as the player page, undoable. Costs a
   small step in each builder that every future builder change must keep.
2. **Rewrite the imported rows** (`historical_player_game_stats.player_id`).
   Imported seasons only — live plays are immutable — and hard to undo.
3. **Join on the player page only**, like the existing account join. Cheapest,
   but the duplicate stays a separate row on leaderboards and League Stats,
   and same-season duplicates never combine.

The admin chose 1, and chose "stats only" over also retiring the duplicate
record (rosters/accounts) or re-pointing the import's saved match.

## Data model

Migration `supabase/migrations/2026121400000x_league_player_merges.sql`:

```sql
create table public.league_player_merges (
  id               uuid primary key default gen_random_uuid(),
  league_id        uuid not null references public.leagues(id) on delete cascade,
  source_player_id uuid not null references public.players(id) on delete cascade, -- the duplicate
  target_player_id uuid not null references public.players(id) on delete cascade, -- the kept player
  seasons          text[],          -- null = all seasons, now and later; else snapshot season names
  created_by       uuid not null references auth.users(id),
  created_at       timestamptz not null default now(),
  undone_at        timestamptz,
  undone_by        uuid references auth.users(id),
  check (source_player_id <> target_player_id),
  check (seasons is null or cardinality(seasons) > 0)
);
create index on public.league_player_merges (league_id) where undone_at is null;
alter table public.league_player_merges enable row level security; -- no policies: service role only
```

Season names are the snapshot's `season` values exactly as the league pages
show them (`league_player_stat_snapshot.season`: team season names for live
play, `importedSeasonName` for imports), so one name covers both sources of a
season.

Writes go through two `security definer` functions, granted to the service role
only, each taking a per-league advisory lock so concurrent combines check
against each other:

- `create_league_player_merge(p_league_id, p_source, p_target, p_seasons, p_actor) returns uuid`
  refuses (P0001, HINTs):
  - `merge_same_player` — source = target;
  - `merge_guest_player` — either record is guest-only (`players.is_guest_only`);
  - `merge_different_accounts` — both records have a non-null `user_id` and
    they differ (two people's accounts);
  - `merge_source_has_account` — the duplicate has a `user_id` and the kept
    player has none. The kept player must be the record with the account, so
    the player page's account join (`accountPlayerIds`, every league) keeps the
    whole career. The panel says "Bob has an app account. Open Bob's page and
    combine Robert Smith into Bob instead." (Admin's decision.)
  - `merge_seasons_overlap` — the duplicate already has an active combine
    covering any of these seasons (a null `seasons` overlaps everything);
  - `merge_cycle` — following active combines from the kept player, for any
    of these seasons, leads back to the duplicate.
- `undo_league_player_merge(p_merge_id, p_actor)` sets `undone_at` /
  `undone_by`; HINT `merge_not_found` when the row is missing, already undone
  or not in the given league.

Chains are allowed: A → B for 2024, then B → C for all seasons, means A's 2024
lines count for C. The builders resolve chains (below).

## How the rebuilds apply a combine

A pure helper (`apps/web/src/lib/league-snapshot/player-merges.ts`):

- `mergeMapForSeason(merges, season): Map<sourceId, targetId>` — the active
  combines whose `seasons` is null or includes `season`, with chains resolved
  to the final kept player (cycles can't exist; if one is ever found, the
  helper drops the chain and the rebuild logs it rather than looping).
- `remapLines(lines, map, merge)` — re-keys a per-player stat map, merging an
  entry into the kept player's with the existing `mergeBattingStats` /
  `mergePitchingStats` (rates recalculated, ERA per the league's
  `statInnings`).
- `loadActiveMerges(db, leagueId)` — one read of the league's active rows.

Each builder applies the map at the point where it has per-player lines for one
game (or one import row), before lines are summed per team and per season:

The loaders read the combines and pass the season's map to the pure builders
as a new input; the builders apply it.

- **Team-created games** (loader `recompute.ts`, builder `team-games.ts`
  `buildTeamGameSnapshot`): the per-game `batting` / `pitching` maps after
  `onlyReal(...)` are remapped before `mergeInto(...)` and `latestTeam`. The
  loader reads names for the kept players too (they may have no game of their
  own that season).
- **League-scheduled games** (loader `scheduled/load-inputs.ts`, builder
  `scheduled/recompute-scheduled.ts` `buildScheduledSnapshot`): each game's
  `contribution.playerLines[side]` is remapped before `addLines` and
  `latestTeamOf`; team totals (`teamLines`) are untouched, since a combine
  never changes a team's totals. `resolveGameContribution` can return the same
  object as both `teamLines` and `playerLines`, so `remapLines` always returns
  a new map and never changes its input. Hand-entered lines arrive through the
  same `playerLines`. The loader adds the kept players to its named-player
  read.
- **Imports** (loader `imported/rebuild-imported.ts`, builder
  `imported/build-imported.ts` `buildImportedSeasonSnapshot`): the rows that
  count are chosen per **original** record (`rowsThatCount` keyed by the row's
  own player id, as today), then grouped under the mapped id. So each record's
  season line still beats its own game rows, and two records' lines both count
  and add up. The loader reads names for the kept players.

Name and opt-out on a combined line come from the kept player's `players` row
and `league_players.public_opt_out` — except that a line is opted out when the
kept player **or any record combined into it that season** opted out in the
league. The team on a `scope = 'season'` line stays "the team of the latest
game", now across both records.

A combine changes nothing in standings or team stats.

## Saving and undoing

Service `apps/web/src/lib/services/league-admin/player-merges.ts`, in the
`(db, actorUserId, input) → ServiceResult` shape, inputs validated by zod
schemas in `@baseball/shared` (`validation/league-player-merge.ts`):

- `listMergeCandidates({ leagueId, targetPlayerId, query })` — players with a
  `scope = 'season'` snapshot line in this league whose name matches the
  query (case-insensitive, first or last name, at least 2 characters, at most
  20 results), other than the kept player; for each, their seasons in this
  league: season name, team name(s), source (live / imported), PA and IP, and
  whether the kept player also has a line that season. Only lines of the
  source each season is shown from count (`chooseSeasonView` / `seasonSource`:
  live once the season has live play, else import), so the list and the
  "they'll be added together" hint match what the pages show; a duplicate's
  imported line in a season shown live is not offered (it is invisible
  either way, and an "all seasons" combine still covers it). Opted-out
  players are listed (admins see everything already).
- `listPlayerMerges({ leagueId, targetPlayerId })` — active combines whose
  chain ends at the page's player (direct ones and, e.g., A → B when B → page
  player covers that season), each with the duplicate's name, seasons or "All
  seasons", who and when, so every combine feeding the page can be undone
  from it.
- `createPlayerMerge({ leagueId, sourcePlayerId, targetPlayerId, seasons: 'all' | string[] })`
  — calls `create_league_player_merge`, maps its HINTs to `conflict` with a
  plain message, then rebuilds the affected seasons.
- `undoPlayerMerge({ leagueId, mergeId })` — calls `undo_league_player_merge`,
  then rebuilds the same seasons.

All four authorize with `authorizeLeagueStaff(db, actor, leagueId, { allowPlatformAdmin: true, … })`
and require the league admin role (managers are refused, as for other league
data cleanup). A selected season must be one the duplicate has a line in, in
this league (else `invalid`).

**Rebuild after save or undo:** on save, the affected seasons are the selected
seasons, or for "all" every season the duplicate has a snapshot line in this
league (read before the rebuild). On undo the duplicate's lines are no longer
under its own id, so the affected seasons are the undone row's selected
seasons, or for "all" every season the chain's final kept player has a
snapshot line in this league (the combined lines sit there).
For each, read `league_snapshot_seasons` and run `recomputeLeagueSnapshot` when
the season has live play and `rebuildImportedSeasonSnapshot` when it has an
import. The combine row is saved first. If a rebuild fails, the result is
still ok but carries a note — "Combined. The stats will finish updating
within six hours." — and the failure goes to `reportError` (area
`league.player-merge`); the scheduled rebuild (every six hours, live and
imported seasons) applies the combine anyway.

Server actions beside the page call these services; web only, no
`/api/m/v1` route.

## Seasons: "all" vs selected

- **All seasons** stores `seasons = null`: every season of the duplicate in this
  league, **including seasons added later** (a later import or game credited to
  the duplicate counts for the kept player too). Use it when the two records
  are the same person.
- **Selected seasons** stores the chosen season names; later seasons of the
  duplicate stay its own. Use it for "Bob" records where only some seasons are
  the kept player.

The form says this in one line under each choice.

## The page

Only league admins and platform admins of the page's league see any of this;
the page stays the same for everyone else. `getPlayerPageData` gains a
`canCombine` flag (from the viewer's seat) and, when true, the active combines
into this player.

Below the header card, for admins:

```
┌───────────────────────────────────────────────────────────────┐
│ Combined records                          [Combine a duplicate]│
│  Bob (Tigers 2024)          2024 Spring          Undo           │
│  R. Smith (imported)        All seasons          Undo           │
└───────────────────────────────────────────────────────────────┘
```

**Combine a duplicate** opens an inline panel:

```
Combine into Robert Smith
Find the duplicate:  [ bob            ]
  ○ Bob — Tigers · 2024 Spring, 2025 Spring
  ○ Bobby Smith — Hawks · 2023 (imported)

Which of Bob's seasons are Robert Smith?
  ◉ All seasons — Bob and Robert Smith are the same person,
    including any later seasons
  ○ Only these seasons
      ☑ 2024 Spring · Tigers · 58 PA
      ☐ 2025 Spring · Tigers · 41 PA   (Robert Smith also has a line this season — they'll be added together)

[Combine]  [Cancel]
```

After a combine the page reloads with the new lines. Refusals show the
service's message in the panel. **Undo** asks "Put Bob's 2024 Spring back on
Bob's own record?" before undoing.

If a duplicate's every line in this league was combined away, its page has no
line here and would 404; instead, when the page player has no line in this
league and an active combine names it as the duplicate, the page redirects to
the kept player's page (for "all seasons", or when every one of its seasons is
combined into one kept player; otherwise 404 as today).

## Tests

- Pure helper: season filter, null = all, chain resolution, merge of two lines
  with rates recalculated.
- Each builder: two records in one season and team add into one line under the
  kept player with the kept player's name; a non-combined season is unchanged;
  opt-out of either record hides the line; team totals and standings unchanged;
  import season-summary beats game rows per original record.
- Service: admin-only (manager refused, platform admin allowed), HINT → message
  mapping, season validation, affected-season rebuilds (live only, import only,
  both), rebuild failure → ok with note and `reportError`.
- pgTAP: service-role-only grants, each refusal HINT, chain allowed, cycle
  refused, undo twice refused.
- Page: admin sees the panel; others don't; redirect of a fully combined
  duplicate.
- Undo of an "all seasons" combine and of a middle chain link rebuilds the
  right seasons; `remapLines` leaves its input map unchanged.

## Documentation

CLAUDE.md: a **LeaguePlayerCombine** glossary entry, `league.player-merge` in
the ErrorLog areas, and a Database note that the migration must be applied
before deploying the web code.

## Left to the builder

- Exact component split and styling (match the league admin pages' controls;
  the page is a Light public route).
- How candidate search reads the snapshot (paged reads past the row cap, as the
  page loader does).
- Migration timestamp.
