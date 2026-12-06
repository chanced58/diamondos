-- League snapshot rows: live (rebuilt from games) or import (rebuilt from a
-- league's imported history), so imported seasons show on the league home
-- through the same tables, and a live rebuild never deletes imported rows.
--
-- 1. `source` on all four snapshot tables, in every uniqueness rule.
-- 2. Player and team stat rows may belong to a historical (opponent) team, as
--    standings rows already may (20260604000001): nullable team_id plus
--    opponent_team_id, exactly one set, partial unique indexes in place of the
--    primary keys (Postgres won't drop NOT NULL from a primary key column).
-- 3. league_snapshot_seasons(league): each season with whether its live rows
--    show play and whether it has imported rows. Service role only.

-- 1) source ------------------------------------------------------------------
alter table public.league_standings_snapshot
  add column source text not null default 'live' check (source in ('live', 'import'));
alter table public.league_player_stat_snapshot
  add column source text not null default 'live' check (source in ('live', 'import'));
alter table public.league_team_stat_snapshot
  add column source text not null default 'live' check (source in ('live', 'import'));
alter table public.league_spotlight_snapshot
  add column source text not null default 'live' check (source in ('live', 'import'));

comment on column public.league_standings_snapshot.source is
  'live = rebuilt from games; import = rebuilt from imported history. A live rebuild replaces only live rows.';
comment on column public.league_player_stat_snapshot.source is
  'live = rebuilt from games; import = rebuilt from imported history. A live rebuild replaces only live rows.';
comment on column public.league_team_stat_snapshot.source is
  'live = rebuilt from games; import = rebuilt from imported history. A live rebuild replaces only live rows.';
comment on column public.league_spotlight_snapshot.source is
  'live = rebuilt from games; import = rebuilt from imported history. A live rebuild replaces only live rows.';

-- Standings: the per-subject indexes gain source.
drop index public.uq_lss_team;
drop index public.uq_lss_opponent;
create unique index uq_lss_team
  on public.league_standings_snapshot (league_id, season, source, team_id)
  where team_id is not null;
create unique index uq_lss_opponent
  on public.league_standings_snapshot (league_id, season, source, opponent_team_id)
  where opponent_team_id is not null;

-- Spotlights: the primary key gains source.
alter table public.league_spotlight_snapshot
  drop constraint league_spotlight_snapshot_pkey,
  add primary key (league_id, season, source, type);

-- 2) player stat rows for historical teams ----------------------------------
alter table public.league_player_stat_snapshot
  drop constraint league_player_stat_snapshot_pkey;
alter table public.league_player_stat_snapshot
  alter column team_id drop not null;
alter table public.league_player_stat_snapshot
  add column opponent_team_id uuid references public.opponent_teams(id) on delete cascade;
alter table public.league_player_stat_snapshot
  add constraint chk_lpss_one_team check (
    (team_id is not null and opponent_team_id is null)
    or (team_id is null and opponent_team_id is not null)
  );
create unique index uq_lpss_team
  on public.league_player_stat_snapshot (league_id, season, source, scope, player_id, team_id)
  where team_id is not null;
create unique index uq_lpss_opponent
  on public.league_player_stat_snapshot (league_id, season, source, scope, player_id, opponent_team_id)
  where opponent_team_id is not null;

-- 2) team stat rows for historical teams ------------------------------------
alter table public.league_team_stat_snapshot
  drop constraint league_team_stat_snapshot_pkey;
alter table public.league_team_stat_snapshot
  alter column team_id drop not null;
alter table public.league_team_stat_snapshot
  add column opponent_team_id uuid references public.opponent_teams(id) on delete cascade;
alter table public.league_team_stat_snapshot
  add constraint chk_ltss_one_team check (
    (team_id is not null and opponent_team_id is null)
    or (team_id is null and opponent_team_id is not null)
  );
create unique index uq_ltss_team
  on public.league_team_stat_snapshot (league_id, season, source, team_id)
  where team_id is not null;
create unique index uq_ltss_opponent
  on public.league_team_stat_snapshot (league_id, season, source, opponent_team_id)
  where opponent_team_id is not null;

-- 3) league_snapshot_seasons --------------------------------------------------
-- A season is played once its live rows show a game (a standings row with
-- W+L+T > 0) or a stat line (any live player row). Live rebuilds seed a 0-0
-- standings row for every member team, so "any live row" would not do.
create or replace function public.league_snapshot_seasons(p_league_id uuid)
returns table (season text, has_live_play boolean, has_import boolean)
language sql
stable
security definer
set search_path = public
as $$
  select r.season,
         bool_or(r.source = 'live' and r.played) as has_live_play,
         bool_or(r.source = 'import') as has_import
    from (
      select s.season, s.source, (s.wins + s.losses + s.ties) > 0 as played
        from public.league_standings_snapshot s
       where s.league_id = p_league_id
      union all
      select p.season, p.source, true
        from public.league_player_stat_snapshot p
       where p.league_id = p_league_id
      union all
      select t.season, t.source, false
        from public.league_team_stat_snapshot t
       where t.league_id = p_league_id
    ) r
   group by r.season;
$$;

comment on function public.league_snapshot_seasons(uuid) is
  'Each snapshot season of a league: has_live_play (a live game or stat line) and has_import (imported rows). Service role only; the public league pages read it with the service role.';

revoke execute on function public.league_snapshot_seasons(uuid) from public, anon, authenticated;
grant execute on function public.league_snapshot_seasons(uuid) to service_role;
