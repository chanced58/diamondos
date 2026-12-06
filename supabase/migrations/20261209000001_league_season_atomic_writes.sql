-- Two writes the league season work needs to make atomically.
--
-- 1. replace_league_import_snapshot: replace one league-season's imported
--    snapshot rows only if the league's completed imports are still the ones
--    the rebuild read. The completed batches are locked FOR SHARE, so an undo
--    or commit in progress either finishes first (and the check sees it) or
--    waits for this replacement (and its own rebuild runs after). Replacements
--    of one league-season are serialized by an advisory lock. A changed set
--    raises HINT import_batches_changed; the caller reads again and retries.
-- 2. switch_team_active_season: make a season a team's active one under a
--    lock on the team's seasons, which every switch takes (the team Seasons
--    page and Start new season), so a hold decision and the switch see the
--    same active season. With p_hold_for_league_id, a team whose active season
--    is another league's current season is left alone, and that league's name
--    is returned.

-- 1) replace_league_import_snapshot ------------------------------------------
create or replace function public.replace_league_import_snapshot(
  p_league_id uuid,
  p_season text,
  p_expected_batch_ids uuid[],
  p_players jsonb,
  p_standings jsonb,
  p_team_stats jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current uuid[];
  v_expected uuid[];
begin
  perform pg_advisory_xact_lock(hashtextextended('league_import_snapshot:' || p_league_id::text || ':' || p_season, 0));

  select coalesce(array_agg(b.id order by b.id), '{}')
    into v_current
    from (
      select id
        from public.import_batches
       where league_id = p_league_id
         and status = 'completed'
         for share
    ) b;
  select coalesce(array_agg(x order by x), '{}') into v_expected from unnest(p_expected_batch_ids) as x;
  if v_current is distinct from v_expected then
    raise exception 'The league''s imports changed during the rebuild.'
      using errcode = 'P0001', hint = 'import_batches_changed';
  end if;

  delete from public.league_player_stat_snapshot where league_id = p_league_id and season = p_season and source = 'import';
  delete from public.league_standings_snapshot where league_id = p_league_id and season = p_season and source = 'import';
  delete from public.league_team_stat_snapshot where league_id = p_league_id and season = p_season and source = 'import';
  delete from public.league_spotlight_snapshot where league_id = p_league_id and season = p_season and source = 'import';

  insert into public.league_player_stat_snapshot (
    league_id, season, source, scope, player_id, team_id, opponent_team_id, team_name,
    first_name, last_name, public_opt_out, stats, plate_appearances, innings_pitched_outs
  )
  select p_league_id, p_season, 'import', r.scope, r.player_id, r.team_id, r.opponent_team_id, r.team_name,
         r.first_name, r.last_name, coalesce(r.public_opt_out, false), coalesce(r.stats, '{}'::jsonb),
         coalesce(r.plate_appearances, 0), coalesce(r.innings_pitched_outs, 0)
    from jsonb_to_recordset(coalesce(p_players, '[]'::jsonb)) as r(
      scope text, player_id uuid, team_id uuid, opponent_team_id uuid, team_name text,
      first_name text, last_name text, public_opt_out boolean, stats jsonb,
      plate_appearances integer, innings_pitched_outs integer
    );

  insert into public.league_standings_snapshot (
    league_id, season, source, team_id, opponent_team_id, division_id, team_name,
    wins, losses, ties, runs_for, runs_against, win_pct, streak
  )
  select p_league_id, p_season, 'import', r.team_id, r.opponent_team_id, r.division_id, r.team_name,
         coalesce(r.wins, 0), coalesce(r.losses, 0), coalesce(r.ties, 0), coalesce(r.runs_for, 0),
         coalesce(r.runs_against, 0), coalesce(r.win_pct, 0), coalesce(r.streak, '')
    from jsonb_to_recordset(coalesce(p_standings, '[]'::jsonb)) as r(
      team_id uuid, opponent_team_id uuid, division_id uuid, team_name text,
      wins integer, losses integer, ties integer, runs_for integer, runs_against integer,
      win_pct numeric, streak text
    );

  insert into public.league_team_stat_snapshot (league_id, season, source, team_id, opponent_team_id, team_name, stats)
  select p_league_id, p_season, 'import', r.team_id, r.opponent_team_id, r.team_name, coalesce(r.stats, '{}'::jsonb)
    from jsonb_to_recordset(coalesce(p_team_stats, '[]'::jsonb)) as r(
      team_id uuid, opponent_team_id uuid, team_name text, stats jsonb
    );
end;
$$;

comment on function public.replace_league_import_snapshot(uuid, text, uuid[], jsonb, jsonb, jsonb) is
  'Replace a league-season''s imported snapshot rows, only if the league''s completed import batches are still p_expected_batch_ids (HINT import_batches_changed otherwise). Service role only.';

revoke execute on function public.replace_league_import_snapshot(uuid, text, uuid[], jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.replace_league_import_snapshot(uuid, text, uuid[], jsonb, jsonb, jsonb) to service_role;

-- 2) switch_team_active_season -------------------------------------------------
create or replace function public.switch_team_active_season(
  p_team_id uuid,
  p_season_id uuid,
  p_hold_for_league_id uuid default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target text;
  v_active text;
  v_holding text;
begin
  -- Every switch of this team's season takes this lock first.
  perform 1 from public.seasons where team_id = p_team_id for update;

  select name into v_target from public.seasons where id = p_season_id and team_id = p_team_id;
  if v_target is null then
    raise exception 'Season not found.' using errcode = 'P0002', hint = 'season_not_found';
  end if;

  select name into v_active from public.seasons where team_id = p_team_id and is_active limit 1;
  if v_active is not distinct from v_target then
    return null;
  end if;

  if p_hold_for_league_id is not null and v_active is not null then
    select l.name into v_holding
      from public.league_members m
      join public.leagues l on l.id = m.league_id
     where m.team_id = p_team_id
       and m.is_active
       and m.league_id <> p_hold_for_league_id
       and btrim(l.current_season) = v_active
     order by l.name
     limit 1;
    if v_holding is not null then
      return v_holding;
    end if;
  end if;

  update public.seasons set is_active = false where team_id = p_team_id and is_active and id <> p_season_id;
  update public.seasons set is_active = true where id = p_season_id;
  return null;
end;
$$;

comment on function public.switch_team_active_season(uuid, uuid, uuid) is
  'Make a season the team''s active one under a lock on its seasons. With p_hold_for_league_id, leaves a team on another league''s current season and returns that league''s name. Service role only.';

revoke execute on function public.switch_team_active_season(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.switch_team_active_season(uuid, uuid, uuid) to service_role;
