-- Pitch counts for a league game's team that didn't score it.
--
-- A league that schedules its own games gives each league game two games rows,
-- one per team, and either team may score. When only one does, the other
-- team's pitchers appear in that book under opponentPitcherId: an entry on
-- their team's league roster record, linked to the real player. The Stats page
-- credits them from there, but 20261231100000 counts only pitcherId, so they
-- had no pitch count, read as "Eligible" and raised no alert.
--
-- Now a row's pitchers are counted from the book that has them, and stored on
-- their own team's row:
--   * their team's own book, when it has pitches of theirs;
--   * the other team's book when theirs has none (never started, only started,
--     or reset);
--   * the other team's book while theirs is unfinished and more than 10
--     pitches behind. Two scorers drift apart by a few pitches; a gap that wide
--     is a book given up on, or a phone yet to sync, and must not hide the rest
--     of an outing or hold back its alerts. Finishing their own settles it.
-- One book or the other, never both, so no pitch counts twice. An imported row
-- (GameChanger) keeps its import's counts, as before.
--
-- Everything still goes through recount_pitch_counts, which now writes both
-- rows of a league game whichever it is called with. The backfill, the stale
-- check and a schedule edit look at the row with no book too.
--
-- Apply after 20261231100002 (it refuses before), outside game hours, then
-- run select * from backfill_pitch_counts(). No edge function or web deploy is
-- needed first.

do $$
begin
  if not exists (
    select 1 from pg_trigger t
    where t.tgrelid = 'public.game_events'::regclass
      and t.tgname = 'game_events_notify_pitch_count'
      and (t.tgtype & 1) = 0  -- per statement: 20261231100002's
  ) then
    raise exception 'Apply 20261231100002_enable_pitch_count_trigger first: it would replace the function this file changes.'
      using errcode = 'P0001', hint = 'pitch_count_trigger_not_rebuilt';
  end if;
end;
$$;

-- 1) Helpers ------------------------------------------------------------------------
create or replace function private.uuid_or_null(p_text text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case when p_text ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then p_text::uuid end;
$$;

-- The other team's games row of a league game; null for any other game.
create or replace function private.other_league_game_row(p_game_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case p_game_id when lg.home_game_id then lg.away_game_id when lg.away_game_id then lg.home_game_id end
  from public.games g
  join public.league_games lg on lg.id = g.league_game_id
  where g.id = p_game_id;
$$;

-- isFinishedBook (@baseball/shared): completed by its own team, not by a
-- result copied from the other book or entered by hand.
create or replace function private.is_finished_book(p_game_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.games g
    where g.id = p_game_id and g.status = 'completed' and g.result_source is null
  );
$$;

-- The real player behind an opponentPitcherId in one row's book of a league
-- game: an entry on the other team's league roster record, or a placeholder of
-- this league game once matched. Null for anyone else. The record must be the
-- other team's: a team edits its own opponent lists, and an entry there could
-- name any player.
create or replace function private.other_teams_pitcher(p_scoring_game_id uuid, p_opponent_player_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select entry.linked_player_id
  from public.games scoring
  join public.games other on other.id = private.other_league_game_row(scoring.id)
  join public.opponent_teams record
    on record.id = scoring.opponent_team_id and record.linked_team_id = other.team_id and record.league_id is not null
  join public.opponent_players entry on entry.opponent_team_id = record.id
  where scoring.id = p_scoring_game_id
    and entry.id = p_opponent_player_id
    and (entry.placeholder_game_id is null or entry.placeholder_game_id = scoring.league_game_id);
$$;

-- 2) Counting -------------------------------------------------------------------------
-- Every pitch in a game's effective log, as filterResetAndReverted
-- (@baseball/shared) reads it: only plays after the last game_reset, less
-- those trimmed by a later pitch_reverted or removed by a later event_voided
-- (found by id, else by sequence number). A pitch by the row's own team
-- carries pitcherId, one by the other team opponentPitcherId.
create or replace function private.effective_pitches(p_game_id uuid)
returns table (event_id uuid, occurred_at timestamptz, pitcher_id uuid, opponent_pitcher_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  with log as (
    select ge.id, ge.sequence_number, ge.event_type, ge.payload, ge.occurred_at
    from public.game_events ge
    where ge.game_id = p_game_id
      and ge.event_type in ('pitch_thrown', 'pitch_reverted', 'event_voided')
      and ge.sequence_number > coalesce((
        select max(reset.sequence_number)
        from public.game_events reset
        where reset.game_id = p_game_id and reset.event_type = 'game_reset'
      ), -1)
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
  select t.id,
         t.occurred_at,
         private.uuid_or_null(t.payload ->> 'pitcherId'),
         case when t.payload ->> 'pitcherId' is null
              then private.uuid_or_null(t.payload ->> 'opponentPitcherId') end
  from log t
  where t.event_type = 'pitch_thrown'
    and not exists (
          select 1 from reverts r
          where r.sequence_number > t.sequence_number and t.sequence_number > r.keep_until
        )
    and not exists (
          select 1 from voids v
          where v.sequence_number > t.sequence_number
            and (v.target_id = t.id or v.target_sequence = t.sequence_number)
        );
$$;

comment on function private.effective_pitches(uuid) is
  'The pitches in a game''s effective log (after the last reset, corrections applied), each with its pitcher as that book names them.';

-- The row's own team's pitchers in each book that has pitches of theirs: its
-- own, and for a league game the other team's (in_other_book).
create or replace function private.team_pitches(p_game_id uuid)
returns table (player_id uuid, in_other_book boolean, pitches int, last_thrown_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select pl.id, false, count(*)::int, max(t.occurred_at)
  from private.effective_pitches(p_game_id) t
  join public.players pl on pl.id = t.pitcher_id
  group by pl.id
  union all
  select pitcher.id, true, sum(thrown.pitches)::int, max(thrown.last_thrown_at)
  from (select private.other_league_game_row(p_game_id) as id) o
  cross join lateral (
    select t.opponent_pitcher_id, count(*) as pitches, max(t.occurred_at) as last_thrown_at
    from private.effective_pitches(o.id) t
    where t.opponent_pitcher_id is not null
    group by t.opponent_pitcher_id
  ) thrown
  cross join lateral (select private.other_teams_pitcher(o.id, thrown.opponent_pitcher_id) as id) pitcher
  where o.id is not null and pitcher.id is not null
  group by pitcher.id;
$$;

create or replace function private.live_pitch_totals(p_game_id uuid)
returns table (player_id uuid, pitch_count int)
language sql
stable
security definer
set search_path = public
as $$
  with pitched as materialized (
    select * from private.team_pitches(p_game_id)
  ),
  total as (
    select coalesce(sum(p.pitches) filter (where not p.in_other_book), 0) as own,
           coalesce(sum(p.pitches) filter (where p.in_other_book), 0) as theirs
    from pitched p
  ),
  book as (
    select total.theirs > 0
           and (total.own = 0
                or (total.theirs > total.own + 10 and not private.is_finished_book(p_game_id))) as is_theirs
    from total
  )
  select p.player_id, p.pitches
  from pitched p cross join book
  where p.in_other_book = book.is_theirs;
$$;

comment on function private.live_pitch_totals(uuid) is
  'Pitches per pitcher of the game''s own team, from the one book that counts: its own, or for a league game the other team''s when its own has no pitches of theirs, or is unfinished and more than 10 behind.';

-- Rewrites one row's pitch_counts; an imported row's stay as imported. The
-- caller holds the row and the pitch count lock.
create or replace function private.write_pitch_counts(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game     public.games%rowtype;
  v_day      date;
  v_pitchers uuid[];
  v_counts   int[];
  v_pitcher  uuid;
begin
  select g.* into v_game from public.games g where g.id = p_game_id;
  if not found or private.game_log_is_import(p_game_id) then
    return;
  end if;
  v_day := private.game_local_day(v_game.scheduled_at, v_game.time_zone);

  select coalesce(array_agg(t.player_id order by t.player_id), '{}'),
         coalesce(array_agg(t.pitch_count order by t.player_id), '{}')
    into v_pitchers, v_counts
  from private.live_pitch_totals(p_game_id) t;

  -- A pitcher whose pitches here were all taken back, or counted for someone else.
  delete from public.pitch_counts pc
  where pc.game_id = p_game_id and pc.player_id <> all (v_pitchers);

  insert into public.pitch_counts as pc (game_id, player_id, season_id, game_date, pitch_count)
  select p_game_id, counted.id, v_game.season_id, v_day, counted.pitches::smallint
  from unnest(v_pitchers, v_counts) as counted(id, pitches)
  on conflict (game_id, player_id) do update
    set season_id = excluded.season_id,
        game_date = excluded.game_date,
        pitch_count = excluded.pitch_count,
        updated_at = now()
    where (pc.season_id, pc.game_date, pc.pitch_count)
      is distinct from (excluded.season_id, excluded.game_date, excluded.pitch_count);

  -- The triggers settled any changed count; this settles a changed rule.
  foreach v_pitcher in array v_pitchers loop
    perform private.refresh_rest_for_day(v_pitcher, v_day);
  end loop;
end;
$$;

-- As 20261231100001's, for both rows of a league game: either book can hold
-- either team's pitchers. Both rows are held FOR KEY SHARE, in id order,
-- before the lock. Answers only the row asked for.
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
  v_other uuid := private.other_league_game_row(p_game_id);
begin
  perform 1 from public.games g where g.id in (p_game_id, v_other) order by g.id for key share;
  perform private.lock_pitch_counts();

  if v_other is not null then
    perform private.write_pitch_counts(v_other);
  end if;
  perform private.write_pitch_counts(p_game_id);

  if private.game_log_is_import(p_game_id) then
    return;
  end if;
  return query
    select stored.player_id,
           stored.pitch_count::int,
           total.on_day,
           total.in_week,
           stored.required_rest_days::int,
           rule.max_pitches_per_day::int,
           rule.max_pitches_per_week::int
    from public.pitch_counts stored
    join public.games g on g.id = stored.game_id
    cross join lateral (
      select coalesce(sum(pc.pitch_count) filter (where pc.game_date = stored.game_date), 0)::int as on_day,
             coalesce(sum(pc.pitch_count), 0)::int as in_week
      from public.pitch_counts pc
      where pc.player_id = stored.player_id
        and pc.game_date between stored.game_date - 6 and stored.game_date
    ) total
    left join public.pitch_compliance_rules rule
      on rule.id = private.pitch_rule_for(stored.player_id, g.team_id, g.season_id, stored.game_date)
    where stored.game_id = p_game_id
    order by stored.player_id;
end;
$$;

comment on function public.recount_pitch_counts(uuid) is
  'Rewrites a live-scored game''s pitch_counts from the effective log of the book that counts, and the other team''s row of a league game with it; one row per pitcher of the game asked for, with day and 7-day totals, rest and the rule''s limits. Leaves imported rows alone. Repeatable. Service role only.';

-- 3) Which rows have counts ---------------------------------------------------------------
-- Every games row whose pitchers a log may hold: its own, the other team's of
-- a league game, or one with counts stored. Imported rows included.
create or replace function private.pitched_game_rows()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  with pitched as (
    select distinct ge.game_id as id from public.game_events ge where ge.event_type = 'pitch_thrown'
  )
  select p.id from pitched p
  union
  select o.id from pitched p cross join lateral (select private.other_league_game_row(p.id) as id) o where o.id is not null
  union
  select pc.game_id from public.pitch_counts pc;
$$;

create or replace function private.stale_pitch_counts()
returns table (game_id uuid, player_id uuid, stored int, counted int)
language sql
stable
security definer
set search_path = public
as $$
  with live_games as (
    select r.id from private.pitched_game_rows() as r(id) where not private.game_log_is_import(r.id)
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

-- As 20261231100001's, holding the rows with no book of their own too: a
-- recount would otherwise reach for one after the lock, and deadlock with an
-- import into it.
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
  -- Read once: a game first pitched in meanwhile isn't held, and its own play recounts it.
  v_games   uuid[] := array(select private.pitched_game_rows());
  v_before  jsonb;
  v_game_id uuid;
  v_day     record;
begin
  perform 1 from public.games g
  where g.id = any (v_games)
  order by g.id
  for key share;
  perform private.lock_pitch_counts();

  select coalesce(jsonb_agg(to_jsonb(pc)), '[]'::jsonb) into v_before from public.pitch_counts pc;

  for v_game_id in
    select g.id from public.games g where g.id = any (v_games) order by g.scheduled_at, g.id
  loop
    perform public.recount_pitch_counts(v_game_id);
  end loop;

  -- Imported games keep their pitch counts, but those saved before the rest
  -- triggers hold the rest of one game, not of the day.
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

-- As 20261231100001's: an edit skips the lock only when neither book of the
-- game has a pitch. A row with no book of its own may have a recount from the
-- other team's in flight, which would put the counts on the old day.
create or replace function private.move_pitch_counts_with_game()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.pitch_counts pc where pc.game_id = new.id)
     and not exists (select 1 from public.game_events ge
                     where ge.game_id in (new.id, private.other_league_game_row(new.id))
                       and ge.event_type = 'pitch_thrown') then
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

-- 4) The alert ------------------------------------------------------------------------------
-- pitch-count-calculator recounts, and alerts the coaches of, the game it is
-- given. So a pitch by a league game's other team queues a call about their
-- row, naming the real player: their coaches are alerted under their own plan,
-- once for each threshold, whoever keeps the book.
--
-- A pitch can also change which book counts, and so raise a pitcher who didn't
-- throw it and may not throw again. For a league game the call therefore names
-- every pitcher of that team, each with their newest pitch in either book. The
-- edge function skips anyone below a threshold, already alerted about, or
-- whose newest pitch is old.
--
-- An unknown player's pitch queues nothing; matching them during the game does
-- (notify_matched_pitcher).
--
-- As before: one call per statement and game, `record` the newest pitch (else
-- the newest correction), nothing that rejects or delays a play. A correction
-- queues one call, since a recount covers both rows.
create or replace function private.notify_pitch_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_call record;
begin
  begin
    for v_call in
      with plays as (
        select e.game_id, e.id as event_id, e.event_type, e.sequence_number, e.occurred_at,
               case when e.event_type = 'pitch_thrown' then e.payload ->> 'pitcherId' end as pitcher_id
        from new_events e
        where e.event_type in ('pitch_reverted', 'event_voided', 'game_reset')
           or (e.event_type = 'pitch_thrown' and e.payload ->> 'pitcherId' is not null)
        union all
        select private.other_league_game_row(e.game_id), e.id, e.event_type, e.sequence_number, e.occurred_at,
               pitcher.id::text
        from new_events e
        cross join lateral (
          select private.other_teams_pitcher(e.game_id, private.uuid_or_null(e.payload ->> 'opponentPitcherId')) as id
        ) pitcher
        where e.event_type = 'pitch_thrown'
          and e.payload ->> 'pitcherId' is null
          and pitcher.id is not null
      )
      select distinct on (p.game_id)
             (select to_jsonb(e) from new_events e where e.id = p.event_id)
               || jsonb_build_object('game_id', p.game_id) as event,
             (select coalesce(jsonb_object_agg(newest.pitcher_id, newest.thrown_at), '{}'::jsonb)
              from (select thrown.pitcher_id, max(thrown.occurred_at) as thrown_at
                    from (select arrived.pitcher_id, arrived.occurred_at
                          from plays arrived
                          where arrived.game_id = p.game_id and arrived.pitcher_id is not null
                          union all
                          select team.player_id::text, team.last_thrown_at
                          from private.team_pitches(p.game_id) team
                          where p.event_type = 'pitch_thrown'
                            and private.other_league_game_row(p.game_id) is not null) thrown
                    group by 1) newest) as pitchers
      from plays p
      order by p.game_id, (p.event_type = 'pitch_thrown') desc, p.sequence_number desc
    loop
      perform private.job_http(
        'pitch-count-calculator',
        'POST',
        'job_functions_base_url',
        '/pitch-count-calculator',
        'internal',
        jsonb_build_object('type', 'INSERT', 'table', 'game_events',
                           'record', v_call.event, 'pitchers', v_call.pitchers),
        10000
      );
    end loop;
  exception when others then
    begin
      insert into public.app_error_log (source, area, message, details)
      values ('db', 'job.pitch-count-calculator', sqlerrm, jsonb_build_object('sqlstate', sqlstate));
    exception when others then
      null;
    end;
  end;
  return null;
end;
$$;

-- A placeholder matched to a real pitcher while the book they are in is still
-- being scored: their pitches start to count at once, and they may already be
-- out of the game, so no later pitch would raise the alert. Queues the call
-- their newest pitch would have. A match after the game queues nothing, and
-- nothing here rejects or delays the match.
create or replace function private.notify_matched_pitcher()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scoring_id uuid;
  v_game_id    uuid;
  v_event      jsonb;
begin
  begin
    select scoring.id, private.other_league_game_row(scoring.id)
      into v_scoring_id, v_game_id
    from public.games scoring
    where scoring.league_game_id = new.placeholder_game_id
      and scoring.opponent_team_id = new.opponent_team_id
      and scoring.status = 'in_progress'
      and private.other_teams_pitcher(scoring.id, new.id) is not null;
    if v_game_id is null then
      return null;
    end if;

    select to_jsonb(e) || jsonb_build_object('game_id', v_game_id) into v_event
    from private.effective_pitches(v_scoring_id) t
    join public.game_events e on e.id = t.event_id
    where t.opponent_pitcher_id = new.id
    order by e.sequence_number desc
    limit 1;
    if v_event is null then
      return null;
    end if;

    perform private.job_http(
      'pitch-count-calculator',
      'POST',
      'job_functions_base_url',
      '/pitch-count-calculator',
      'internal',
      jsonb_build_object(
        'type', 'INSERT', 'table', 'game_events', 'record', v_event,
        'pitchers', (select jsonb_object_agg(newest.player_id, newest.thrown_at)
                     from (select team.player_id, max(team.last_thrown_at) as thrown_at
                           from private.team_pitches(v_game_id) team
                           group by 1) newest)),
      10000
    );
  exception when others then
    begin
      insert into public.app_error_log (source, area, message, details)
      values ('db', 'job.pitch-count-calculator', sqlerrm, jsonb_build_object('sqlstate', sqlstate));
    exception when others then
      null;
    end;
  end;
  return null;
end;
$$;

create or replace trigger opponent_players_notify_matched_pitcher
  after update of linked_player_id on public.opponent_players
  for each row
  when (new.placeholder_game_id is not null
        and new.linked_player_id is not null
        and new.linked_player_id is distinct from old.linked_player_id)
  execute function private.notify_matched_pitcher();

revoke all on function private.uuid_or_null(text) from public, anon, authenticated;
revoke all on function private.other_league_game_row(uuid) from public, anon, authenticated;
revoke all on function private.is_finished_book(uuid) from public, anon, authenticated;
revoke all on function private.other_teams_pitcher(uuid, uuid) from public, anon, authenticated;
revoke all on function private.effective_pitches(uuid) from public, anon, authenticated;
revoke all on function private.team_pitches(uuid) from public, anon, authenticated;
revoke all on function private.notify_matched_pitcher() from public, anon, authenticated;
revoke all on function private.write_pitch_counts(uuid) from public, anon, authenticated;
revoke all on function private.pitched_game_rows() from public, anon, authenticated;
