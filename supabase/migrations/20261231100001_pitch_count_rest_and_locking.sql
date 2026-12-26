-- Pitch counts, review fixes to 20261231100000 (already applied, so a new file).
--
--   * Rest follows the day's total whoever writes the count. An import, its
--     replacement or its removal used to leave the pitcher's other games that
--     day on their old rest, and stored its own rest from the wrong season's
--     rule or one that took effect after the game.
--   * Every write to pitch_counts is serialized by one lock. A recount could
--     read a game's old date, lose the race with a schedule edit and put the
--     count back on the old day; and a backfill, holding a lock per game and
--     pitcher, could deadlock with a finalize.
--
-- Apply after 20261231100000 and before the web code that stops sending rest
-- with an import. 20261231100002 (the trigger) still goes last.

-- 1) One writer at a time ------------------------------------------------------------
-- One lock for the table, not one per game or pitcher: a write is a few
-- milliseconds, and a pitcher's day spans games, so finer locks need an order
-- that imports, schedule edits and recounts can't all follow. Scoring never
-- waits on it: recounts run apart from the insert of a play.
--
-- Order: a games row first, then this lock. It is taken before any row of
-- pitch_counts is touched, by the trigger below for a writer that doesn't
-- take it itself. A caller that decides from what it reads must take it in
-- a statement of its own first: a statement's snapshot is older than a lock
-- its own trigger waits for.
create or replace function private.lock_pitch_counts()
returns void
language sql
volatile
set search_path = public
as $$
  select pg_advisory_xact_lock(hashtextextended('pitch_counts', 0));
$$;

comment on function private.lock_pitch_counts() is
  'Transaction-level lock every write to pitch_counts holds. Take it after any games row lock.';

create or replace function private.lock_pitch_counts_before_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform private.lock_pitch_counts();
  return null;
end;
$$;

drop trigger if exists pitch_counts_lock on public.pitch_counts;
create trigger pitch_counts_lock
  before insert or update or delete on public.pitch_counts
  for each statement
  execute function private.lock_pitch_counts_before_write();

-- 2) Rest follows the day --------------------------------------------------------------
-- Each game under its own rule: its team's, for its season, on that day. An
-- imported game's rest is set too (its pitch count stays as imported): 40 and
-- 43 pitches in two games owe what 83 owes, however each was entered.
create or replace function private.refresh_rest_for_day(p_player_id uuid, p_day date)
returns void
language sql
volatile
security definer
set search_path = public
as $$
  update public.pitch_counts pc
  set required_rest_days = owed.rest,
      can_pitch_next_day = (owed.rest = 0),
      updated_at = now()
  from (
    select day_row.id,
           case when r.id is not null
                then private.rest_days_for(
                  (sum(day_row.pitch_count) over ())::int, r.rest_day_thresholds) end as rest
    from public.pitch_counts day_row
    join public.games g on g.id = day_row.game_id
    left join public.pitch_compliance_rules r
      on r.id = private.pitch_rule_for(p_player_id, g.team_id, g.season_id, p_day)
    where day_row.player_id = p_player_id and day_row.game_date = p_day
  ) owed
  where pc.id = owed.id
    and (pc.required_rest_days, pc.can_pitch_next_day) is distinct from (owed.rest, owed.rest = 0);
$$;

-- Its own update changes only the rest, so the update it fires stops there.
create or replace function private.refresh_rest_after_count_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changed record;
begin
  if tg_op = 'INSERT' then
    for v_changed in
      select distinct n.player_id, n.game_date from new_rows n
    loop
      perform private.refresh_rest_for_day(v_changed.player_id, v_changed.game_date);
    end loop;
  elsif tg_op = 'DELETE' then
    for v_changed in
      select distinct o.player_id, o.game_date from old_rows o
    loop
      perform private.refresh_rest_for_day(v_changed.player_id, v_changed.game_date);
    end loop;
  else
    for v_changed in
      with counted as (
        select o.player_id as old_player, o.game_date as old_day,
               n.player_id as new_player, n.game_date as new_day
        from old_rows o
        join new_rows n on n.id = o.id
        where (o.player_id, o.game_date, o.season_id, o.pitch_count)
          is distinct from (n.player_id, n.game_date, n.season_id, n.pitch_count)
      )
      select c.old_player as player_id, c.old_day as game_date from counted c
      union
      select c.new_player, c.new_day from counted c
    loop
      perform private.refresh_rest_for_day(v_changed.player_id, v_changed.game_date);
    end loop;
  end if;
  return null;
end;
$$;

drop trigger if exists pitch_counts_rest_after_insert on public.pitch_counts;
create trigger pitch_counts_rest_after_insert
  after insert on public.pitch_counts
  referencing new table as new_rows
  for each statement
  execute function private.refresh_rest_after_count_change();

drop trigger if exists pitch_counts_rest_after_update on public.pitch_counts;
create trigger pitch_counts_rest_after_update
  after update on public.pitch_counts
  referencing old table as old_rows new table as new_rows
  for each statement
  execute function private.refresh_rest_after_count_change();

drop trigger if exists pitch_counts_rest_after_delete on public.pitch_counts;
create trigger pitch_counts_rest_after_delete
  after delete on public.pitch_counts
  referencing old table as old_rows
  for each statement
  execute function private.refresh_rest_after_count_change();

-- 3) Recounting --------------------------------------------------------------------------
-- As before, under the one lock. The game row is held FOR KEY SHARE first (it
-- can't be deleted meanwhile, nor imported into, which holds it FOR UPDATE)
-- and read again once the lock is held, so a schedule edit that got there
-- first is seen; one that comes later waits, then moves the new rows.
create or replace function public.recount_pitch_counts(p_game_id uuid)
returns table (
  player_id            uuid,
  pitch_count          int,
  pitches_on_day       int,
  pitches_7d           int,
  required_rest_days   int,
  max_pitches_per_day  int,
  max_pitches_per_week int
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_game      public.games%rowtype;
  v_date      date;
  v_pitchers  uuid[];
  v_counts    int[];
  v_pitcher   uuid;
  v_rule      public.pitch_compliance_rules%rowtype;
  v_day_total int;
begin
  perform 1 from public.games g where g.id = p_game_id for key share;
  if not found then
    return;
  end if;
  perform private.lock_pitch_counts();

  select g.* into v_game from public.games g where g.id = p_game_id;
  if private.game_log_is_import(p_game_id) then
    return;
  end if;
  v_date := private.game_local_day(v_game.scheduled_at, v_game.time_zone);

  select coalesce(array_agg(t.player_id order by t.player_id), '{}'),
         coalesce(array_agg(t.pitch_count order by t.player_id), '{}')
    into v_pitchers, v_counts
  from private.live_pitch_totals(p_game_id) t;

  -- A pitcher whose pitches here were all taken back.
  delete from public.pitch_counts pc
  where pc.game_id = p_game_id and pc.player_id <> all (v_pitchers);

  insert into public.pitch_counts as pc (game_id, player_id, season_id, game_date, pitch_count)
  select p_game_id, counted.id, v_game.season_id, v_date, counted.pitches::smallint
  from unnest(v_pitchers, v_counts) as counted(id, pitches)
  on conflict (game_id, player_id) do update
    set season_id = excluded.season_id,
        game_date = excluded.game_date,
        pitch_count = excluded.pitch_count,
        updated_at = now()
    where (pc.season_id, pc.game_date, pc.pitch_count)
      is distinct from (excluded.season_id, excluded.game_date, excluded.pitch_count);

  foreach v_pitcher in array v_pitchers loop
    -- The triggers settled any changed count; this settles a changed rule.
    perform private.refresh_rest_for_day(v_pitcher, v_date);

    select coalesce(sum(pc.pitch_count), 0)::int into v_day_total
    from public.pitch_counts pc
    where pc.player_id = v_pitcher and pc.game_date = v_date;

    select r.* into v_rule
    from public.pitch_compliance_rules r
    where r.id = private.pitch_rule_for(v_pitcher, v_game.team_id, v_game.season_id, v_date);

    player_id := v_pitcher;
    pitch_count := v_counts[array_position(v_pitchers, v_pitcher)];
    pitches_on_day := v_day_total;
    pitches_7d := (
      select sum(pc.pitch_count)::int from public.pitch_counts pc
      where pc.player_id = v_pitcher and pc.game_date between v_date - 6 and v_date
    );
    required_rest_days := case when v_rule.id is not null
      then private.rest_days_for(v_day_total, v_rule.rest_day_thresholds) end;
    max_pitches_per_day := v_rule.max_pitches_per_day;
    max_pitches_per_week := v_rule.max_pitches_per_week;
    return next;
  end loop;
end;
$$;

-- 4) A game's date or season edited after it was pitched ------------------------------------
-- The triggers above settle the rest of both days. A game nobody has pitched
-- in has nothing to move or race with, so its edits take no lock.
create or replace function private.move_pitch_counts_with_game()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.pitch_counts pc where pc.game_id = new.id)
     and not exists (select 1 from public.game_events ge
                     where ge.game_id = new.id and ge.event_type = 'pitch_thrown') then
    return null;
  end if;

  perform private.lock_pitch_counts();
  update public.pitch_counts pc
  set season_id = new.season_id,
      game_date = private.game_local_day(new.scheduled_at, new.time_zone),
      updated_at = now()
  where pc.game_id = new.id;
  return null;
end;
$$;

-- 5) Past games ---------------------------------------------------------------------------
-- Holds every game row it will recount, then the lock, for the whole run: a
-- finalize or a pitch's recount waits for it instead of deadlocking with it.
create or replace function public.backfill_pitch_counts()
returns table (
  game_id            uuid,
  player_id          uuid,
  old_pitch_count    int,
  new_pitch_count    int,
  required_rest_days int
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_before jsonb;
  v_game_id uuid;
  v_day record;
begin
  perform 1 from public.games g
  where exists (select 1 from public.game_events ge where ge.game_id = g.id and ge.event_type = 'pitch_thrown')
     or exists (select 1 from public.pitch_counts pc where pc.game_id = g.id)
  order by g.id
  for key share;
  perform private.lock_pitch_counts();

  select coalesce(jsonb_agg(to_jsonb(pc)), '[]'::jsonb) into v_before from public.pitch_counts pc;

  for v_game_id in
    select g.id from public.games g
    where exists (select 1 from public.game_events ge where ge.game_id = g.id and ge.event_type = 'pitch_thrown')
       or exists (select 1 from public.pitch_counts pc where pc.game_id = g.id)
    order by g.scheduled_at, g.id
  loop
    perform public.recount_pitch_counts(v_game_id);
  end loop;

  -- Imported games keep their pitch counts, but those saved before the
  -- triggers above hold the rest of one game, not of the day.
  for v_day in
    select distinct pc.player_id, pc.game_date from public.pitch_counts pc
  loop
    perform private.refresh_rest_for_day(v_day.player_id, v_day.game_date);
  end loop;

  return query
    select coalesce(now_row.game_id, was.game_id),
           coalesce(now_row.player_id, was.player_id),
           was.pitch_count::int,
           now_row.pitch_count::int,
           now_row.required_rest_days::int
    from public.pitch_counts now_row
    full join jsonb_populate_recordset(null::public.pitch_counts, v_before) was
      on was.game_id = now_row.game_id and was.player_id = now_row.player_id
    where (was.pitch_count, was.game_date, was.season_id, was.required_rest_days)
      is distinct from (now_row.pitch_count, now_row.game_date, now_row.season_id, now_row.required_rest_days);
end;
$$;

comment on function public.backfill_pitch_counts() is
  'Recounts pitch_counts for every live-scored game (recount_pitch_counts) and answers the rows that changed. Repeatable; sends no alerts; never changes an imported pitch count. Service role only.';
comment on function public.resolve_team_compliance_rule(uuid, date) is
  'The rule a team plays under when no pitcher is named (the bullpen planner): zero or one row. Service role only.';

revoke all on function private.lock_pitch_counts() from public, anon, authenticated;
revoke all on function private.lock_pitch_counts_before_write() from public, anon, authenticated;
revoke all on function private.refresh_rest_after_count_change() from public, anon, authenticated;
