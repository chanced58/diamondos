-- Historical import: players marked new get a player record.
--
-- The import wizard now matches each source player to a player of the team
-- their team was matched to (its current roster, or players earlier imports
-- of the league put on it), or marks them new. fn_commit_historical_player_stats
-- takes rows with "newPlayer": true (plus "firstName" and "lastName") and, in
-- the commit's transaction, makes one player per source player: inactive, no
-- team, no league_players registration and no player_team_memberships row, so
-- they stay out of rosters, League Players, free agents and guest pickers.
-- Their team history is the stat rows. (new) always makes a new player, even
-- for a source player an earlier import linked, since the admin chose it over
-- that match; the link under the import's service then names the new player,
-- so the next season's import suggests it. The commit is one transaction, so a
-- failed try leaves no player behind.
--
-- The stat writer used to refuse any player outside league_players
-- (PLAYER_NOT_IN_LEAGUE). It now also accepts a player on the active roster of
-- an active team of the league (a coach's single roster add registers nobody in
-- the league), and a player this league's imports already know: linked under
-- the import's service, or on an earlier import's stat rows. Results gain "created" / "playersCreated", and the batch's counts
-- "players_created".
--
-- Both functions are copied whole from 20261203000000_historical_import_portal.sql
-- with only those changes.

create or replace function public.fn_commit_historical_player_stats(
  p_batch_id uuid,
  p_actor    uuid,
  p_rows     jsonb
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_league_id   uuid;
  v_service     text;
  v_elem        jsonb;
  v_bat         jsonb;
  v_pit         jsonb;
  v_fld         jsonb;
  v_player_id   uuid;
  v_team_id     uuid;
  v_opponent_id uuid;
  v_ext         text;
  v_rc          int;
  v_inserted    int := 0;
  v_linked      int := 0;
  v_total       int := 0;
  v_created     int := 0;
  v_new_players jsonb := '{}'::jsonb;  -- externalPlayerId → id of the player made (or reused) for a new row
  v_new_id      uuid;
begin
  select league_id, source_platform::text || ':' || league_id::text
    into v_league_id, v_service
    from public.import_batches where id = p_batch_id;
  if v_league_id is null then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not public.can_manage_league_import(v_league_id, p_actor) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.historical_import_check_league_ready(v_league_id);

  delete from public.historical_player_game_stats where batch_id = p_batch_id;

  -- Players marked new: one new inactive player per source player, with no
  -- team, league registration or membership; their history is the stat rows.
  -- The link under this import's service is pointed at it.
  for v_elem in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))
  loop
    continue when coalesce((v_elem->>'newPlayer')::boolean, false) is false;
    v_ext := nullif(v_elem->>'externalPlayerId', '');
    if v_ext is null then
      raise exception 'NEW_PLAYER_NEEDS_ID' using errcode = '22023';
    end if;
    continue when v_new_players ? v_ext;

    insert into public.players (team_id, first_name, last_name, jersey_number, is_active, is_guest_only)
    values (
      null,
      coalesce(v_elem->>'firstName', ''),
      coalesce(v_elem->>'lastName', ''),
      nullif(v_elem->>'jerseyNumber', '')::smallint,
      false,
      false
    )
    returning id into v_new_id;
    insert into public.player_external_ids (player_id, service, external_id, linked_by, confidence)
    values (v_new_id, v_service, v_ext, p_actor, 'coach_confirmed')
    on conflict (service, external_id) do update
      set player_id = excluded.player_id,
          linked_by = excluded.linked_by,
          confidence = excluded.confidence;
    v_created := v_created + 1;
    v_new_players := v_new_players || jsonb_build_object(v_ext, v_new_id);
  end loop;

  for v_elem in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))
  loop
    v_total       := v_total + 1;
    v_ext         := nullif(v_elem->>'externalPlayerId', '');
    v_player_id   := case
                       when coalesce((v_elem->>'newPlayer')::boolean, false) then (v_new_players->>v_ext)::uuid
                       else nullif(v_elem->>'playerId', '')::uuid
                     end;
    v_team_id     := nullif(v_elem->>'teamId', '')::uuid;
    v_opponent_id := nullif(v_elem->>'opponentTeamId', '')::uuid;

    perform public.historical_import_check_team(v_league_id, v_team_id, v_opponent_id);

    if v_player_id is not null then
      -- A league player, one on the active roster of an active team of the
      -- league, or one this league's imports already know: linked under this
      -- import's service (players made above included), or on an earlier
      -- import's stat rows.
      if not exists (
        select 1 from public.league_players
        where league_id = v_league_id and player_id = v_player_id
      ) and not exists (
        select 1 from public.player_team_memberships m
        join public.league_members lm on lm.team_id = m.team_id
        where m.player_id = v_player_id and m.is_active
          and lm.league_id = v_league_id and lm.is_active
      ) and not exists (
        select 1 from public.player_external_ids
        where service = v_service and player_id = v_player_id
      ) and not exists (
        select 1 from public.historical_player_game_stats
        where league_id = v_league_id and player_id = v_player_id and batch_id <> p_batch_id
      ) then
        raise exception 'PLAYER_NOT_IN_LEAGUE:%', v_player_id using errcode = '22023';
      end if;

      -- Remember the match, so the next import of this source player suggests it.
      if v_ext is not null then
        insert into public.player_external_ids (player_id, service, external_id, linked_by, confidence)
        values (v_player_id, v_service, v_ext, p_actor, 'coach_confirmed')
        on conflict (service, external_id) do update
          set player_id = excluded.player_id,
              linked_by = excluded.linked_by,
              confidence = excluded.confidence;
        v_linked := v_linked + 1;
      end if;
    end if;

    v_bat := v_elem->'batting';
    v_pit := v_elem->'pitching';
    v_fld := v_elem->'fielding';

    insert into public.historical_player_game_stats (
      batch_id, league_id, team_id, opponent_team_id, source_team_label,
      player_id, external_player_id,
      player_name, jersey_number, season_id, season_year, season_label,
      external_game_id, game_date, opponent_label, is_season_summary, games_played,
      bat_pa, bat_ab, bat_r, bat_h, bat_2b, bat_3b, bat_hr, bat_rbi,
      bat_bb, bat_so, bat_hbp, bat_sf, bat_sh, bat_sb, bat_cs,
      pit_g, pit_gs, pit_cg, pit_w, pit_l, pit_sv, pit_svo,
      pit_ip_outs, pit_bf, pit_pitches, pit_strikes, pit_balls,
      pit_h, pit_r, pit_er, pit_hr, pit_bb, pit_ibb, pit_so, pit_hbp, pit_wp,
      fld_po, fld_a, fld_e
    ) values (
      p_batch_id, v_league_id, v_team_id, v_opponent_id,
      nullif(v_elem->>'sourceTeam', ''),
      v_player_id, v_ext,
      v_elem->>'playerName',
      nullif(v_elem->>'jerseyNumber', '')::smallint,
      nullif(v_elem->>'seasonId', '')::uuid,
      (v_elem->>'seasonYear')::smallint,
      nullif(v_elem->>'seasonLabel', ''),
      nullif(v_elem->>'externalGameId', ''),
      nullif(v_elem->>'gameDate', '')::date,
      nullif(v_elem->>'opponentLabel', ''),
      coalesce((v_elem->>'isSeasonSummary')::boolean, false),
      coalesce((v_elem->>'gamesPlayed')::smallint, 1),
      (v_bat->>'pa')::smallint, (v_bat->>'ab')::smallint, (v_bat->>'r')::smallint, (v_bat->>'h')::smallint,
      (v_bat->>'2b')::smallint, (v_bat->>'3b')::smallint, (v_bat->>'hr')::smallint, (v_bat->>'rbi')::smallint,
      (v_bat->>'bb')::smallint, (v_bat->>'so')::smallint, (v_bat->>'hbp')::smallint, (v_bat->>'sf')::smallint,
      (v_bat->>'sh')::smallint, (v_bat->>'sb')::smallint, (v_bat->>'cs')::smallint,
      (v_pit->>'g')::smallint, (v_pit->>'gs')::smallint, (v_pit->>'cg')::smallint,
      (v_pit->>'w')::smallint, (v_pit->>'l')::smallint, (v_pit->>'sv')::smallint, (v_pit->>'svo')::smallint,
      (v_pit->>'ipOuts')::smallint, (v_pit->>'bf')::smallint,
      (v_pit->>'pitches')::smallint, (v_pit->>'strikes')::smallint, (v_pit->>'balls')::smallint,
      (v_pit->>'h')::smallint, (v_pit->>'r')::smallint, (v_pit->>'er')::smallint, (v_pit->>'hr')::smallint,
      (v_pit->>'bb')::smallint, (v_pit->>'ibb')::smallint, (v_pit->>'so')::smallint,
      (v_pit->>'hbp')::smallint, (v_pit->>'wp')::smallint,
      (v_fld->>'po')::smallint, (v_fld->>'a')::smallint, (v_fld->>'e')::smallint
    )
    on conflict do nothing;

    get diagnostics v_rc = row_count;
    v_inserted := v_inserted + v_rc;
  end loop;

  return jsonb_build_object(
    'inserted', v_inserted,
    'skipped', v_total - v_inserted,
    'total', v_total,
    'linked', v_linked,
    'created', v_created
  );
end;
$$;

create or replace function public.fn_commit_historical_import(
  p_batch_id    uuid,
  p_actor       uuid,
  p_player_rows jsonb,
  p_team_rows   jsonb,
  p_details     jsonb
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_league_id uuid;
  v_status    public.import_status;
  v_players   jsonb := '{"inserted": 0, "linked": 0}'::jsonb;
  v_teams     jsonb := '{"inserted": 0}'::jsonb;
begin
  select league_id, status into v_league_id, v_status
    from public.import_batches
    where id = p_batch_id
    for update;
  if v_league_id is null then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not public.can_manage_league_import(v_league_id, p_actor) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.historical_import_check_league_ready(v_league_id);
  if v_status not in ('previewed', 'failed') then
    raise exception 'BATCH_NOT_COMMITTABLE:%', v_status using errcode = '55000';
  end if;

  v_players := public.fn_commit_historical_player_stats(p_batch_id, p_actor, coalesce(p_player_rows, '[]'::jsonb));
  if jsonb_array_length(coalesce(p_team_rows, '[]'::jsonb)) > 0 then
    v_teams := public.fn_commit_historical_team_stats(p_batch_id, p_actor, p_team_rows);
  else
    delete from public.historical_team_game_stats where batch_id = p_batch_id;
  end if;

  update public.import_batches
    set status = 'completed',
        confirmed_categories = coalesce(
          array(select jsonb_array_elements_text(coalesce(p_details->'categories', '[]'::jsonb)))::public.import_category[],
          '{}'
        ),
        mapping = coalesce(p_details->'mapping', '{}'::jsonb),
        counts = coalesce(p_details->'counts', '{}'::jsonb)
          || jsonb_build_object('player_lines', v_players->'inserted', 'team_lines', v_teams->'inserted',
                                'players_created', v_players->'created'),
        error_log = '[]'::jsonb,
        committed_at = now()
    where id = p_batch_id;

  return jsonb_build_object(
    'playerLines', v_players->'inserted',
    'linkedLines', v_players->'linked',
    'teamLines', v_teams->'inserted',
    'playersCreated', v_players->'created'
  );
end;
$$;

revoke execute on function public.fn_commit_historical_player_stats(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.fn_commit_historical_player_stats(uuid, uuid, jsonb) to service_role;
revoke execute on function public.fn_commit_historical_import(uuid, uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.fn_commit_historical_import(uuid, uuid, jsonb, jsonb, jsonb) to service_role;
