-- Edit, activate and combine League history players (see CLAUDE.md
-- LeaguePlayer and LeaguePlayerCombine).
--
-- A league admin edits a history player's record (an imported player who
-- isn't in the league now) or combines it into another player of the league
-- from League Players. Service role only; the web services authorize the
-- actor (league admins and platform admins) before calling.
--
-- 1. private.is_league_history_player(league, player): the one definition of
--    a history player: imported stat rows in the league, not guest-only, no
--    league_players row in any league, no active roster spot, and not the
--    source of an active all-seasons combine in this league.
--    public.is_league_history_player(league, player) is its service-role
--    wrapper, which the edit form's read checks before returning details.
-- 2. private.league_manages_player_name(league, player): the record is this
--    league's alone to rename: registered here and in no other league, or a
--    history player of this league.
-- 3. public.league_players_name_managed(league, ids): the ids among `ids`
--    whose name this league manages.
-- 4. public.fn_update_historical_league_player(league, player, changes, actor):
--    writes the keys present in `changes` onto a history player's record,
--    under its row lock, refusing exactly as
--    fn_register_historical_league_player does. Returns whether the first or
--    last name changed.
-- 5. public.fn_combine_league_history_player(league, source, target,
--    use_source_name, actor): combines a history player into a player of the
--    league for all seasons through create_league_player_merge, optionally
--    giving the kept player the history player's name, all or nothing.

-- 1) History rule --------------------------------------------------------------
create or replace function private.is_league_history_player(
  p_league_id uuid,
  p_player_id uuid
) returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.players p
    where p.id = p_player_id
      and not p.is_guest_only
      and exists (
        select 1 from public.historical_player_game_stats h
        where h.league_id = p_league_id and h.player_id = p.id
      )
      and not exists (
        select 1 from public.league_players lp
        where lp.player_id = p.id
      )
      and not exists (
        select 1 from public.player_team_memberships m
        where m.player_id = p.id and m.is_active = true
      )
      and not exists (
        select 1 from public.league_player_merges lpm
        where lpm.league_id = p_league_id and lpm.source_player_id = p.id
          and lpm.seasons is null and lpm.undone_at is null
      )
  );
$$;

-- The same rule for the web services (service role only), so the edit form's
-- read refuses a player since registered elsewhere or put on a roster.
create or replace function public.is_league_history_player(
  p_league_id uuid,
  p_player_id uuid
) returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.is_league_history_player(p_league_id, p_player_id);
$$;

-- 2) Name managed by this league -------------------------------------------------
create or replace function private.league_manages_player_name(
  p_league_id uuid,
  p_player_id uuid
) returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (
    exists (
      select 1 from public.league_players
      where league_id = p_league_id and player_id = p_player_id
    )
    and not exists (
      select 1 from public.league_players
      where player_id = p_player_id and league_id <> p_league_id
    )
  )
  or private.is_league_history_player(p_league_id, p_player_id);
$$;

-- 3) Which of these players' names this league manages -------------------------
create or replace function public.league_players_name_managed(
  p_league_id  uuid,
  p_player_ids uuid[]
) returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select array(
    select distinct ids.id
    from unnest(p_player_ids) as ids(id)
    where ids.id is not null
      and private.league_manages_player_name(p_league_id, ids.id)
    order by ids.id
  );
$$;

-- 4) Edit a history player's record ------------------------------------------
create or replace function public.fn_update_historical_league_player(
  p_league_id uuid,
  p_player_id uuid,
  p_changes   jsonb,
  p_actor     uuid
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_player public.players;
  v_new    public.players;
begin
  if jsonb_typeof(p_changes) is distinct from 'object' then
    raise exception 'INVALID_CHANGES' using errcode = '22023';
  end if;

  -- Lock the record so an edit can't race a register or another edit.
  select * into v_player from public.players where id = p_player_id for update;

  -- The same checks, in the same order, as fn_register_historical_league_player.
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

  -- Only the keys present change; JSON null clears, except a name.
  v_new := v_player;

  if p_changes ? 'first_name' then
    v_new.first_name := nullif(btrim(p_changes ->> 'first_name'), '');
    if v_new.first_name is null then
      raise exception 'INVALID_NAME' using errcode = '22023';
    end if;
  end if;

  if p_changes ? 'last_name' then
    v_new.last_name := nullif(btrim(p_changes ->> 'last_name'), '');
    if v_new.last_name is null then
      raise exception 'INVALID_NAME' using errcode = '22023';
    end if;
  end if;

  if p_changes ? 'date_of_birth' then
    v_new.date_of_birth := (p_changes ->> 'date_of_birth')::date;
  end if;
  if p_changes ? 'jersey_number' then
    v_new.jersey_number := (p_changes ->> 'jersey_number')::smallint;
  end if;
  if p_changes ? 'primary_position' then
    v_new.primary_position := (p_changes ->> 'primary_position')::public.player_position;
  end if;
  if p_changes ? 'bats' then
    v_new.bats := (p_changes ->> 'bats')::public.bats_throws;
  end if;
  if p_changes ? 'throws' then
    v_new.throws := (p_changes ->> 'throws')::public.bats_throws;
  end if;
  if p_changes ? 'graduation_year' then
    v_new.graduation_year := (p_changes ->> 'graduation_year')::smallint;
  end if;

  update public.players set
    first_name       = v_new.first_name,
    last_name        = v_new.last_name,
    date_of_birth    = v_new.date_of_birth,
    jersey_number    = v_new.jersey_number,
    primary_position = v_new.primary_position,
    bats             = v_new.bats,
    throws           = v_new.throws,
    graduation_year  = v_new.graduation_year
  where id = p_player_id;

  return v_new.first_name is distinct from v_player.first_name
      or v_new.last_name is distinct from v_player.last_name;
end;
$$;

-- 5) Combine a history player into a player of the league ---------------------
create or replace function public.fn_combine_league_history_player(
  p_league_id       uuid,
  p_source          uuid,
  p_target          uuid,
  p_use_source_name boolean,
  p_actor           uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source   public.players;
  v_target   public.players;
  v_merge_id uuid;
  v_renamed  boolean := false;
begin
  -- The per-league combine lock first, as create_league_player_merge takes it
  -- before its insert's foreign key checks share-lock the players rows:
  -- taking the row locks first could deadlock with a combine from the player
  -- page. The lock is re-entrant, so create_league_player_merge re-taking it
  -- below is harmless.
  perform pg_advisory_xact_lock(hashtext('league_player_merges:' || p_league_id::text));

  -- Lock both records in id order, so two combines of the same pair can't
  -- deadlock, and an edit or register of either waits for this one.
  perform 1 from public.players where id = least(p_source, p_target) for update;
  perform 1 from public.players where id = greatest(p_source, p_target) for update;

  if not private.is_league_history_player(p_league_id, p_source) then
    raise exception 'That player isn''t in this league''s history.'
      using errcode = 'P0001', hint = 'merge_source_not_history';
  end if;

  -- A kept player that was itself combined away for all seasons would hide
  -- this combine (and any rename) behind the player it went into.
  if exists (
    select 1 from public.league_player_merges
    where league_id = p_league_id and source_player_id = p_target
      and seasons is null and undone_at is null
  ) then
    raise exception 'That player was combined into another player.'
      using errcode = 'P0001', hint = 'merge_target_combined_away';
  end if;

  if not exists (
    select 1 from public.league_players
    where league_id = p_league_id and player_id = p_target
  ) and not exists (
    select 1 from public.league_player_stat_snapshot
    where league_id = p_league_id and player_id = p_target
  ) then
    raise exception 'That player isn''t in this league.'
      using errcode = 'P0001', hint = 'merge_target_not_in_league';
  end if;

  -- Its refusals (merge_same_player, merge_source_has_account, …) propagate
  -- and roll this whole call back.
  v_merge_id := public.create_league_player_merge(p_league_id, p_source, p_target, null, p_actor);

  if p_use_source_name then
    select * into v_source from public.players where id = p_source;
    select * into v_target from public.players where id = p_target;

    if v_source.first_name is distinct from v_target.first_name
       or v_source.last_name is distinct from v_target.last_name then
      if not private.league_manages_player_name(p_league_id, p_target) then
        raise exception 'This player''s record is managed outside this league, so their name can''t be changed here.'
          using errcode = 'P0001', hint = 'rename_not_allowed';
      end if;

      update public.players set
        first_name = v_source.first_name,
        last_name  = v_source.last_name
      where id = p_target;
      v_renamed := true;
    end if;
  end if;

  return jsonb_build_object('merge_id', v_merge_id, 'renamed', v_renamed);
end;
$$;

-- Grants ------------------------------------------------------------------------
revoke all on function private.is_league_history_player(uuid, uuid) from public, anon, authenticated;
revoke all on function public.is_league_history_player(uuid, uuid) from public, anon, authenticated;
revoke all on function private.league_manages_player_name(uuid, uuid) from public, anon, authenticated;
revoke all on function public.league_players_name_managed(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.fn_update_historical_league_player(uuid, uuid, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.fn_combine_league_history_player(uuid, uuid, uuid, boolean, uuid) from public, anon, authenticated;

grant execute on function private.is_league_history_player(uuid, uuid) to service_role;
grant execute on function public.is_league_history_player(uuid, uuid) to service_role;
grant execute on function private.league_manages_player_name(uuid, uuid) to service_role;
grant execute on function public.league_players_name_managed(uuid, uuid[]) to service_role;
grant execute on function public.fn_update_historical_league_player(uuid, uuid, jsonb, uuid) to service_role;
grant execute on function public.fn_combine_league_history_player(uuid, uuid, uuid, boolean, uuid) to service_role;
