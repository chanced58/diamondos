-- GameChanger imports into a game with no season keep their workload.
--
-- import_game_box_score saved pitch counts and catcher innings only for a game
-- in a season, because both tables needed one. So a pitcher whose game had no
-- season (common for a team outside a league) read "Eligible" on the Stats
-- page and in the bullpen planner however many pitches the import held.
-- pitch_counts.season_id has been nullable since 20261231100000; this makes
-- catcher_innings follow, saves both for every import, and adds a backfill
-- for the games already imported.
--
-- Needs 20261231100001 (the triggers that set the rest). Independent of
-- 20261231100002 and 20261231110000: apply before or after either. Apply
-- before the web code that sends the workload of a game with no season is
-- live, then run once that code is:
--   select * from public.backfill_imported_workload();

-- 1) Innings caught in a game with no season ---------------------------------------
-- Its one reader, the Stats page's Catcher tab (web and mobile), filters by
-- season only when one is chosen, so these rows show wherever their game does.
-- (The column changes below, after the trigger on games.)

-- A game given a season (a new season takes in the games in its dates that
-- have none) or a new date takes its rows along, as games_move_pitch_counts
-- does for pitch counts; else the season's Catcher tab would miss them.
--
-- An imported game's edit takes the pitch_counts lock, stored rows or not:
-- backfill_imported_workload may be adding them under the old season and day.
-- The edit waits for it here, and this trigger and games_move_pitch_counts
-- (which fires after it, by name) then find the rows and move them.
create or replace function private.move_catcher_innings_with_game()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if private.game_log_is_import(new.id) then
    perform private.lock_pitch_counts();
  end if;
  update public.catcher_innings ci
  set season_id = new.season_id,
      game_date = private.game_local_day(new.scheduled_at, new.time_zone)
  where ci.game_id = new.id;
  return null;
end;
$$;

revoke all on function private.move_catcher_innings_with_game() from public, anon, authenticated;

-- games before catcher_innings, in one transaction: an import or a removal
-- updates its games row, then deletes its catcher_innings rows, so the other
-- order could deadlock with one. create or replace, not drop and create, so
-- games stays readable meanwhile. Gives up after 5 seconds rather than hold
-- up everyone queued behind it; on a lock timeout, apply again later.
do $$
begin
  perform set_config('lock_timeout', '5s', true);

  create or replace trigger games_move_catcher_innings
    after update of season_id, scheduled_at, time_zone on public.games
    for each row
    when ((old.season_id, old.scheduled_at, old.time_zone)
          is distinct from (new.season_id, new.scheduled_at, new.time_zone))
    execute function private.move_catcher_innings_with_game();

  alter table public.catcher_innings alter column season_id drop not null;
end;
$$;

comment on column public.catcher_innings.season_id is
  'The game''s season; null when the game has none.';

-- 2) Importing ---------------------------------------------------------------------
-- As in 20261229000000, except that the workload is saved whether or not the
-- game has a season, and rest fields sent with a pitch count are ignored (the
-- triggers on pitch_counts always overwrote them).
create or replace function public.import_game_box_score(
  p_game_id uuid,
  p_actor uuid,
  p_device_id text,
  p_expected_updated_at timestamptz,
  p_events jsonb,
  p_home_score int,
  p_away_score int,
  p_pitch_counts jsonb,
  p_catcher_innings jsonb
)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prior_import_flag text := current_setting('app.game_import', true);
  v_pitch_counts      jsonb := coalesce(p_pitch_counts, '[]'::jsonb);
  v_catcher_innings   jsonb := coalesce(p_catcher_innings, '[]'::jsonb);
  v_event             jsonb;
  v_event_type        text;
  v_inning            numeric;
  v_summary_count     integer := 0;
  v_row               jsonb;
  v_amount            numeric;
  v_uuid_pattern      constant text :=
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_game              public.games%rowtype;
  v_last_reset        integer;
  v_has_events        boolean;
  v_is_import         boolean;
  v_refusal           text;
  v_next_sequence     integer;
  v_game_date         date;
  v_updated_at        timestamptz;
begin
  -- Input --------------------------------------------------------------------
  if p_game_id is null or p_actor is null or nullif(btrim(p_device_id), '') is null
     or p_expected_updated_at is null then
    raise exception 'An import needs a game, an actor, a device and the game''s updated_at.'
      using errcode = '22023', hint = 'invalid_import_input';
  end if;

  if jsonb_typeof(p_events) is distinct from 'array' then
    raise exception 'An import needs its events.'
      using errcode = '22023', hint = 'invalid_import_input';
  end if;

  for v_event in select e.value from jsonb_array_elements(p_events) as e(value) loop
    v_event_type := v_event ->> 'event_type';
    if v_event_type is null
       or v_event_type not in ('game_start', 'imported_game_summary', 'imported_player_line', 'game_end') then
      raise exception 'An import can only write game start, summary, player line and game end events.'
        using errcode = '22023', hint = 'invalid_import_input';
    end if;

    if jsonb_typeof(v_event -> 'inning') is distinct from 'number'
       or jsonb_typeof(v_event -> 'is_top_of_inning') is distinct from 'boolean'
       or jsonb_typeof(coalesce(v_event -> 'payload', '{}'::jsonb)) is distinct from 'object' then
      raise exception 'Each imported event needs an inning, a half and a payload.'
        using errcode = '22023', hint = 'invalid_import_input';
    end if;

    v_inning := (v_event ->> 'inning')::numeric;
    if v_inning <> trunc(v_inning) or v_inning < 1 or v_inning > 99 then
      raise exception 'Each imported event needs an inning from 1 to 99.'
        using errcode = '22023', hint = 'invalid_import_input';
    end if;

    if v_event_type = 'imported_game_summary' then
      v_summary_count := v_summary_count + 1;
    end if;
  end loop;

  if v_summary_count <> 1 then
    raise exception 'An import needs exactly one game summary.'
      using errcode = '22023', hint = 'invalid_import_input';
  end if;

  if p_home_score is null or p_away_score is null
     or p_home_score < 0 or p_home_score > 999 or p_away_score < 0 or p_away_score > 999 then
    raise exception 'Scores must be whole numbers from 0 to 999.'
      using errcode = '22023', hint = 'invalid_import_input';
  end if;

  if jsonb_typeof(v_pitch_counts) is distinct from 'array' then
    raise exception 'Pitch counts must be a list.'
      using errcode = '22023', hint = 'invalid_import_input';
  end if;

  for v_row in select e.value from jsonb_array_elements(v_pitch_counts) as e(value) loop
    if jsonb_typeof(v_row -> 'player_id') is distinct from 'string'
       or jsonb_typeof(v_row -> 'pitch_count') is distinct from 'number' then
      raise exception 'Each pitch count needs a player and a pitch count.'
        using errcode = '22023', hint = 'invalid_import_input';
    end if;
    if (v_row ->> 'player_id') !~ v_uuid_pattern then
      raise exception 'Each pitch count and catcher line needs a player id.'
        using errcode = '22023', hint = 'invalid_import_input';
    end if;
    v_amount := (v_row ->> 'pitch_count')::numeric;
    if v_amount <> trunc(v_amount) or v_amount < 0 or v_amount > 999 then
      raise exception 'Pitch counts must be whole numbers from 0 to 999.'
        using errcode = '22023', hint = 'invalid_import_input';
    end if;
  end loop;

  if exists (
    select 1 from jsonb_array_elements(v_pitch_counts) as e(value)
    group by (e.value ->> 'player_id')::uuid
    having count(*) > 1
  ) then
    raise exception 'A player appears twice in the pitch counts.'
      using errcode = '22023', hint = 'invalid_import_input';
  end if;

  if jsonb_typeof(v_catcher_innings) is distinct from 'array' then
    raise exception 'Catcher innings must be a list.'
      using errcode = '22023', hint = 'invalid_import_input';
  end if;

  for v_row in select e.value from jsonb_array_elements(v_catcher_innings) as e(value) loop
    if jsonb_typeof(v_row -> 'player_id') is distinct from 'string'
       or jsonb_typeof(v_row -> 'outs') is distinct from 'number' then
      raise exception 'Each catcher line needs a player and the outs caught.'
        using errcode = '22023', hint = 'invalid_import_input';
    end if;
    if (v_row ->> 'player_id') !~ v_uuid_pattern then
      raise exception 'Each pitch count and catcher line needs a player id.'
        using errcode = '22023', hint = 'invalid_import_input';
    end if;
    -- innings_caught is at most 99 innings, 297 outs.
    v_amount := (v_row ->> 'outs')::numeric;
    if v_amount <> trunc(v_amount) or v_amount < 0 or v_amount > 297 then
      raise exception 'Outs caught must be whole numbers from 0 to 297.'
        using errcode = '22023', hint = 'invalid_import_input';
    end if;
  end loop;

  if exists (
    select 1 from jsonb_array_elements(v_catcher_innings) as e(value)
    group by (e.value ->> 'player_id')::uuid
    having count(*) > 1
  ) then
    raise exception 'A player appears twice in the catcher innings.'
      using errcode = '22023', hint = 'invalid_import_input';
  end if;

  -- The game, locked -----------------------------------------------------------
  -- The import lock first (plays being written hold it shared), then the row.
  perform pg_advisory_xact_lock(private.game_import_lock_key(p_game_id));

  select g.* into v_game from public.games g where g.id = p_game_id for update;
  if not found then
    raise exception 'Game not found.'
      using errcode = 'P0002', hint = 'game_not_found';
  end if;

  if v_game.updated_at is distinct from p_expected_updated_at then
    raise exception 'This changed since you opened it. Reload and try again.'
      using errcode = 'P0001', hint = 'game_changed';
  end if;

  select max(ge.sequence_number) into v_last_reset
  from public.game_events ge
  where ge.game_id = p_game_id and ge.event_type = 'game_reset';

  v_has_events := exists (
    select 1 from public.game_events ge
    where ge.game_id = p_game_id
      and (v_last_reset is null or ge.sequence_number > v_last_reset)
  );
  v_is_import := private.game_log_is_import(p_game_id);

  -- Same rules, in the same order, as gameImportRefusal (@baseball/shared).
  if v_game.status = 'in_progress' then
    v_refusal := 'This game is in progress. Finish or reset it before importing.';
  elsif v_game.tournament_id is not null then
    v_refusal := 'Tournament games can''t be imported from GameChanger yet.';
  elsif v_game.status = 'cancelled' then
    v_refusal := 'This game was cancelled, so it can''t be imported.';
  elsif v_game.status = 'postponed' then
    v_refusal := 'This game was postponed. Move it to its new date before importing.';
  elsif v_has_events and not v_is_import then
    v_refusal := 'This game has plays scored in DiamondOS, so it can''t be imported.';
  elsif v_game.league_game_id is not null and exists (
    select 1 from public.league_game_manual_results mr where mr.league_game_id = v_game.league_game_id
  ) then
    v_refusal := 'This league game has a hand-entered result. Remove it first.';
  end if;

  if v_refusal is not null then
    raise exception '%', v_refusal
      using errcode = 'P0001', hint = 'game_not_importable';
  end if;

  -- Every pitcher and catcher is a player of the game's team: on its roster
  -- now, or ever (a membership row, active or ended).
  if exists (
    select 1
    from (
      select (e.value ->> 'player_id')::uuid as player_id from jsonb_array_elements(v_pitch_counts) as e(value)
      union
      select (e.value ->> 'player_id')::uuid from jsonb_array_elements(v_catcher_innings) as e(value)
    ) workload
    where not exists (
            select 1 from public.players p
            where p.id = workload.player_id and p.team_id = v_game.team_id
          )
      and not exists (
            select 1 from public.player_team_memberships m
            where m.player_id = workload.player_id and m.team_id = v_game.team_id
          )
  ) then
    raise exception 'Every pitcher and catcher must be a player of this game''s team.'
      using errcode = '22023', hint = 'invalid_import_input';
  end if;

  -- The log --------------------------------------------------------------------
  perform set_config('app.game_import', 'on', true);

  select coalesce(max(ge.sequence_number), 0) + 1 into v_next_sequence
  from public.game_events ge
  where ge.game_id = p_game_id;

  if v_is_import then
    insert into public.game_events (
      id, game_id, sequence_number, event_type, inning, is_top_of_inning,
      payload, occurred_at, created_by, device_id
    ) values (
      gen_random_uuid(), p_game_id, v_next_sequence, 'game_reset', 1, true,
      jsonb_build_object('resetBy', p_actor, 'previousStatus', v_game.status, 'replacedImport', true),
      now(), p_actor, p_device_id
    );
    v_next_sequence := v_next_sequence + 1;
  end if;

  insert into public.game_events (
    id, game_id, sequence_number, event_type, inning, is_top_of_inning,
    payload, occurred_at, created_by, device_id
  )
  select gen_random_uuid(),
         p_game_id,
         v_next_sequence + (e.ord - 1)::integer,
         e.value ->> 'event_type',
         (e.value ->> 'inning')::numeric::smallint,
         (e.value ->> 'is_top_of_inning')::boolean,
         coalesce(e.value -> 'payload', '{}'::jsonb),
         now(),
         p_actor,
         p_device_id
  from jsonb_array_elements(p_events) with ordinality as e(value, ord);

  -- The game row -----------------------------------------------------------------
  update public.games
  set status        = 'completed',
      home_score    = p_home_score,
      away_score    = p_away_score,
      completed_at  = now(),
      started_at    = coalesce(started_at, now()),
      result_source = null,
      updated_at    = now()
  where id = p_game_id
  returning updated_at into v_updated_at;

  -- Workload -----------------------------------------------------------------------
  delete from public.pitch_counts where game_id = p_game_id;
  delete from public.catcher_innings where game_id = p_game_id;

  -- Only the count: the triggers on pitch_counts set the rest it requires.
  v_game_date := private.game_local_day(v_game.scheduled_at, v_game.time_zone);

  insert into public.pitch_counts (game_id, player_id, season_id, game_date, pitch_count)
  select p_game_id, (e.value ->> 'player_id')::uuid, v_game.season_id, v_game_date,
         (e.value ->> 'pitch_count')::numeric::smallint
  from jsonb_array_elements(v_pitch_counts) as e(value);

  insert into public.catcher_innings (game_id, player_id, season_id, game_date, innings_caught)
  select p_game_id, (e.value ->> 'player_id')::uuid, v_game.season_id, v_game_date,
         (e.value ->> 'outs')::numeric / 3
  from jsonb_array_elements(v_catcher_innings) as e(value);

  perform set_config('app.game_import', coalesce(v_prior_import_flag, ''), true);

  return v_updated_at;
end;
$$;

-- 3) Games already imported -----------------------------------------------------------
-- The import's imported_player_line events hold each player's pitches and the
-- outs they caught, so the missing rows come from there. Adds a row only where
-- a player has none for the game, in the bounds import_game_box_score takes;
-- never changes a stored one.
--
-- Locks as backfill_pitch_counts does: the game rows for key share, then the
-- pitch_counts lock (that order: private.lock_pitch_counts), then reads. Key
-- share keeps an import or a removal out but never waits for, or blocks, an
-- ordinary update of games: a season taking in its games updates many in no
-- set order, and for share could deadlock with it. An edit meanwhile is
-- settled by the lock instead (private.move_catcher_innings_with_game).
create or replace function public.backfill_imported_workload()
returns table (
  game_id        uuid,
  player_id      uuid,
  pitch_count    int,
  innings_caught numeric
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  perform 1 from public.games g
  where private.game_log_is_import(g.id)
  order by g.id
  for key share;
  perform private.lock_pitch_counts();

  return query
    with imported_lines as (
      select g.id as game_id,
             p.id as player_id,
             g.season_id,
             private.game_local_day(g.scheduled_at, g.time_zone) as game_date,
             case when jsonb_typeof(ge.payload #> '{pitching,pitches}') = 'number'
                  then (ge.payload #>> '{pitching,pitches}')::numeric end as pitches,
             case when jsonb_typeof(ge.payload #> '{fielding,outsByPosition,C}') = 'number'
                  then (ge.payload #>> '{fielding,outsByPosition,C}')::numeric end as outs_caught
      from public.games g
      join public.game_events ge on ge.game_id = g.id and ge.event_type = 'imported_player_line'
      join public.players p on p.id::text = lower(ge.payload ->> 'playerId')
      where private.game_log_is_import(g.id)
        and ge.sequence_number > coalesce((
          select max(reset.sequence_number) from public.game_events reset
          where reset.game_id = g.id and reset.event_type = 'game_reset'
        ), -1)
    ),
    added_pitches as (
      insert into public.pitch_counts as pc (game_id, player_id, season_id, game_date, pitch_count)
      select l.game_id, l.player_id, l.season_id, l.game_date, l.pitches::smallint
      from imported_lines l
      where l.pitches between 1 and 999
      on conflict (game_id, player_id) do nothing
      returning pc.game_id, pc.player_id, pc.pitch_count
    ),
    added_innings as (
      insert into public.catcher_innings as ci (game_id, player_id, season_id, game_date, innings_caught)
      select l.game_id, l.player_id, l.season_id, l.game_date, l.outs_caught / 3
      from imported_lines l
      where l.outs_caught between 1 and 297
      on conflict (game_id, player_id) do nothing
      returning ci.game_id, ci.player_id, ci.innings_caught
    )
    select coalesce(ap.game_id, ai.game_id),
           coalesce(ap.player_id, ai.player_id),
           ap.pitch_count::int,
           ai.innings_caught
    from added_pitches ap
    full join added_innings ai on ai.game_id = ap.game_id and ai.player_id = ap.player_id;
end;
$$;

comment on function public.backfill_imported_workload() is
  'Adds the pitch counts and catcher innings GameChanger imports hold in their events but never stored (games with no season), and answers the rows added. Repeatable; never changes a stored row. Service role only.';

revoke all on function public.backfill_imported_workload() from public, anon, authenticated;
grant execute on function public.backfill_imported_workload() to service_role;
