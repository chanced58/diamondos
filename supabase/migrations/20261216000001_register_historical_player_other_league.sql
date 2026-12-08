-- fn_register_historical_league_player (20261216000000) also refuses a
-- player another league has registered (REGISTERED_IN_OTHER_LEAGUE, P0001):
-- the `players` row is shared, so activating it here, giving it a jersey or
-- a team, or filling in its date of birth would change what that league shows
-- without its say. The check runs under the player row lock, like the others.
-- League Players' League history tab leaves such players out too.

create or replace function public.fn_register_historical_league_player(
  p_league_id        uuid,
  p_player_id        uuid,
  p_date_of_birth    date,
  p_jersey_number    smallint,
  p_primary_position public.player_position,
  p_team_id          uuid,
  p_actor            uuid
) returns public.players
language plpgsql security definer
set search_path = public
as $$
declare
  v_player public.players;
begin
  if public.get_league_role(p_league_id, p_actor) is distinct from 'league_admin' then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if p_team_id is not null and not exists (
    select 1 from public.league_members
    where league_id = p_league_id and team_id = p_team_id and is_active = true
  ) then
    raise exception 'TEAM_NOT_IN_LEAGUE' using errcode = 'P0002';
  end if;

  -- Lock the record so two admins can't register it at once.
  select * into v_player from public.players where id = p_player_id for update;

  if v_player.id is null
     or v_player.is_guest_only
     or not exists (
       select 1 from public.historical_player_game_stats
       where league_id = p_league_id and player_id = p_player_id
     ) then
    raise exception 'NOT_IN_LEAGUE_HISTORY' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.league_player_merges
    where league_id = p_league_id and source_player_id = p_player_id
      and seasons is null and undone_at is null
  ) then
    raise exception 'MERGED_INTO_PLAYER' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.league_players
    where league_id = p_league_id and player_id = p_player_id
  ) then
    raise exception 'ALREADY_IN_LEAGUE' using errcode = 'P0001';
  end if;

  -- The record is shared: another league registered it, and that league's
  -- details (jersey, team, date of birth) would change under it.
  if exists (
    select 1 from public.league_players
    where player_id = p_player_id and league_id <> p_league_id
  ) then
    raise exception 'REGISTERED_IN_OTHER_LEAGUE' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.player_team_memberships
    where player_id = p_player_id and is_active = true
  ) then
    raise exception 'ALREADY_ON_TEAM' using errcode = 'P0001';
  end if;

  update public.players set
    is_active        = true,
    team_id          = p_team_id,
    date_of_birth    = coalesce(p_date_of_birth, date_of_birth),
    jersey_number    = p_jersey_number,
    primary_position = coalesce(p_primary_position, primary_position)
  where id = p_player_id
  returning * into v_player;

  insert into public.league_players (league_id, player_id, registered_by)
  values (p_league_id, p_player_id, p_actor);

  if p_team_id is not null then
    insert into public.player_team_memberships (player_id, team_id, jersey_number, is_active)
    values (p_player_id, p_team_id, v_player.jersey_number, true);

    insert into public.player_transfers (
      player_id, from_team_id, to_team_id,
      initiated_by, reason, league_id, transfer_type
    ) values (
      p_player_id, null, p_team_id,
      p_actor, null, p_league_id, 'initial_assignment'
    );
  end if;

  return v_player;
end;
$$;

revoke execute on function public.fn_register_historical_league_player(
  uuid, uuid, date, smallint, public.player_position, uuid, uuid
) from public, anon, authenticated;

grant execute on function public.fn_register_historical_league_player(
  uuid, uuid, date, smallint, public.player_position, uuid, uuid
) to service_role;
