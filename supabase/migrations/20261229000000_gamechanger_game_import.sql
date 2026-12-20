-- GameChanger game import: one game's box score appended to its own
-- game_events log as summary events (game_start, one imported_game_summary,
-- an imported_player_line per player, game_end), plus a guard that keeps
-- phones from writing plays into a game whose log is an import.
--
-- A game's effective log is its events after its last game_reset (replays
-- ignore everything before it). The log "is an import" when its effective
-- log holds an imported_game_summary.
--
-- Callers (service role only): import_game_box_score and remove_game_import,
-- called by the web's GameChanger import services after they authorize the
-- coach. HINTs:
--   game_changed         the game row changed since the caller read it
--   game_not_importable  in progress, a tournament game, plays scored in
--                        DiamondOS, or a league game with a hand-entered
--                        result (messages match gameImportRefusal in
--                        @baseball/shared)
--   game_not_imported    remove on a game whose log is not an import
--   game_not_found       no such game
--   invalid_import_input malformed arguments (22023)
--   game_imported        the guard: a play written into an imported game
--                        (P0001; isGameImportedRejection in @baseball/shared)
--   imported_event_not_allowed
--                        the guard: an imported_game_summary or
--                        imported_player_line written by anything but
--                        import_game_box_score (P0001)

-- 1) Is the effective log an import? ------------------------------------------
-- Partial index: the guard asks this on every game_events insert, so finding a
-- game's resets and summaries must not scan its whole log.
create index if not exists game_events_reset_import_idx
  on public.game_events (game_id, sequence_number)
  where event_type in ('game_reset', 'imported_game_summary');

create or replace function private.game_log_is_import(p_game_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.game_events import_summary
    where import_summary.game_id = p_game_id
      and import_summary.event_type = 'imported_game_summary'
      and not exists (
        select 1
        from public.game_events later_reset
        where later_reset.game_id = p_game_id
          and later_reset.event_type = 'game_reset'
          and later_reset.sequence_number > import_summary.sequence_number
      )
  );
$$;

comment on function private.game_log_is_import(uuid) is
  'True when the game''s effective log (after its last game_reset) holds an imported_game_summary. Service role only.';

revoke all on function private.game_log_is_import(uuid) from public, anon, authenticated;
grant execute on function private.game_log_is_import(uuid) to service_role;

-- The advisory lock key an import of one game holds (see the guard).
create or replace function private.game_import_lock_key(p_game_id uuid)
returns bigint
language sql
immutable
set search_path = public
as $$
  select hashtextextended('game_import:' || p_game_id::text, 0);
$$;

comment on function private.game_import_lock_key(uuid) is
  'Advisory lock key for importing one game: import_game_box_score holds it exclusively, the game_events guard tries it shared.';

revoke all on function private.game_import_lock_key(uuid) from public, anon, authenticated;
grant execute on function private.game_import_lock_key(uuid) to service_role;

-- 2) The guard ----------------------------------------------------------------
-- Refuses any event but game_reset into a game whose effective log is an
-- import. A BEFORE trigger, so it answers before the unique
-- (game_id, sequence_number) check: a phone's colliding sequence number gets
-- this refusal, not a duplicate key. Mobile holds the refused plays and
-- retries them every sync. Once the import is removed (a game_reset) the
-- guard lets them through, but their sequence numbers are usually taken by
-- the import's events or the removal's reset: the first retry fails on the
-- unique key (23505), the phone renumbers them past the server's last
-- sequence number (the removal reset), and the next sync uploads them.
--
-- Also refuses imported_game_summary and imported_player_line from anyone
-- but the import function (HINT imported_event_not_allowed): RLS lets a
-- team's scorers insert events, and either type written by hand would make
-- a log read as an import or credit stats no import wrote.
--
-- Let through:
--   * app.game_import = 'on': the import function's own writes. It is
--     transaction-local and put back before the function returns, so it never
--     covers a later statement; an error reverts it with the (sub)transaction.
--   * game_reset: removing or replacing an import, or a coach's reset.
--   * an id already in the log: a phone re-sending an event it synced before
--     adds no play; its ON CONFLICT (id) DO NOTHING drops it (and without
--     one, the primary key refuses it).
--
-- A play racing an import: the import takes the game's import lock
-- (game_import_lock_key) exclusively, as its first step, and holds it for its
-- whole transaction; every other insert tries it shared without waiting.
-- While an import holds the lock, or is waiting for it, every new play for
-- that game (other than the exceptions above) is refused with game_imported,
-- even if the import is then itself refused (a stale updated_at, a game that
-- can't take an import, bad input) or fails. The phone holds such plays and
-- retries them each sync, so they upload once no import is running and the
-- log isn't one; a web scorer sees the refusal and records the play again.
-- A play that already holds the shared lock makes the import wait, then find
-- the play and refuse. Never waiting here means the guard can't deadlock with
-- the row locks other game_events triggers and the game-start functions take.
--
-- The try-lock and the import check are separate statements on purpose. In
-- READ COMMITTED each statement of this (volatile) function takes a new
-- snapshot, and game_log_is_import, being stable, reads its caller's. Were
-- both in one expression, the check would read the snapshot taken before the
-- try-lock, which can predate an import that committed (releasing the lock)
-- just before the try-lock was granted: the play would then slip into a
-- freshly imported log. As a second statement, the check reads a snapshot
-- taken after the lock was granted, so it sees any import that held the lock
-- before.
create or replace function private.guard_imported_game_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if current_setting('app.game_import', true) is not distinct from 'on' then
    return new;
  end if;

  if new.event_type = 'game_reset' then
    return new;
  end if;

  if exists (select 1 from public.game_events ge where ge.id = new.id) then
    return new;
  end if;

  if new.event_type in ('imported_game_summary', 'imported_player_line') then
    raise exception 'Only a GameChanger import can write these events.'
      using errcode = 'P0001', hint = 'imported_event_not_allowed';
  end if;

  -- Two statements, not one expression: see the note above.
  if not pg_try_advisory_xact_lock_shared(private.game_import_lock_key(new.game_id)) then
    raise exception 'This game was imported from GameChanger.'
      using errcode = 'P0001', hint = 'game_imported';
  end if;

  if private.game_log_is_import(new.game_id) then
    raise exception 'This game was imported from GameChanger.'
      using errcode = 'P0001', hint = 'game_imported';
  end if;

  return new;
end;
$$;

comment on function private.guard_imported_game_events() is
  'BEFORE INSERT guard on game_events: refuses events other than game_reset into a game whose effective log is an import (P0001 HINT game_imported), and imported_game_summary / imported_player_line from anything but the import (P0001 HINT imported_event_not_allowed), except the import''s own writes (app.game_import = on) and ids already in the log.';

revoke all on function private.guard_imported_game_events() from public, anon, authenticated;
grant execute on function private.guard_imported_game_events() to service_role;

drop trigger if exists game_events_guard_imported on public.game_events;

create trigger game_events_guard_imported
  before insert on public.game_events
  for each row execute function private.guard_imported_game_events();

-- 3) Importing ------------------------------------------------------------------
-- p_events: [{ event_type, inning, is_top_of_inning, payload }] in log order;
--   only game_start, imported_game_summary (exactly one),
--   imported_player_line and game_end.
-- p_pitch_counts: [{ player_id, pitch_count, required_rest_days?, can_pitch_next_day? }]
--   (the rest fields the Stats page's rest status reads; absent or null = null)
-- p_catcher_innings: [{ player_id, outs }]
-- Each player appears at most once per list and must be a player of the
-- game's team (players.team_id, or any player_team_memberships row for it).
-- Under the game row's lock: refuses a stale p_expected_updated_at and a game
-- that can't take an import; appends a game_reset first when the log already
-- is an import (the new import replaces it); appends the events after the
-- log's last sequence number; completes the game with the scores; replaces
-- the game's pitch_counts and catcher_innings (saved only when the game has
-- a season, since both need one), dated on the game's local day. Returns the
-- game's new updated_at.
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
    -- Optional rest fields: absent or null, else a whole number / a boolean.
    if coalesce(jsonb_typeof(v_row -> 'required_rest_days'), 'null') not in ('null', 'number')
       or coalesce(jsonb_typeof(v_row -> 'can_pitch_next_day'), 'null') not in ('null', 'boolean') then
      raise exception 'Rest days must be a whole number and pitching tomorrow a yes or no.'
        using errcode = '22023', hint = 'invalid_import_input';
    end if;
    if jsonb_typeof(v_row -> 'required_rest_days') = 'number' then
      v_amount := (v_row ->> 'required_rest_days')::numeric;
      if v_amount <> trunc(v_amount) or v_amount < 0 or v_amount > 365 then
        raise exception 'Rest days must be whole numbers from 0 to 365.'
          using errcode = '22023', hint = 'invalid_import_input';
      end if;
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

  if v_game.season_id is not null then
    -- The game's local day; an unknown zone name reads as UTC, as
    -- recompute_catcher_innings_for_game does.
    v_game_date := (v_game.scheduled_at at time zone coalesce(
      (select tz.name from pg_catalog.pg_timezone_names tz where tz.name = v_game.time_zone),
      'UTC'
    ))::date;

    insert into public.pitch_counts (
      game_id, player_id, season_id, game_date, pitch_count, required_rest_days, can_pitch_next_day
    )
    select p_game_id, (e.value ->> 'player_id')::uuid, v_game.season_id, v_game_date,
           (e.value ->> 'pitch_count')::numeric::smallint,
           case when jsonb_typeof(e.value -> 'required_rest_days') = 'number'
                then (e.value ->> 'required_rest_days')::numeric::smallint end,
           case when jsonb_typeof(e.value -> 'can_pitch_next_day') = 'boolean'
                then (e.value ->> 'can_pitch_next_day')::boolean end
    from jsonb_array_elements(v_pitch_counts) as e(value);

    insert into public.catcher_innings (game_id, player_id, season_id, game_date, innings_caught)
    select p_game_id, (e.value ->> 'player_id')::uuid, v_game.season_id, v_game_date,
           (e.value ->> 'outs')::numeric / 3
    from jsonb_array_elements(v_catcher_innings) as e(value);
  end if;

  perform set_config('app.game_import', coalesce(v_prior_import_flag, ''), true);

  return v_updated_at;
end;
$$;

comment on function public.import_game_box_score(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb) is
  'Imports one GameChanger box score into a game''s log (replacing an earlier import), completes the game and replaces its pitch counts and catcher innings. HINTs: game_changed, game_not_importable, game_not_found, invalid_import_input (also a repeated player, a bad player id, or a player not of the game''s team). Service role only.';

revoke all on function public.import_game_box_score(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.import_game_box_score(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb)
  to service_role;

-- 4) Removing ----------------------------------------------------------------------
-- Appends a game_reset marked removedImport, puts the row back to scheduled as
-- resetGame does, and deletes the game's pitch_counts and catcher_innings.
-- Plays a phone held while the game was imported upload once the phone has
-- renumbered them past this reset: their old sequence numbers are taken, so
-- the first retry fails with 23505 and the next sync uploads them (see the
-- guard).
create or replace function public.remove_game_import(
  p_game_id uuid,
  p_actor uuid,
  p_device_id text,
  p_expected_updated_at timestamptz
)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game          public.games%rowtype;
  v_next_sequence integer;
  v_updated_at    timestamptz;
begin
  if p_game_id is null or p_actor is null or nullif(btrim(p_device_id), '') is null
     or p_expected_updated_at is null then
    raise exception 'Removing an import needs a game, an actor, a device and the game''s updated_at.'
      using errcode = '22023', hint = 'invalid_import_input';
  end if;

  select g.* into v_game from public.games g where g.id = p_game_id for update;
  if not found then
    raise exception 'Game not found.'
      using errcode = 'P0002', hint = 'game_not_found';
  end if;

  if v_game.updated_at is distinct from p_expected_updated_at then
    raise exception 'This changed since you opened it. Reload and try again.'
      using errcode = 'P0001', hint = 'game_changed';
  end if;

  if not private.game_log_is_import(p_game_id) then
    raise exception 'This game has no GameChanger import.'
      using errcode = 'P0001', hint = 'game_not_imported';
  end if;

  select coalesce(max(ge.sequence_number), 0) + 1 into v_next_sequence
  from public.game_events ge
  where ge.game_id = p_game_id;

  insert into public.game_events (
    id, game_id, sequence_number, event_type, inning, is_top_of_inning,
    payload, occurred_at, created_by, device_id
  ) values (
    gen_random_uuid(), p_game_id, v_next_sequence, 'game_reset', 1, true,
    jsonb_build_object('resetBy', p_actor, 'previousStatus', v_game.status, 'removedImport', true),
    now(), p_actor, p_device_id
  );

  update public.games
  set status           = 'scheduled',
      home_score       = 0,
      away_score       = 0,
      current_inning   = 1,
      is_top_of_inning = true,
      outs             = 0,
      started_at       = null,
      completed_at     = null,
      updated_at       = now()
  where id = p_game_id
  returning updated_at into v_updated_at;

  delete from public.pitch_counts where game_id = p_game_id;
  delete from public.catcher_innings where game_id = p_game_id;

  return v_updated_at;
end;
$$;

comment on function public.remove_game_import(uuid, uuid, text, timestamptz) is
  'Removes a game''s GameChanger import: appends a game_reset (removedImport), resets the game row to scheduled and deletes its pitch counts and catcher innings. HINTs: game_changed, game_not_imported, game_not_found, invalid_import_input. Service role only.';

revoke all on function public.remove_game_import(uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.remove_game_import(uuid, uuid, text, timestamptz) to service_role;
