-- League historical-data import portal (platform admins and league admins).
--
-- 1. can_manage_league_import(league, user): a league admin of the league or a
--    platform admin. Every import function now checks it, so a platform admin
--    can import a league's history without a league seat.
-- 2. historical_player_game_stats gains the columns Home Team Online season
--    exports carry (SB, CS, and the pitcher's G, GS, CG, W, L, SV, SVO, BF, HR,
--    IBB) and source_team_label, the team as the file named it. Both historical
--    tables get source_team_label, since one file now covers every team.
-- 3. fn_commit_historical_player_stats takes each row's player from the
--    import's own decisions (`playerId`, checked against the league's players)
--    instead of whatever an earlier import linked, records that decision in
--    player_external_ids so the next season's import suggests it, and refuses
--    a team that isn't the league's. fn_commit_historical_team_stats checks
--    teams the same way.
-- 4. fn_commit_historical_import: the app's one commit call. Player stats,
--    team stats and the batch's completion in one transaction.
-- 5. History goes only into a league that has finished setup
--    (leagues.setup_completed_at): a trigger refuses a new import batch for
--    any other league, and every import write function rechecks it. Undo
--    still works. The import may still create historical teams in the league.
--
-- Production held no import batches when this was written, so the functions'
-- old fallback (player from player_external_ids) has no rows depending on it.

-- ── 1. Who may import ────────────────────────────────────────────────────────

create or replace function public.can_manage_league_import(p_league_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  -- coalesce: get_league_role is NULL for someone with no seat, and a NULL
  -- here would make the callers' `if not ...` skip the FORBIDDEN raise.
  select coalesce(
    p_user_id is not null and (
      coalesce(public.get_league_role(p_league_id, p_user_id) = 'league_admin', false)
      or exists (
        select 1 from public.user_profiles
        where id = p_user_id and is_platform_admin = true
      )
    ),
    false
  );
$$;

comment on function public.can_manage_league_import(uuid, uuid) is
  'True for a league admin of the league or a platform admin: who may import, commit and undo historical data for it.';

revoke execute on function public.can_manage_league_import(uuid, uuid) from public, anon, authenticated;
grant execute on function public.can_manage_league_import(uuid, uuid) to service_role;

-- History goes only into a league that has finished setup. The check holds
-- the league row (FOR SHARE) until the calling transaction ends, so a setup
-- reset waits for an import in progress, and an import that waited on a reset
-- sees the cleared setup and is refused. Volatile, as row locks require.
create or replace function public.historical_import_check_league_ready(p_league_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_setup_completed_at timestamptz;
begin
  select setup_completed_at into v_setup_completed_at
  from public.leagues
  where id = p_league_id
  for share;
  if v_setup_completed_at is null then
    raise exception 'LEAGUE_NOT_SET_UP'
      using errcode = '55000',
            hint = 'league_not_set_up',
            detail = 'Finish setting up the league before importing its history.';
  end if;
end;
$$;

revoke execute on function public.historical_import_check_league_ready(uuid) from public, anon, authenticated;
grant execute on function public.historical_import_check_league_ready(uuid) to service_role;

create or replace function public.import_batches_require_league_setup()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.historical_import_check_league_ready(new.league_id);
  return new;
end;
$$;

revoke execute on function public.import_batches_require_league_setup() from public, anon, authenticated;

create trigger import_batches_require_league_setup
  before insert on public.import_batches
  for each row execute function public.import_batches_require_league_setup();

-- ── 2. Columns ───────────────────────────────────────────────────────────────

alter table public.historical_player_game_stats
  add column bat_sb  smallint,
  add column bat_cs  smallint,
  add column pit_g   smallint,
  add column pit_gs  smallint,
  add column pit_cg  smallint,
  add column pit_w   smallint,
  add column pit_l   smallint,
  add column pit_sv  smallint,
  add column pit_svo smallint,
  add column pit_bf  smallint,
  add column pit_hr  smallint,
  add column pit_ibb smallint,
  add column source_team_label text;

comment on column public.historical_player_game_stats.pit_g is
  'Games pitched. games_played is games played overall (the batting line''s G), else games pitched.';
comment on column public.historical_player_game_stats.source_team_label is
  'The team as the source file named it (asterisks removed), before it was mapped to team_id or opponent_team_id.';

alter table public.historical_team_game_stats
  add column source_team_label text;

comment on column public.historical_team_game_stats.source_team_label is
  'The team as the source file named it, before it was mapped to team_id or opponent_team_id.';

-- Which league team a mapped row belongs to; raises when it isn't the league's.
create or replace function public.historical_import_check_team(
  p_league_id        uuid,
  p_team_id          uuid,
  p_opponent_team_id uuid
) returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_team_id is not null then
    if not exists (
      select 1 from public.league_members
      where league_id = p_league_id and team_id = p_team_id
    ) then
      raise exception 'TEAM_NOT_IN_LEAGUE:%', p_team_id using errcode = '22023';
    end if;
  elsif p_opponent_team_id is not null then
    if not exists (
      select 1 from public.opponent_teams
      where id = p_opponent_team_id and league_id = p_league_id
    ) then
      raise exception 'TEAM_NOT_IN_LEAGUE:%', p_opponent_team_id using errcode = '22023';
    end if;
  else
    raise exception 'TEAM_NOT_MAPPED' using errcode = '22023';
  end if;
end;
$$;

revoke execute on function public.historical_import_check_team(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.historical_import_check_team(uuid, uuid, uuid) to service_role;

-- ── 3. Functions ─────────────────────────────────────────────────────────────

create or replace function public.fn_create_historical_opponent_team(
  p_league_id uuid,
  p_name      text,
  p_abbrev    text,
  p_actor     uuid
) returns public.opponent_teams
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.opponent_teams;
begin
  if not public.can_manage_league_import(p_league_id, p_actor) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.historical_import_check_league_ready(p_league_id);

  insert into public.opponent_teams (team_id, league_id, name, abbreviation, is_historical, created_by)
  values (null, p_league_id, p_name, p_abbrev, true, p_actor)
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.fn_commit_historical_rosters(
  p_batch_id uuid,
  p_actor    uuid,
  p_rows     jsonb
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_league_id uuid;
  v_service   text;
  v_platform  text;
  v_elem      jsonb;
  v_action    text;
  v_ext       text;
  v_player_id uuid;
  v_team_id   uuid;
  v_created   int := 0;
  v_matched   int := 0;
  v_skipped   int := 0;
begin
  select league_id, source_platform::text, source_platform::text || ':' || league_id::text
    into v_league_id, v_platform, v_service
    from public.import_batches
    where id = p_batch_id;
  if v_league_id is null then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not public.can_manage_league_import(v_league_id, p_actor) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.historical_import_check_league_ready(v_league_id);

  for v_elem in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))
  loop
    v_action    := v_elem->>'action';
    v_ext       := v_elem->>'externalPlayerId';
    v_player_id := null;

    if v_action = 'skip' then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    if v_action = 'match' then
      v_player_id := (v_elem->>'playerId')::uuid;
      if v_player_id is null then
        raise exception 'MISSING_MATCH_PLAYER:%', coalesce(v_ext, '?') using errcode = '22023';
      end if;
      v_matched := v_matched + 1;

    elsif v_action = 'create' then
      v_team_id := nullif(v_elem->>'teamId', '')::uuid;

      if v_ext is not null then
        select player_id into v_player_id from public.player_external_ids
          where service = v_service and external_id = v_ext limit 1;
      end if;

      if v_player_id is null then
        insert into public.players (
          team_id, first_name, last_name, date_of_birth, jersey_number,
          primary_position, bats, throws, graduation_year, is_guest_only
        ) values (
          v_team_id,
          v_elem->>'firstName',
          v_elem->>'lastName',
          nullif(v_elem->>'dateOfBirth', '')::date,
          nullif(v_elem->>'jerseyNumber', '')::smallint,
          nullif(v_elem->>'primaryPosition', '')::public.player_position,
          nullif(v_elem->>'bats', '')::public.bats_throws,
          nullif(v_elem->>'throws', '')::public.bats_throws,
          nullif(v_elem->>'graduationYear', '')::smallint,
          v_team_id is null
        )
        returning id into v_player_id;

        insert into public.league_players (league_id, player_id, registered_by, notes)
        values (v_league_id, v_player_id, p_actor, 'Imported from ' || v_platform)
        on conflict (league_id, player_id) do nothing;

        if v_team_id is not null then
          insert into public.player_team_memberships
            (player_id, team_id, jersey_number, is_active)
          values (v_player_id, v_team_id, nullif(v_elem->>'jerseyNumber', '')::smallint, true);

          insert into public.player_transfers (
            player_id, from_team_id, to_team_id,
            initiated_by, reason, league_id, transfer_type
          ) values (
            v_player_id, null, v_team_id,
            p_actor, 'Historical import', v_league_id, 'initial_assignment'
          );
        end if;

        v_created := v_created + 1;
      else
        v_matched := v_matched + 1;
      end if;
    else
      raise exception 'BAD_ACTION:%', coalesce(v_action, 'null') using errcode = '22023';
    end if;

    if v_ext is not null and v_player_id is not null then
      insert into public.player_external_ids (player_id, service, external_id, linked_by, confidence)
      values (v_player_id, v_service, v_ext, p_actor, coalesce(v_elem->>'confidence', 'coach_confirmed'))
      on conflict (service, external_id) do nothing;
    end if;
  end loop;

  return jsonb_build_object('created', v_created, 'matched', v_matched, 'skipped', v_skipped);
end;
$$;

-- p_rows: [{ externalPlayerId, playerId?, playerName, jerseyNumber?, sourceTeam?,
--            teamId? | opponentTeamId?, seasonYear, seasonLabel?, externalGameId?,
--            gameDate?, opponentLabel?, isSeasonSummary, gamesPlayed,
--            batting?: {...}, pitching?: {...}, fielding?: {...} }]
-- Replaces the batch's earlier rows, so a retried commit can't duplicate stats.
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

  for v_elem in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))
  loop
    v_total       := v_total + 1;
    v_ext         := nullif(v_elem->>'externalPlayerId', '');
    v_player_id   := nullif(v_elem->>'playerId', '')::uuid;
    v_team_id     := nullif(v_elem->>'teamId', '')::uuid;
    v_opponent_id := nullif(v_elem->>'opponentTeamId', '')::uuid;

    perform public.historical_import_check_team(v_league_id, v_team_id, v_opponent_id);

    if v_player_id is not null then
      if not exists (
        select 1 from public.league_players
        where league_id = v_league_id and player_id = v_player_id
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
    'linked', v_linked
  );
end;
$$;

create or replace function public.fn_commit_historical_team_stats(
  p_batch_id uuid,
  p_actor    uuid,
  p_rows     jsonb
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_league_id   uuid;
  v_elem        jsonb;
  v_team_id     uuid;
  v_opponent_id uuid;
  v_rc          int;
  v_inserted    int := 0;
  v_total       int := 0;
begin
  select league_id into v_league_id from public.import_batches where id = p_batch_id;
  if v_league_id is null then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not public.can_manage_league_import(v_league_id, p_actor) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.historical_import_check_league_ready(v_league_id);

  delete from public.historical_team_game_stats where batch_id = p_batch_id;

  for v_elem in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))
  loop
    v_total       := v_total + 1;
    v_team_id     := nullif(v_elem->>'teamId', '')::uuid;
    v_opponent_id := nullif(v_elem->>'opponentTeamId', '')::uuid;

    perform public.historical_import_check_team(v_league_id, v_team_id, v_opponent_id);

    insert into public.historical_team_game_stats (
      batch_id, league_id, team_id, opponent_team_id, source_team_label,
      season_id, season_year, season_label,
      external_game_id, game_date, opponent_label, is_season_summary, games_played,
      wins, losses, ties, runs_for, runs_against, team_stats
    ) values (
      p_batch_id, v_league_id, v_team_id, v_opponent_id,
      nullif(v_elem->>'teamName', ''),
      nullif(v_elem->>'seasonId', '')::uuid,
      (v_elem->>'seasonYear')::smallint,
      nullif(v_elem->>'seasonLabel', ''),
      nullif(v_elem->>'externalGameId', ''),
      nullif(v_elem->>'gameDate', '')::date,
      nullif(v_elem->>'opponentLabel', ''),
      coalesce((v_elem->>'isSeasonSummary')::boolean, false),
      coalesce((v_elem->>'gamesPlayed')::smallint, 1),
      (v_elem->>'wins')::smallint, (v_elem->>'losses')::smallint, (v_elem->>'ties')::smallint,
      (v_elem->>'runsFor')::smallint, (v_elem->>'runsAgainst')::smallint,
      coalesce(v_elem->'teamStats', '{}'::jsonb)
    )
    on conflict do nothing;

    get diagnostics v_rc = row_count;
    v_inserted := v_inserted + v_rc;
  end loop;

  return jsonb_build_object('inserted', v_inserted, 'skipped', v_total - v_inserted, 'total', v_total);
end;
$$;

create or replace function public.fn_rollback_import_batch(
  p_batch_id uuid,
  p_actor    uuid
) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_league_id uuid;
begin
  select league_id into v_league_id from public.import_batches where id = p_batch_id;
  if v_league_id is null then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not public.can_manage_league_import(v_league_id, p_actor) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  delete from public.historical_player_game_stats where batch_id = p_batch_id;
  delete from public.historical_team_game_stats where batch_id = p_batch_id;

  update public.import_batches
    set status = 'rolled_back'
    where id = p_batch_id;
end;
$$;

-- ── 4. One-transaction commit ────────────────────────────────────────────────
-- Writes a batch's player and team stat rows and marks it completed in one
-- transaction: a failure anywhere leaves no stat rows, no remembered matches
-- and the batch as it was (previewed or failed), so it can simply be
-- committed again. The row lock serializes two commits of the same batch; the
-- second finds it completed and is refused.
--
-- p_details: { categories: import_category[], mapping: jsonb, counts: jsonb }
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
          || jsonb_build_object('player_lines', v_players->'inserted', 'team_lines', v_teams->'inserted'),
        error_log = '[]'::jsonb,
        committed_at = now()
    where id = p_batch_id;

  return jsonb_build_object(
    'playerLines', v_players->'inserted',
    'linkedLines', v_players->'linked',
    'teamLines', v_teams->'inserted'
  );
end;
$$;

revoke execute on function public.fn_commit_historical_import(uuid, uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.fn_commit_historical_import(uuid, uuid, jsonb, jsonb, jsonb) to service_role;

-- create or replace keeps each function's grants (service_role only, from
-- 20261021045944); restate them so this file stands on its own.
revoke execute on function public.fn_create_historical_opponent_team(uuid, text, text, uuid) from public, anon, authenticated;
revoke execute on function public.fn_commit_historical_rosters(uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.fn_commit_historical_player_stats(uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.fn_commit_historical_team_stats(uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.fn_rollback_import_batch(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_create_historical_opponent_team(uuid, text, text, uuid) to service_role;
grant execute on function public.fn_commit_historical_rosters(uuid, uuid, jsonb) to service_role;
grant execute on function public.fn_commit_historical_player_stats(uuid, uuid, jsonb) to service_role;
grant execute on function public.fn_commit_historical_team_stats(uuid, uuid, jsonb) to service_role;
grant execute on function public.fn_rollback_import_batch(uuid, uuid) to service_role;
