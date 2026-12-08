-- Register a player from a league's imported history in the league.
--
-- A historical import's "(new)" players are inactive `players` rows with no
-- team, no league_players row and no membership (20261208000001): their only
-- tie to the league is their historical_player_game_stats rows. League admins
-- pick one from League Players (the League history tab, or Add Player → From
-- league history), and this function registers that same record — so the
-- imported seasons and new games share one player — with the writes
-- fn_create_league_player makes for a new player: league_players, and on a team
-- the membership and an initial_assignment transfer.
--
-- The jersey is the form's: the dialog shows the record's number, so a null
-- here means "no number" (an admin clearing a number taken on the new team).
-- A null date of birth or position keeps the record's. A record combined
-- into another player for all seasons (league_player_merges) is that player
-- now and is refused.
--
-- Service role only, like the other league-admin RPCs (20261021045944): the
-- web server action resolves the real user and passes it as p_actor.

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
