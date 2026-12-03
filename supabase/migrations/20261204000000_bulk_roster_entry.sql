-- Saving many players to a team at once, all or nothing:
--   add_roster_players           a real team's roster
--   add_opponent_roster_players  a league-owned opponent team's roster
--
-- Player ids come from the browser, so sending a save again is safe: when every
-- id is already on the team with every saved field the same, nothing is written
-- and the count is returned. Both functions lock the team row before they look,
-- so two requests with the same ids run one after the other.
-- Anything else with an existing id is refused, so a changed retry never looks saved.
--
-- Service role only: the calling service authorizes the actor first.

-- 1) Shape check -----------------------------------------------------------
-- 22023 unless p_players is 1 to 100 objects, each with its own uuid id and a
-- first and last name.
create or replace function public.check_roster_entry_players(p_players jsonb)
returns void
language plpgsql
immutable
security definer
set search_path = public
as $$
begin
  -- Each test is its own statement: SQL doesn't promise the order of an OR.
  if p_players is null or jsonb_typeof(p_players) <> 'array' then
    raise exception 'players must be a list'
      using errcode = '22023', hint = 'invalid_roster_input';
  end if;

  if jsonb_array_length(p_players) not between 1 and 100 then
    raise exception 'a save holds 1 to 100 players'
      using errcode = '22023', hint = 'invalid_roster_input';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_players) as e(player)
    where jsonb_typeof(e.player) <> 'object'
  ) then
    raise exception 'each player must be an object'
      using errcode = '22023', hint = 'invalid_roster_input';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_players) as e(player)
    where coalesce(e.player->>'id', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       or btrim(coalesce(e.player->>'first_name', '')) = ''
       or btrim(coalesce(e.player->>'last_name', '')) = ''
  ) then
    raise exception 'each player needs a uuid id, a first name and a last name'
      using errcode = '22023', hint = 'invalid_roster_input';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_players) as e(player)
    group by lower(e.player->>'id')
    having count(*) > 1
  ) then
    raise exception 'each player needs its own id'
      using errcode = '22023', hint = 'invalid_roster_input';
  end if;
end;
$$;

-- 2) Real team -------------------------------------------------------------
create or replace function public.add_roster_players(
  p_team_id uuid,
  p_actor   uuid,
  p_players jsonb
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count      integer;
  v_existing   integer;
  v_same       integer;
  v_player     record;
  v_player_id  uuid;
  v_constraint text;
begin
  perform public.check_roster_entry_players(p_players);
  if p_actor is null then
    raise exception 'an actor is required'
      using errcode = '22023', hint = 'invalid_roster_input';
  end if;
  v_count := jsonb_array_length(p_players);

  -- NO KEY UPDATE makes saves to one team wait for each other without blocking
  -- writers elsewhere whose rows merely reference the team.
  perform 1 from public.teams t where t.id = p_team_id for no key update;
  if not found then
    raise exception 'team not found'
      using errcode = 'P0002', hint = 'team_not_found';
  end if;

  select count(*),
         count(*) filter (
           where p.team_id = p_team_id
             and p.first_name = x.first_name
             and p.last_name = x.last_name
             and p.jersey_number is not distinct from x.jersey_number
             and p.primary_position is not distinct from x.primary_position
             and p.bats is not distinct from x.bats
             and p.throws is not distinct from x.throws
             and p.graduation_year is not distinct from x.graduation_year)
  into v_existing, v_same
  from jsonb_to_recordset(p_players) as x(
    id uuid, first_name text, last_name text, jersey_number smallint,
    primary_position public.player_position, bats public.bats_throws,
    throws public.bats_throws, graduation_year smallint)
  join public.players p on p.id = x.id;

  if v_same = v_count then
    return v_count;
  end if;

  if v_existing > 0 or exists (
    select 1
    from jsonb_to_recordset(p_players) as x(id uuid)
    join public.opponent_players op on op.id = x.id
  ) then
    raise exception 'these player ids are already in use'
      using errcode = 'P0001', hint = 'save_id_conflict';
  end if;

  -- One player at a time, in list order: a jersey clash then names the later
  -- of two rows, and the per-row roster record trigger on players rewrites
  -- only the players added so far instead of the whole list every time.
  begin
    for v_player in
      select x.*
      from jsonb_array_elements(p_players) with ordinality as e(player, row_order)
      cross join lateral jsonb_to_record(e.player) as x(
        id uuid, first_name text, last_name text, jersey_number smallint,
        primary_position public.player_position, bats public.bats_throws,
        throws public.bats_throws, graduation_year smallint)
      order by e.row_order
    loop
      v_player_id := v_player.id;

      insert into public.players (
        id, team_id, first_name, last_name, jersey_number,
        primary_position, bats, throws, graduation_year
      ) values (
        v_player.id, p_team_id, v_player.first_name, v_player.last_name, v_player.jersey_number,
        v_player.primary_position, v_player.bats, v_player.throws, v_player.graduation_year
      );

      insert into public.player_team_memberships (player_id, team_id, jersey_number, is_active)
      values (v_player.id, p_team_id, v_player.jersey_number, true);

      -- One statement, so both rows come from the same set of active leagues.
      with registered as (
        insert into public.league_players (league_id, player_id, registered_by)
        select lm.league_id, v_player.id, p_actor
        from public.league_members lm
        where lm.team_id = p_team_id and lm.is_active
        returning league_id
      )
      insert into public.player_transfers (
        player_id, from_team_id, to_team_id, initiated_by, league_id, transfer_type)
      select v_player.id, null::uuid, p_team_id, p_actor, r.league_id,
             'initial_assignment'::public.transfer_type
      from registered r;
    end loop;
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'ptm_team_jersey_active_idx' then
      raise exception 'jersey number already taken on this team'
        using errcode = '23505', hint = 'jersey_taken', detail = v_player_id::text;
    end if;
    -- Another team's save with the same ids committed after the check above.
    if v_constraint = 'players_pkey' then
      raise exception 'these player ids are already in use'
        using errcode = 'P0001', hint = 'save_id_conflict';
    end if;
    raise;
  end;

  return v_count;
end;
$$;

comment on function public.add_roster_players(uuid, uuid, jsonb) is
  'Adds 1 to 100 players to a team, all or nothing: players, active memberships, and a registry and transfer row per active league of the team. Sending the same save again writes nothing. HINTs: team_not_found, jersey_taken (DETAIL = player id), save_id_conflict, invalid_roster_input.';

-- 3) Opponent team ---------------------------------------------------------
create or replace function public.add_opponent_roster_players(
  p_opponent_team_id uuid,
  p_actor            uuid,
  p_players          jsonb
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count      integer;
  v_existing   integer;
  v_same       integer;
  v_team       public.opponent_teams;
  v_constraint text;
begin
  perform public.check_roster_entry_players(p_players);
  if p_actor is null then
    raise exception 'an actor is required'
      using errcode = '22023', hint = 'invalid_roster_input';
  end if;
  v_count := jsonb_array_length(p_players);

  select * into v_team
  from public.opponent_teams ot
  where ot.id = p_opponent_team_id
  for no key update;
  if not found then
    raise exception 'team not found'
      using errcode = 'P0002', hint = 'team_not_found';
  end if;

  -- A linked team's roster is kept in step with the real team by triggers.
  if v_team.league_id is null or v_team.team_id is not null
     or v_team.linked_team_id is not null or v_team.is_historical then
    raise exception 'this team''s roster can''t be edited here'
      using errcode = 'P0001', hint = 'team_not_editable';
  end if;

  select count(*),
         count(*) filter (
           where op.opponent_team_id = p_opponent_team_id
             and op.first_name = x.first_name
             and op.last_name = x.last_name
             and op.jersey_number is not distinct from x.jersey_number
             and op.primary_position is not distinct from x.primary_position
             and op.bats is not distinct from x.bats
             and op.throws is not distinct from x.throws)
  into v_existing, v_same
  from jsonb_to_recordset(p_players) as x(
    id uuid, first_name text, last_name text, jersey_number text,
    primary_position public.player_position, bats text, throws text)
  join public.opponent_players op on op.id = x.id;

  if v_same = v_count then
    return v_count;
  end if;

  if v_existing > 0 or exists (
    select 1
    from jsonb_to_recordset(p_players) as x(id uuid)
    join public.players p on p.id = x.id
  ) then
    raise exception 'these player ids are already in use'
      using errcode = 'P0001', hint = 'save_id_conflict';
  end if;

  begin
    insert into public.opponent_players (
      id, opponent_team_id, first_name, last_name, jersey_number,
      primary_position, bats, throws
    )
    select x.id, p_opponent_team_id, x.first_name, x.last_name, x.jersey_number,
           x.primary_position, x.bats, x.throws
    from jsonb_to_recordset(p_players) as x(
      id uuid, first_name text, last_name text, jersey_number text,
      primary_position public.player_position, bats text, throws text);
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'opponent_players_pkey' then
      raise exception 'these player ids are already in use'
        using errcode = 'P0001', hint = 'save_id_conflict';
    end if;
    raise;
  end;

  return v_count;
end;
$$;

comment on function public.add_opponent_roster_players(uuid, uuid, jsonb) is
  'Adds 1 to 100 players to a league-owned opponent team that is neither linked nor historical, all or nothing. Sending the same save again writes nothing. HINTs: team_not_found, team_not_editable, save_id_conflict, invalid_roster_input.';

-- Privileges ---------------------------------------------------------------
revoke execute on function public.check_roster_entry_players(jsonb) from public, anon, authenticated;
revoke execute on function public.add_roster_players(uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.add_opponent_roster_players(uuid, uuid, jsonb) from public, anon, authenticated;

grant execute on function public.check_roster_entry_players(jsonb) to service_role;
grant execute on function public.add_roster_players(uuid, uuid, jsonb) to service_role;
grant execute on function public.add_opponent_roster_players(uuid, uuid, jsonb) to service_role;
