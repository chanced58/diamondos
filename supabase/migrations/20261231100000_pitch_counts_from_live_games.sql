-- Pitch counts for games scored live, computed in one place.
--
-- pitch_counts was meant to be kept by the pitch-count-calculator edge
-- function, but its trigger has always been off because the numbers would
-- have been wrong:
--   * undone, voided and reset pitches still counted;
--   * a game with no season could not store a count (season_id was NOT NULL);
--   * required_rest_days / can_pitch_next_day were never written, and null
--     reads as "eligible";
--   * no rule resolved for a team that had not set one, so no alert could
--     fire, and where several system presets matched, one was picked at random;
--   * a doubleheader was judged one game at a time, and gave the rolling
--     7-day view two rows for the day.
--
-- Now recount_pitch_counts(game) derives a game's counts from its effective
-- event log and writes them with the rest they require. The edge function
-- (per play), the web's finalize (per game) and backfill_pitch_counts() (all
-- past games) all call it, so they can't disagree.
--
-- Imported games (GameChanger) keep the counts their import wrote: a game
-- whose effective log is an import is never recounted.
--
-- This migration does not turn the trigger on. Order: this file, deploy the
-- edge function and the web, select * from backfill_pitch_counts(), then
-- 20261231100001.

-- 1) A game without a season still has pitchers who need rest ------------------
alter table public.pitch_counts alter column season_id drop not null;

comment on column public.pitch_counts.season_id is
  'The game''s season; null when the game has none.';
comment on column public.pitch_counts.required_rest_days is
  'Rest the day''s total (every game that day) requires under the pitcher''s rule; null when no rule applies.';

-- 2) Rolling 7 days: per pitcher -------------------------------------------------
-- Partitioned by season before, so a week spanning two seasons, or a game
-- with a season and one without, was split and under-reported.
create or replace view public.v_pitcher_rolling_7d
  with (security_invoker = true) as
select
  pc.player_id,
  pc.season_id,
  pc.game_date,
  sum(pc.pitch_count) over (
    partition by pc.player_id
    order by pc.game_date
    range between interval '6 days' preceding and current row
  )::int as pitches_7d,
  count(*) over (
    partition by pc.player_id
    order by pc.game_date
    range between interval '6 days' preceding and current row
  )::int as games_7d
from public.pitch_counts pc;

-- 3) Which rule applies ------------------------------------------------------------
-- Player override, then the team's own rule, the season's rule, the league's
-- default (the strictest, for a team in several leagues), then the system
-- preset for the team's level. Adult recreation and pro teams have no preset:
-- pitch limits protect growing arms, so an adult league opts in by choosing a
-- default ruleset in its scoring settings. p_player_id null answers for the
-- team as a whole; p_season_id null means the team's active season.
create or replace function private.pitch_rule_for(
  p_player_id uuid,
  p_team_id   uuid,
  p_season_id uuid,
  p_on        date
)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rule_id uuid;
  v_age     int;
  v_level   text;
begin
  select o.compliance_rule_id into v_rule_id
  from public.player_compliance_rule_overrides o
  where o.player_id = p_player_id;
  if v_rule_id is not null then
    return v_rule_id;
  end if;

  select date_part('year', age(p_on, p.date_of_birth))::int into v_age
  from public.players p
  where p.id = p_player_id;

  -- A rule with an age range needs a known birthdate inside it.
  select r.id into v_rule_id
  from public.pitch_compliance_rules r
  where r.team_id = p_team_id
    and r.is_active
    and (r.age_min is null or coalesce(v_age >= r.age_min, false))
    and (r.age_max is null or coalesce(v_age <= r.age_max, false))
    and (r.applies_from is null or p_on >= r.applies_from)
    and (r.applies_until is null or p_on <= r.applies_until)
  order by (r.age_max - r.age_min) asc nulls last, r.created_at desc, r.id
  limit 1;
  if v_rule_id is not null then
    return v_rule_id;
  end if;

  select r.id into v_rule_id
  from public.season_compliance_rules sr
  join public.pitch_compliance_rules r on r.id = sr.compliance_rule_id and r.is_active
  where sr.season_id = coalesce(
    p_season_id,
    (select s.id from public.seasons s where s.team_id = p_team_id and s.is_active limit 1)
  );
  if v_rule_id is not null then
    return v_rule_id;
  end if;

  select r.id into v_rule_id
  from public.league_members lm
  join public.leagues l on l.id = lm.league_id
  join public.pitch_compliance_rules r
    on r.id::text = l.scoring_settings -> 'compliance' ->> 'defaultPitchRuleId'
   and r.is_active
  where lm.team_id = p_team_id
    and lm.is_active
  order by r.max_pitches_per_day, r.id
  limit 1;
  if v_rule_id is not null then
    return v_rule_id;
  end if;

  select t.level into v_level from public.teams t where t.id = p_team_id;

  -- Preset names: 20260220000009 and DEFAULT_COMPLIANCE_RULES in @baseball/shared.
  select r.id into v_rule_id
  from public.pitch_compliance_rules r
  where r.team_id is null
    and r.is_active
    and r.rule_name = case
      when v_level is null or v_level = 'high_school' then 'NFHS (High School)'
      when v_level = 'college' then 'NCAA'
      when v_level in ('youth', 'middle_school') then
        case
          when coalesce(v_age, case v_level when 'youth' then 12 else 13 end) <= 12
            then 'Little League (Ages 11-12)'
          else 'Little League (Ages 13-16)'
        end
    end
  order by r.created_at, r.id
  limit 1;

  return v_rule_id;
end;
$$;

comment on function private.pitch_rule_for(uuid, uuid, uuid, date) is
  'The pitch count rule for a pitcher (or, with no player, a team) on a day: player override, team rule, season rule, league default, then the preset for the team''s level. Null when none applies (adult recreation and pro by default).';

create or replace function public.resolve_compliance_rule_for_player(
  p_player_id uuid,
  p_game_date date default current_date
) returns uuid
  language plpgsql
  stable
  security definer
  set search_path = public
as $$
declare
  v_team_id uuid;
begin
  select p.team_id into v_team_id
    from public.players p
   where p.id = p_player_id;

  if v_team_id is null then
    return null;
  end if;

  -- Service role, or a coach on the player's team.
  if auth.role() <> 'service_role'
     and (auth.uid() is null or not public.is_coach(v_team_id, auth.uid()))
  then
    raise exception 'forbidden: resolve_compliance_rule_for_player requires coach role on team %', v_team_id
      using errcode = '42501';
  end if;

  return private.pitch_rule_for(p_player_id, v_team_id, null, p_game_date);
end;
$$;

comment on function public.resolve_compliance_rule_for_player(uuid, date) is
  'The compliance rule that applies to a player on their current team (private.pitch_rule_for). NULL if none.';

create or replace function public.resolve_team_compliance_rule(
  p_team_id uuid,
  p_on date default current_date
)
returns setof public.pitch_compliance_rules
language sql
stable
security definer
set search_path = public
as $$
  select r.*
  from public.pitch_compliance_rules r
  where r.id = private.pitch_rule_for(null, p_team_id, null, p_on);
$$;

comment on function public.resolve_team_compliance_rule(uuid, date) is
  'The rule a team plays under when no pitcher is named (the bullpen planner, a GameChanger import): zero or one row. Service role only.';

revoke all on function public.resolve_team_compliance_rule(uuid, date) from public, anon, authenticated;
grant execute on function public.resolve_team_compliance_rule(uuid, date) to service_role;

-- 4) Counting ------------------------------------------------------------------------
-- The game's day in its own zone, as the import and gameLocalDate compute it.
-- An unknown zone reads as UTC. (No lookup in pg_timezone_names: it reads the
-- whole zone directory, too slow to do on every pitch.)
create or replace function private.game_local_day(p_scheduled_at timestamptz, p_time_zone text)
returns date
language plpgsql
stable
set search_path = public
as $$
begin
  return (p_scheduled_at at time zone coalesce(p_time_zone, 'UTC'))::date;
exception when invalid_parameter_value then
  return (p_scheduled_at at time zone 'UTC')::date;
end;
$$;

-- getRequiredRestDays (@baseball/shared): the rest of the highest threshold reached.
create or replace function private.rest_days_for(p_pitches int, p_thresholds jsonb)
returns smallint
language sql
immutable
set search_path = public
as $$
  select coalesce((
    select t.value::smallint
    from jsonb_each_text(p_thresholds) as t(key, value)
    where t.key::int <= p_pitches
    order by t.key::int desc
    limit 1
  ), 0::smallint);
$$;

-- Our pitchers' pitches in the game's effective log, as filterResetAndReverted
-- (@baseball/shared) reads it: only plays after the last game_reset, less
-- those trimmed by a later pitch_reverted or removed by a later event_voided
-- (found by id, else by sequence number). Pitches by the other team carry
-- opponentPitcherId and are not counted.
create or replace function private.live_pitch_totals(p_game_id uuid)
returns table (player_id uuid, pitch_count int)
language sql
stable
security definer
set search_path = public
as $$
  with log as (
    select ge.id, ge.sequence_number, ge.event_type, ge.payload
    from public.game_events ge
    where ge.game_id = p_game_id
      and ge.event_type in ('pitch_thrown', 'pitch_reverted', 'event_voided')
      and ge.sequence_number > coalesce((
        select max(reset.sequence_number)
        from public.game_events reset
        where reset.game_id = p_game_id and reset.event_type = 'game_reset'
      ), -1)
  ),
  pitches as (
    select l.id, l.sequence_number,
           case when l.payload ->> 'pitcherId' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
                then (l.payload ->> 'pitcherId')::uuid end as pitcher_id
    from log l
    where l.event_type = 'pitch_thrown'
  ),
  reverts as (
    select l.sequence_number,
           (l.payload ->> 'revertToSequenceNumber')::numeric as keep_until
    from log l
    where l.event_type = 'pitch_reverted'
      and jsonb_typeof(l.payload -> 'revertToSequenceNumber') = 'number'
  ),
  voids as (
    select l.sequence_number,
           target.id as target_id,
           case when target.id is null and jsonb_typeof(l.payload -> 'voidedSequenceNumber') = 'number'
                then (l.payload ->> 'voidedSequenceNumber')::numeric end as target_sequence
    from log l
    left join public.game_events target
      on target.game_id = p_game_id and target.id::text = l.payload ->> 'voidedEventId'
    where l.event_type = 'event_voided'
  )
  select pl.id, count(*)::int
  from pitches t
  join public.players pl on pl.id = t.pitcher_id
  where not exists (
          select 1 from reverts r
          where r.sequence_number > t.sequence_number and t.sequence_number > r.keep_until
        )
    and not exists (
          select 1 from voids v
          where v.sequence_number > t.sequence_number
            and (v.target_id = t.id or v.target_sequence = t.sequence_number)
        )
  group by pl.id;
$$;

comment on function private.live_pitch_totals(uuid) is
  'Pitches per pitcher of the game''s own team in its effective log (after the last reset, corrections applied).';

-- Sets the rest a pitcher owes for one day on every live game they pitched that
-- day, from the day's total, each under its own game's rule. An imported
-- game's row counts toward the total but is never written.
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
    and (pc.required_rest_days, pc.can_pitch_next_day) is distinct from (owed.rest, owed.rest = 0)
    and not private.game_log_is_import(pc.game_id);
$$;

-- Rewrites one game's pitch_counts from its log and answers one row per
-- pitcher in it, with what an alert needs. Safe to repeat. Does nothing (no
-- rows) for a game that is gone or whose log is a GameChanger import.
--
-- Concurrent calls (a pitch, a finalize) are serialized per game, then per
-- pitcher (sorted, so two games can't deadlock), and count only after taking
-- the locks: the last call to run always sees every committed pitch. The
-- import lock is held shared, so an import can't land in the middle.
--
-- Rest is set on all of the pitcher's live games that day, so a doubleheader's
-- first game follows the second.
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
  v_affected  uuid[];
  v_pitcher   uuid;
  v_rule      public.pitch_compliance_rules%rowtype;
  v_day_total int;
begin
  perform pg_advisory_xact_lock_shared(private.game_import_lock_key(p_game_id));
  perform pg_advisory_xact_lock(hashtextextended('pitch_counts:' || p_game_id::text, 0));

  select g.* into v_game from public.games g where g.id = p_game_id;
  if not found or private.game_log_is_import(p_game_id) then
    return;
  end if;
  v_date := private.game_local_day(v_game.scheduled_at, v_game.time_zone);

  select coalesce(array_agg(t.player_id order by t.player_id), '{}'),
         coalesce(array_agg(t.pitch_count order by t.player_id), '{}')
    into v_pitchers, v_counts
  from private.live_pitch_totals(p_game_id) t;

  -- Pitchers counted now, and any whose pitches here were all taken back.
  v_affected := array(
    select unnest(v_pitchers)
    union
    select pc.player_id from public.pitch_counts pc where pc.game_id = p_game_id
    order by 1
  );
  foreach v_pitcher in array v_affected loop
    perform pg_advisory_xact_lock(hashtextextended('pitch_counts_player:' || v_pitcher::text, 0));
  end loop;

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

  foreach v_pitcher in array v_affected loop
    perform private.refresh_rest_for_day(v_pitcher, v_date);

    if v_pitcher = any (v_pitchers) then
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
    end if;
  end loop;
end;
$$;

comment on function public.recount_pitch_counts(uuid) is
  'Rewrites a live-scored game''s pitch_counts (counts, rest days) from its effective event log; one row per pitcher with day and 7-day totals and the rule''s limits. No-op for an imported game. Repeatable. Service role only.';

revoke all on function public.recount_pitch_counts(uuid) from public, anon, authenticated;
grant execute on function public.recount_pitch_counts(uuid) to service_role;

-- 5) A game's date or season edited after it was pitched --------------------------------
-- Moves its rows, imported ones too, so rest is counted from the right day and
-- a season that takes in dateless games takes their counts, then settles the
-- rest owed for the day the pitches left and the day they joined.
create or replace function private.move_pitch_counts_with_game()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day   date := private.game_local_day(new.scheduled_at, new.time_zone);
  v_moved record;
begin
  for v_moved in
    select pc.player_id, pc.game_date from public.pitch_counts pc
    where pc.game_id = new.id
    order by pc.player_id
  loop
    update public.pitch_counts pc
    set season_id = new.season_id, game_date = v_day, updated_at = now()
    where pc.game_id = new.id and pc.player_id = v_moved.player_id;
    perform private.refresh_rest_for_day(v_moved.player_id, v_moved.game_date);
    perform private.refresh_rest_for_day(v_moved.player_id, v_day);
  end loop;
  return null;
end;
$$;

drop trigger if exists games_move_pitch_counts on public.games;
create trigger games_move_pitch_counts
  after update of season_id, scheduled_at, time_zone on public.games
  for each row
  when ((old.season_id, old.scheduled_at, old.time_zone)
        is distinct from (new.season_id, new.scheduled_at, new.time_zone))
  execute function private.move_pitch_counts_with_game();

-- 6) Past games -------------------------------------------------------------------------
-- Recounts every live-scored game and answers what changed. Sends no alerts
-- (nothing is inserted into game_events). Run it as often as you like: a
-- second run answers no rows. Never touches an imported game's rows.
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
begin
  select coalesce(jsonb_agg(to_jsonb(pc)), '[]'::jsonb) into v_before from public.pitch_counts pc;

  for v_game_id in
    select g.id from public.games g
    where exists (select 1 from public.game_events ge where ge.game_id = g.id and ge.event_type = 'pitch_thrown')
       or exists (select 1 from public.pitch_counts pc where pc.game_id = g.id)
    order by g.scheduled_at, g.id
  loop
    perform public.recount_pitch_counts(v_game_id);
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
  'Recounts pitch_counts for every live-scored game (recount_pitch_counts) and answers the rows that changed. Repeatable; sends no alerts; leaves imported games alone. Service role only.';

revoke all on function public.backfill_pitch_counts() from public, anon, authenticated;
grant execute on function public.backfill_pitch_counts() to service_role;

-- Live-scored games whose stored counts don't match their log. Empty after a
-- backfill; the migration that enables the trigger refuses while it isn't.
create or replace function private.stale_pitch_counts()
returns table (game_id uuid, player_id uuid, stored int, counted int)
language sql
stable
security definer
set search_path = public
as $$
  with live_games as (
    select g.id from public.games g
    where (exists (select 1 from public.game_events ge where ge.game_id = g.id and ge.event_type = 'pitch_thrown')
           or exists (select 1 from public.pitch_counts pc where pc.game_id = g.id))
      and not private.game_log_is_import(g.id)
  ),
  counted as (
    select lg.id as game_id, t.player_id, t.pitch_count
    from live_games lg cross join lateral private.live_pitch_totals(lg.id) t
  ),
  stored as (
    select pc.game_id, pc.player_id, pc.pitch_count::int as pitch_count
    from public.pitch_counts pc join live_games lg on lg.id = pc.game_id
  )
  select coalesce(s.game_id, c.game_id), coalesce(s.player_id, c.player_id), s.pitch_count, c.pitch_count
  from stored s
  full join counted c on c.game_id = s.game_id and c.player_id = s.player_id
  where s.pitch_count is distinct from c.pitch_count;
$$;

revoke all on function private.pitch_rule_for(uuid, uuid, uuid, date) from public, anon, authenticated;
revoke all on function private.game_local_day(timestamptz, text) from public, anon, authenticated;
revoke all on function private.rest_days_for(int, jsonb) from public, anon, authenticated;
revoke all on function private.refresh_rest_for_day(uuid, date) from public, anon, authenticated;
revoke all on function private.live_pitch_totals(uuid) from public, anon, authenticated;
revoke all on function private.move_pitch_counts_with_game() from public, anon, authenticated;
revoke all on function private.stale_pitch_counts() from public, anon, authenticated;
