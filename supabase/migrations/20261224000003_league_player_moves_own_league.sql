-- A league admin moves only players who play in their own league.
--
-- Since rec-league registration (20261224000002) a record can be registered in
-- several leagues of one organization: a returning player accepted into 12U
-- keeps his 10U league_players row. fn_transfer_player and fn_release_player
-- checked only that the player is registered in p_league_id, so the old
-- league's admin could release or trade him off his new league's team.
--
-- Both now refuse a player whose current team (players.team_id) is not an
-- active member of p_league_id: P0001 'PLAYS_IN_OTHER_LEAGUE', HINT
-- player_plays_in_other_league. A free agent (no team) is unaffected, so
-- assigning one still works. Everything else, signatures and grants included,
-- is as in 20260523000001 and 20261021045944.
--
-- Apply before deploying the web code that maps PLAYS_IN_OTHER_LEAGUE.

create or replace function public.fn_transfer_player(
  p_league_id            uuid,
  p_player_id            uuid,
  p_to_team_id           uuid,
  p_effective_at         timestamptz,
  p_reason               text,
  p_season_id            uuid,
  p_accept_jersey_clear  boolean,
  p_actor                uuid
) returns public.player_transfers
language plpgsql security definer
set search_path = public
as $$
declare
  v_from_team_id   uuid;
  v_jersey         smallint;
  v_last_season    uuid;
  v_in_progress    uuid;
  v_collision      record;
  v_transfer_type  public.transfer_type;
  v_new_jersey     smallint;
  v_when           timestamptz := coalesce(p_effective_at, now());
  v_row            public.player_transfers;
begin
  if public.get_league_role(p_league_id, p_actor) is distinct from 'league_admin' then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if p_to_team_id is null then
    raise exception 'TO_TEAM_REQUIRED' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.league_players
    where league_id = p_league_id and player_id = p_player_id
  ) then
    raise exception 'NOT_IN_LEAGUE' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.league_members
    where league_id = p_league_id and team_id = p_to_team_id and is_active = true
  ) then
    raise exception 'TEAM_NOT_IN_LEAGUE' using errcode = 'P0002';
  end if;

  -- Lock the player row; capture current team / jersey from the denorm.
  select team_id, jersey_number
    into v_from_team_id, v_jersey
    from public.players
    where id = p_player_id
    for update;

  -- A player on a team must be on one of this league's teams.
  if v_from_team_id is not null and not exists (
    select 1 from public.league_members
    where league_id = p_league_id and team_id = v_from_team_id and is_active = true
  ) then
    raise exception 'PLAYS_IN_OTHER_LEAGUE'
      using errcode = 'P0001', hint = 'player_plays_in_other_league';
  end if;

  -- In-progress game guard
  select gl.game_id
    into v_in_progress
    from public.game_lineups gl
    join public.games g on g.id = gl.game_id
    where gl.player_id = p_player_id
      and g.status = 'in_progress'
    limit 1;

  if v_in_progress is not null then
    raise exception 'IN_PROGRESS_GAME:%', v_in_progress using errcode = 'P0001';
  end if;

  -- Jersey collision check against the destination team's active memberships
  -- (the partial unique index ptm_team_jersey_active_idx enforces this).
  v_new_jersey := v_jersey;
  if v_jersey is not null then
    select p.id, p.first_name, p.last_name
      into v_collision
      from public.player_team_memberships ptm
      join public.players p on p.id = ptm.player_id
      where ptm.team_id = p_to_team_id
        and ptm.is_active = true
        and ptm.jersey_number = v_jersey
        and ptm.player_id <> p_player_id
      limit 1;

    if found then
      if not p_accept_jersey_clear then
        raise exception 'JERSEY_CONFLICT:% %', v_collision.first_name, v_collision.last_name
          using errcode = 'P0001';
      else
        v_new_jersey := null;
      end if;
    end if;
  end if;

  -- Decide transfer_type. We only look at prior league-scoped rows so a
  -- coach-driven row (NULL league_id) doesn't fool the season comparison.
  select season_id
    into v_last_season
    from public.player_transfers
    where player_id = p_player_id
      and league_id = p_league_id
    order by transferred_at desc
    limit 1;

  if v_from_team_id is null then
    v_transfer_type := 'initial_assignment';
  elsif (v_last_season is null and p_season_id is null) or v_last_season = p_season_id then
    v_transfer_type := 'trade';
  else
    v_transfer_type := 'reassignment';
  end if;

  -- Deactivate old active membership (if any).
  if v_from_team_id is not null then
    update public.player_team_memberships
      set is_active = false,
          left_at = v_when,
          transfer_reason = coalesce(p_reason, v_transfer_type::text)
      where player_id = p_player_id
        and team_id = v_from_team_id
        and is_active = true;
  end if;

  -- Create new active membership.
  insert into public.player_team_memberships
    (player_id, team_id, jersey_number, is_active, joined_at)
  values
    (p_player_id, p_to_team_id, v_new_jersey, true, v_when);

  -- Update denormalized columns on players.
  update public.players
    set team_id = p_to_team_id,
        jersey_number = v_new_jersey
    where id = p_player_id;

  -- Append audit row.
  insert into public.player_transfers (
    player_id, from_team_id, to_team_id, transferred_at,
    reason, initiated_by, league_id, season_id, transfer_type
  ) values (
    p_player_id, v_from_team_id, p_to_team_id, v_when,
    p_reason, p_actor, p_league_id, p_season_id, v_transfer_type
  )
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.fn_release_player(
  p_league_id    uuid,
  p_player_id    uuid,
  p_effective_at timestamptz,
  p_reason       text,
  p_actor        uuid
) returns public.player_transfers
language plpgsql security definer
set search_path = public
as $$
declare
  v_from_team_id uuid;
  v_in_progress  uuid;
  v_when         timestamptz := coalesce(p_effective_at, now());
  v_row          public.player_transfers;
begin
  if public.get_league_role(p_league_id, p_actor) is distinct from 'league_admin' then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.league_players
    where league_id = p_league_id and player_id = p_player_id
  ) then
    raise exception 'NOT_IN_LEAGUE' using errcode = 'P0002';
  end if;

  select team_id into v_from_team_id
    from public.players where id = p_player_id for update;

  if v_from_team_id is null then
    raise exception 'NOT_ON_TEAM' using errcode = 'P0001';
  end if;

  -- Only a player on one of this league's teams is released by its admin.
  if not exists (
    select 1 from public.league_members
    where league_id = p_league_id and team_id = v_from_team_id and is_active = true
  ) then
    raise exception 'PLAYS_IN_OTHER_LEAGUE'
      using errcode = 'P0001', hint = 'player_plays_in_other_league';
  end if;

  select gl.game_id into v_in_progress
    from public.game_lineups gl
    join public.games g on g.id = gl.game_id
    where gl.player_id = p_player_id and g.status = 'in_progress'
    limit 1;
  if v_in_progress is not null then
    raise exception 'IN_PROGRESS_GAME:%', v_in_progress using errcode = 'P0001';
  end if;

  update public.player_team_memberships
    set is_active = false,
        left_at = v_when,
        transfer_reason = coalesce(p_reason, 'release')
    where player_id = p_player_id
      and is_active = true;

  update public.players
    set team_id = null
    where id = p_player_id;

  insert into public.player_transfers (
    player_id, from_team_id, to_team_id, transferred_at,
    reason, initiated_by, league_id, transfer_type
  ) values (
    p_player_id, v_from_team_id, null, v_when,
    p_reason, p_actor, p_league_id, 'release'
  ) returning * into v_row;

  return v_row;
end;
$$;

comment on function public.fn_transfer_player(uuid, uuid, uuid, timestamptz, text, uuid, boolean, uuid) is
  'Assigns a free agent of the league to one of its teams or trades a player between its teams. Refuses a player '
  'whose current team is not an active member of p_league_id (P0001 PLAYS_IN_OTHER_LEAGUE, HINT '
  'player_plays_in_other_league). Service role only.';
comment on function public.fn_release_player(uuid, uuid, timestamptz, text, uuid) is
  'Releases a player from one of the league''s teams to its free agents. Refuses a player whose team is not an '
  'active member of p_league_id (P0001 PLAYS_IN_OTHER_LEAGUE, HINT player_plays_in_other_league). Service role only.';

revoke execute on function public.fn_transfer_player(uuid, uuid, uuid, timestamptz, text, uuid, boolean, uuid)
  from public, anon, authenticated;
revoke execute on function public.fn_release_player(uuid, uuid, timestamptz, text, uuid)
  from public, anon, authenticated;
grant execute on function public.fn_transfer_player(uuid, uuid, uuid, timestamptz, text, uuid, boolean, uuid)
  to service_role;
grant execute on function public.fn_release_player(uuid, uuid, timestamptz, text, uuid)
  to service_role;
