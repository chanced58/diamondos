-- Database-level write guarantees for schedule drafts, league game edits and
-- playing fields (extends 20261130000001 and 20261130000002, which are not
-- edited).
--
-- A. league_schedule_drafts.revision, bumped by every draft write; every draft
--    write locks the league's open draft row first, so they run one after the
--    other and after or before a publish:
--      replace_league_schedule_draft      settings + all games, all or nothing
--      save_league_schedule_draft_game    insert or update one game
--      remove_league_schedule_draft_game  delete one game
--      discard_league_schedule_draft      close the reviewed draft
--      create_league_games                gains p_expected_revision and refuses
--                                         a draft whose game count differs
-- B. update_league_game: a league game and its two team games rows in one
--    transaction, with the team double-booking check under the team locks.
-- C. Fields: a field must be active when a game is booked onto it
--    (guard_league_game_field), deactivate_playing_field refuses while
--    scheduled future games are on it, update_playing_field rewrites the
--    field's scheduled games in the same transaction, the field overlap
--    constraint becomes deferrable, and a league joining an organization never
--    renames a field onto a name already in use.
--
-- Lock order (every function here, and the triggers they fire, take row locks
-- in this order, so two of them never wait on each other in a cycle):
--   1. teams            FOR NO KEY UPDATE, in id order
--   2. leagues          FOR SHARE, in id order
--   3. schedule draft   FOR UPDATE (the league's open draft, or p_draft_id)
--   4. playing field    FOR SHARE (booking) / FOR UPDATE (field edit, deactivate)
--   5. league_games     FOR UPDATE, in id order
--   6. games            (team rows; FOR NO KEY UPDATE or the UPDATE itself)
-- The draft-only functions take only 3 (and the KEY SHARE their foreign keys
-- take on teams and fields, which conflicts with no lock taken here except a
-- field's FOR UPDATE, which never waits on a draft).
--
-- All functions: SECURITY DEFINER, search_path '', service role only. Refusals
-- raise SQLSTATE P0001 with a HINT the services map; malformed input raises
-- 22023.

-- A) Draft revision ------------------------------------------------------------
alter table public.league_schedule_drafts
  add column revision integer not null default 0;

comment on column public.league_schedule_drafts.revision is
  'Bumped by every write to the draft or its games (replace_league_schedule_draft, save_/remove_league_schedule_draft_game); publish and discard pass the revision they reviewed.';

-- A3) replace_league_schedule_draft ------------------------------------------
-- p_games: [{ home_team_id, away_team_id, field_id, starts_at, duration_minutes }].
-- Returns { draft_id, revision }.
create or replace function public.replace_league_schedule_draft(
  p_league_id uuid,
  p_season text,
  p_settings jsonb,
  p_games jsonb,
  p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_draft_id uuid;
  v_revision integer;
begin
  if p_games is null or jsonb_typeof(p_games) <> 'array' then
    raise exception 'p_games must be a JSON array.'
      using errcode = '22023', hint = 'invalid_draft_input';
  end if;

  select d.id into v_draft_id
  from public.league_schedule_drafts d
  where d.league_id = p_league_id
    and d.status = 'draft'
  for update;

  if not found then
    begin
      insert into public.league_schedule_drafts (league_id, season, settings, status, created_by)
      values (p_league_id, p_season, p_settings, 'draft', p_actor)
      returning id into v_draft_id;
    exception when unique_violation then
      -- Another call opened the league's draft first (uq_league_schedule_drafts_one_open).
      select d.id into v_draft_id
      from public.league_schedule_drafts d
      where d.league_id = p_league_id
        and d.status = 'draft'
      for update;

      if not found then
        raise exception 'The schedule draft changed while it was being saved.'
          using errcode = 'P0001', hint = 'draft_changed';
      end if;
    end;
  end if;

  delete from public.league_schedule_draft_games dg
  where dg.draft_id = v_draft_id;

  insert into public.league_schedule_draft_games (
    draft_id, home_team_id, away_team_id, field_id, starts_at, duration_minutes
  )
  select v_draft_id, g.home_team_id, g.away_team_id, g.field_id, g.starts_at, g.duration_minutes
  from jsonb_to_recordset(p_games) as g(
    home_team_id uuid,
    away_team_id uuid,
    field_id uuid,
    starts_at timestamptz,
    duration_minutes integer
  );

  update public.league_schedule_drafts d
  set season = p_season,
      settings = p_settings,
      revision = d.revision + 1
  where d.id = v_draft_id
  returning d.revision into v_revision;

  return jsonb_build_object('draft_id', v_draft_id, 'revision', v_revision);
end;
$$;

comment on function public.replace_league_schedule_draft(uuid, text, jsonb, jsonb, uuid) is
  'Replaces the league''s open schedule draft (created when there is none): its season, settings and every game, all or nothing; bumps the revision. Service role only.';

-- A4) save_league_schedule_draft_game -----------------------------------------
-- p_game: { home_team_id, away_team_id, field_id, starts_at, duration_minutes };
-- all but field_id are required (HINT invalid_draft_input, 22023); an absent
-- field_id is null (no field). p_draft_game_id null inserts. A non-null
-- p_draft_id must be the open draft's id (HINT draft_changed otherwise: the
-- game was checked against a draft that has since been replaced).
-- Returns { draft_game_id, revision }.
create or replace function public.save_league_schedule_draft_game(
  p_league_id uuid,
  p_draft_game_id uuid,
  p_game jsonb,
  p_draft_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_draft_id      uuid;
  v_draft_game_id uuid;
  v_revision      integer;
begin
  if p_game is null or jsonb_typeof(p_game) <> 'object'
     or p_game->>'home_team_id' is null or p_game->>'away_team_id' is null
     or p_game->>'starts_at' is null or p_game->>'duration_minutes' is null then
    raise exception 'p_game must be a JSON object with both teams, a start and a length.'
      using errcode = '22023', hint = 'invalid_draft_input';
  end if;

  select d.id into v_draft_id
  from public.league_schedule_drafts d
  where d.league_id = p_league_id
    and d.status = 'draft'
  for update;

  if not found then
    raise exception 'This league has no open schedule draft.'
      using errcode = 'P0001', hint = 'draft_not_open';
  end if;

  if p_draft_id is not null and v_draft_id <> p_draft_id then
    raise exception 'This draft changed. Reload and review it again.'
      using errcode = 'P0001', hint = 'draft_changed';
  end if;

  if p_draft_game_id is null then
    insert into public.league_schedule_draft_games (
      draft_id, home_team_id, away_team_id, field_id, starts_at, duration_minutes
    )
    values (
      v_draft_id,
      (p_game->>'home_team_id')::uuid,
      (p_game->>'away_team_id')::uuid,
      (p_game->>'field_id')::uuid,
      (p_game->>'starts_at')::timestamptz,
      (p_game->>'duration_minutes')::integer
    )
    returning id into v_draft_game_id;
  else
    update public.league_schedule_draft_games dg
    set home_team_id     = (p_game->>'home_team_id')::uuid,
        away_team_id     = (p_game->>'away_team_id')::uuid,
        field_id         = (p_game->>'field_id')::uuid,
        starts_at        = (p_game->>'starts_at')::timestamptz,
        duration_minutes = (p_game->>'duration_minutes')::integer
    where dg.id = p_draft_game_id
      and dg.draft_id = v_draft_id
    returning dg.id into v_draft_game_id;

    if not found then
      raise exception 'That game is not in the open schedule draft.'
        using errcode = 'P0001', hint = 'draft_game_not_found';
    end if;
  end if;

  update public.league_schedule_drafts d
  set revision = d.revision + 1
  where d.id = v_draft_id
  returning d.revision into v_revision;

  return jsonb_build_object('draft_game_id', v_draft_game_id, 'revision', v_revision);
end;
$$;

comment on function public.save_league_schedule_draft_game(uuid, uuid, jsonb, uuid) is
  'Inserts (p_draft_game_id null) or updates one game of the league''s open schedule draft and bumps its revision. Service role only.';

-- A5) remove_league_schedule_draft_game ---------------------------------------
-- A non-null p_draft_id must be the open draft's id (HINT draft_changed).
-- Returns { revision }.
create or replace function public.remove_league_schedule_draft_game(
  p_league_id uuid,
  p_draft_game_id uuid,
  p_draft_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_draft_id uuid;
  v_revision integer;
begin
  select d.id into v_draft_id
  from public.league_schedule_drafts d
  where d.league_id = p_league_id
    and d.status = 'draft'
  for update;

  if not found then
    raise exception 'This league has no open schedule draft.'
      using errcode = 'P0001', hint = 'draft_not_open';
  end if;

  if p_draft_id is not null and v_draft_id <> p_draft_id then
    raise exception 'This draft changed. Reload and review it again.'
      using errcode = 'P0001', hint = 'draft_changed';
  end if;

  delete from public.league_schedule_draft_games dg
  where dg.id = p_draft_game_id
    and dg.draft_id = v_draft_id;

  if not found then
    raise exception 'That game is not in the open schedule draft.'
      using errcode = 'P0001', hint = 'draft_game_not_found';
  end if;

  update public.league_schedule_drafts d
  set revision = d.revision + 1
  where d.id = v_draft_id
  returning d.revision into v_revision;

  return jsonb_build_object('revision', v_revision);
end;
$$;

comment on function public.remove_league_schedule_draft_game(uuid, uuid, uuid) is
  'Deletes one game of the league''s open schedule draft and bumps its revision. Service role only.';

-- A6) discard_league_schedule_draft -------------------------------------------
-- Returns { discarded }: false when the league has no open draft. A null
-- p_draft_id discards whichever draft is open; a null p_expected_revision
-- skips the revision check.
create or replace function public.discard_league_schedule_draft(
  p_league_id uuid,
  p_draft_id uuid,
  p_expected_revision integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_draft_id uuid;
  v_revision integer;
begin
  select d.id, d.revision into v_draft_id, v_revision
  from public.league_schedule_drafts d
  where d.league_id = p_league_id
    and d.status = 'draft'
  for update;

  if not found then
    return jsonb_build_object('discarded', false);
  end if;

  if (p_draft_id is not null and v_draft_id <> p_draft_id)
     or (p_expected_revision is not null and v_revision <> p_expected_revision) then
    raise exception 'The schedule draft changed since it was reviewed.'
      using errcode = 'P0001', hint = 'draft_changed';
  end if;

  update public.league_schedule_drafts d
  set status = 'discarded'
  where d.id = v_draft_id;

  return jsonb_build_object('discarded', true);
end;
$$;

comment on function public.discard_league_schedule_draft(uuid, uuid, integer) is
  'Discards the league''s open schedule draft when it is the reviewed draft at the reviewed revision. Service role only.';

-- A7) create_league_games with p_expected_revision ----------------------------
-- The five-argument function is dropped first so a five-argument call resolves
-- to this one through the default (two overloads would make it ambiguous).
-- Changes from 20261130000002: the team rows, then the league row (FOR SHARE),
-- are locked before the draft row (the lock order above); with p_draft_id,
-- HINT draft_changed when p_expected_revision is given and differs from the
-- draft's revision, or when p_games has a different number of elements than
-- the draft has games; p_expected_revision without p_draft_id is 22023 HINT
-- invalid_league_game_input. guard_league_game_field now also refuses an
-- element on an inactive field (HINT field_not_active) or whose time_zone is
-- not the field's (HINT field_changed).
drop function public.create_league_games(uuid, text, uuid, jsonb, uuid);

create function public.create_league_games(
  p_league_id uuid,
  p_season text,
  p_actor uuid,
  p_games jsonb,
  p_draft_id uuid default null,
  p_expected_revision integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_draft_status     text;
  v_draft_league_id  uuid;
  v_draft_season     text;
  v_draft_revision   integer;
  v_draft_game_count integer;
  v_element          jsonb;
  v_index            integer;
  v_home_team_id     uuid;
  v_away_team_id     uuid;
  v_starts_at        timestamptz;
  v_duration         integer;
  v_ends_at          timestamptz;
  v_home_name        text;
  v_away_name        text;
  v_league_game_id   uuid;
  v_home_game_id     uuid;
  v_away_game_id     uuid;
  v_result           jsonb := '[]'::jsonb;
begin
  if p_games is null or jsonb_typeof(p_games) <> 'array' then
    raise exception 'p_games must be a JSON array.'
      using errcode = '22023', hint = 'invalid_league_game_input';
  end if;

  if p_expected_revision is not null and p_draft_id is null then
    raise exception 'p_expected_revision needs p_draft_id.'
      using errcode = '22023', hint = 'invalid_league_game_input';
  end if;

  -- Concurrent calls touching the same teams run one after the other, so the
  -- double-booking check below sees the other call's games. Locked in id
  -- order to avoid deadlocks; NO KEY UPDATE does not block games inserts.
  perform 1
  from public.teams t
  where t.id in (
    select (e->>'home_team_id')::uuid from jsonb_array_elements(p_games) e
    union
    select (e->>'away_team_id')::uuid from jsonb_array_elements(p_games) e
  )
  order by t.id
  for no key update;

  -- guard_league_game_field takes it per insert; taking it now keeps the order.
  perform 1 from public.leagues l where l.id = p_league_id for share;

  if p_draft_id is not null then
    select d.status, d.league_id, d.season, d.revision
    into v_draft_status, v_draft_league_id, v_draft_season, v_draft_revision
    from public.league_schedule_drafts d
    where d.id = p_draft_id
    for update;

    if found and (v_draft_league_id <> p_league_id or v_draft_season <> p_season) then
      raise exception 'This schedule draft is for a different league or season.'
        using errcode = '22023', hint = 'invalid_league_game_input';
    end if;

    if v_draft_status is distinct from 'draft' then
      raise exception 'This schedule draft is not open.'
        using errcode = 'P0001', hint = 'draft_not_open';
    end if;

    if p_expected_revision is not null and v_draft_revision <> p_expected_revision then
      raise exception 'The schedule draft changed since it was reviewed.'
        using errcode = 'P0001', hint = 'draft_changed';
    end if;

    select count(*)::integer into v_draft_game_count
    from public.league_schedule_draft_games dg
    where dg.draft_id = p_draft_id;

    if v_draft_game_count <> jsonb_array_length(p_games) then
      raise exception 'The schedule draft changed since it was reviewed.'
        using errcode = 'P0001', hint = 'draft_changed';
    end if;

    update public.league_schedule_drafts
    set status = 'published', published_at = now()
    where id = p_draft_id;
  end if;

  for v_element, v_index in
    select e.value, (e.ordinality - 1)::integer
    from jsonb_array_elements(p_games) with ordinality as e(value, ordinality)
    order by e.ordinality
  loop
    v_home_team_id := (v_element->>'home_team_id')::uuid;
    v_away_team_id := (v_element->>'away_team_id')::uuid;
    v_starts_at    := (v_element->>'scheduled_at')::timestamptz;
    v_duration     := (v_element->>'duration_minutes')::integer;

    if v_home_team_id is null or v_away_team_id is null or v_starts_at is null
       or v_duration is null
       or v_element->>'home_season_id' is null or v_element->>'away_season_id' is null
       or v_element->>'home_opponent_team_id' is null
       or v_element->>'away_opponent_team_id' is null then
      raise exception 'League game % is missing a team, start time, length, season or roster record.', v_index
        using errcode = '22023', hint = 'invalid_league_game_input', detail = v_index::text;
    end if;

    v_ends_at := v_starts_at + v_duration * interval '1 minute';

    if exists (
      select 1 from public.league_games lg
      where lg.status <> 'cancelled'
        and (lg.home_team_id in (v_home_team_id, v_away_team_id)
             or lg.away_team_id in (v_home_team_id, v_away_team_id))
        and tstzrange(lg.scheduled_at, lg.ends_at, '[)') && tstzrange(v_starts_at, v_ends_at, '[)')
    ) then
      raise exception 'A team in league game % already has a game at that time.', v_index
        using errcode = 'P0001', hint = 'team_double_booked', detail = v_index::text;
    end if;

    select t.name into v_home_name from public.teams t where t.id = v_home_team_id;
    select t.name into v_away_name from public.teams t where t.id = v_away_team_id;

    insert into public.league_games (
      league_id, season, home_team_id, away_team_id, scheduled_at, time_zone,
      duration_minutes, field_id, venue_name, status, created_by
    )
    values (
      p_league_id, p_season, v_home_team_id, v_away_team_id, v_starts_at,
      v_element->>'time_zone', v_duration, (v_element->>'field_id')::uuid,
      v_element->>'venue_name', 'scheduled', p_actor
    )
    returning id into v_league_game_id;

    -- The partial unique index on paired_game_id means the home row goes in
    -- unpaired, the away row points at it, and the home row is back-linked.
    insert into public.games (
      team_id, season_id, opponent_team_id, opponent_name, location_type, scorer_side,
      paired_game_id, scheduled_at, time_zone, venue_name, address, latitude, longitude,
      place_id, neutral_home_team, status, created_by, league_game_id
    )
    values (
      v_home_team_id, (v_element->>'home_season_id')::uuid,
      (v_element->>'home_opponent_team_id')::uuid, v_away_name, 'home', 'home',
      null, v_starts_at, v_element->>'time_zone', v_element->>'venue_name',
      v_element->>'address', (v_element->>'latitude')::double precision,
      (v_element->>'longitude')::double precision, v_element->>'place_id',
      null, 'scheduled', p_actor, v_league_game_id
    )
    returning id into v_home_game_id;

    insert into public.games (
      team_id, season_id, opponent_team_id, opponent_name, location_type, scorer_side,
      paired_game_id, scheduled_at, time_zone, venue_name, address, latitude, longitude,
      place_id, neutral_home_team, status, created_by, league_game_id
    )
    values (
      v_away_team_id, (v_element->>'away_season_id')::uuid,
      (v_element->>'away_opponent_team_id')::uuid, v_home_name, 'away', 'away',
      v_home_game_id, v_starts_at, v_element->>'time_zone', v_element->>'venue_name',
      v_element->>'address', (v_element->>'latitude')::double precision,
      (v_element->>'longitude')::double precision, v_element->>'place_id',
      null, 'scheduled', p_actor, v_league_game_id
    )
    returning id into v_away_game_id;

    update public.games set paired_game_id = v_away_game_id where id = v_home_game_id;

    update public.league_games
    set home_game_id = v_home_game_id, away_game_id = v_away_game_id
    where id = v_league_game_id;

    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'league_game_id', v_league_game_id,
      'home_game_id', v_home_game_id,
      'away_game_id', v_away_game_id
    ));
  end loop;

  return v_result;
end;
$$;

comment on function public.create_league_games(uuid, text, uuid, jsonb, uuid, integer) is
  'Creates a batch of league games, each with its paired home and away games rows, in one transaction; optionally marks the schedule draft published. Service role only.';

-- C3) Field overlap constraint, deferrable -----------------------------------
-- Identical to 20261130000001's but DEFERRABLE INITIALLY IMMEDIATE: checked at
-- the end of each statement (not row by row), and a function may defer it to
-- move several games on a field without a transient collision. One ALTER, so
-- the table is never without it.
alter table public.league_games
  drop constraint league_games_field_no_overlap,
  add constraint league_games_field_no_overlap
    exclude using gist (
      field_id with =,
      tstzrange(scheduled_at, ends_at, '[)') with &&
    ) where (field_id is not null and status <> 'cancelled')
    deferrable initially immediate;

-- C1) A game is booked onto an active field, in the field's zone --------------
-- Still takes the league row FOR SHARE (see 20261130000001). When the row is
-- inserted with a field, or its field changes to another one, the field row is
-- read FOR SHARE (it conflicts with the FOR UPDATE of deactivate_playing_field
-- and update_playing_field), must be active (HINT field_not_active) and must
-- have the zone the game is written with (HINT field_changed: the caller read
-- the field before a zone change committed). A change of time or length on a
-- game already on a field checks neither.
create or replace function public.guard_league_game_field()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking   boolean := false;
  v_is_active boolean;
  v_time_zone text;
begin
  if new.field_id is null then
    return new;
  end if;

  perform 1 from public.leagues l where l.id = new.league_id for share;

  if not public.can_league_use_field(new.league_id, new.field_id) then
    raise exception 'This field belongs to another league or organization.'
      using errcode = 'P0001', hint = 'field_not_usable_by_league';
  end if;

  if tg_op = 'INSERT' then
    v_booking := true;
  elsif new.field_id is distinct from old.field_id then
    v_booking := true;
  end if;

  if v_booking then
    select f.is_active, f.time_zone into v_is_active, v_time_zone
    from public.playing_fields f
    where f.id = new.field_id
    for share;

    if v_is_active is not true then
      raise exception 'This field is no longer in use.'
        using errcode = 'P0001', hint = 'field_not_active';
    end if;

    -- The caller read the field before this lock; a zone change committed
    -- since (update_playing_field) would book the game at the wrong local time.
    if new.time_zone is distinct from v_time_zone then
      raise exception 'This field changed. Reload and try again.'
        using errcode = 'P0001', hint = 'field_changed';
    end if;
  end if;

  return new;
end;
$$;

drop trigger league_games_guard_field on public.league_games;

create trigger league_games_guard_field
  before insert or update of field_id, league_id, scheduled_at, duration_minutes on public.league_games
  for each row execute function public.guard_league_game_field();

-- B) update_league_game -------------------------------------------------------
-- p_changes keys (written only when present, so a present null clears):
--   scheduled_at, time_zone, duration_minutes, field_id, venue_name
-- p_game_changes keys (same rule), written to both team games rows of the
-- league game: scheduled_at, time_zone, venue_name, address, latitude,
--   longitude, place_id
-- Errors (nothing is written):
--   HINT league_game_not_found; HINT league_game_not_editable (not 'scheduled')
--   HINT team_double_booked: either team has another non-cancelled league game
--     overlapping the game's new time
--   SQLSTATE 23P01 (field booked), HINT field_not_usable_by_league /
--     field_not_active / field_changed (guard_league_game_field: a game moved
--     onto a field must carry the field's time_zone)
create or replace function public.update_league_game(
  p_league_game_id uuid,
  p_changes jsonb,
  p_game_changes jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_home_team_id uuid;
  v_away_team_id uuid;
  v_league_id    uuid;
  v_game         public.league_games%rowtype;
  v_starts_at    timestamptz;
  v_ends_at      timestamptz;
begin
  p_changes := coalesce(p_changes, '{}'::jsonb);
  p_game_changes := coalesce(p_game_changes, '{}'::jsonb);
  if jsonb_typeof(p_changes) <> 'object' or jsonb_typeof(p_game_changes) <> 'object' then
    raise exception 'p_changes and p_game_changes must be JSON objects.'
      using errcode = '22023', hint = 'invalid_league_game_input';
  end if;

  -- The teams are needed for the lock order; a league game's teams never
  -- change, which is checked again under the row lock.
  select lg.home_team_id, lg.away_team_id, lg.league_id
  into v_home_team_id, v_away_team_id, v_league_id
  from public.league_games lg
  where lg.id = p_league_game_id;

  if not found then
    raise exception 'League game not found.'
      using errcode = 'P0001', hint = 'league_game_not_found';
  end if;

  perform 1
  from public.teams t
  where t.id in (v_home_team_id, v_away_team_id)
  order by t.id
  for no key update;

  -- guard_league_game_field takes these later; taking them now keeps the order.
  perform 1 from public.leagues l where l.id = v_league_id for share;

  if p_changes ? 'field_id' and p_changes->>'field_id' is not null then
    perform 1
    from public.playing_fields f
    where f.id = (p_changes->>'field_id')::uuid
    for share;
  end if;

  select lg.* into v_game
  from public.league_games lg
  where lg.id = p_league_game_id
  for update;

  if not found then
    raise exception 'League game not found.'
      using errcode = 'P0001', hint = 'league_game_not_found';
  end if;

  if v_game.home_team_id <> v_home_team_id or v_game.away_team_id <> v_away_team_id
     or v_game.league_id <> v_league_id then
    raise exception 'League game % changed while it was being edited; try again.', p_league_game_id
      using errcode = '40001';
  end if;

  if v_game.status <> 'scheduled' then
    raise exception 'Only a scheduled league game can be edited.'
      using errcode = 'P0001', hint = 'league_game_not_editable';
  end if;

  update public.league_games lg
  set scheduled_at = case when p_changes ? 'scheduled_at'
                          then (p_changes->>'scheduled_at')::timestamptz
                          else lg.scheduled_at end,
      time_zone = case when p_changes ? 'time_zone'
                       then p_changes->>'time_zone'
                       else lg.time_zone end,
      duration_minutes = case when p_changes ? 'duration_minutes'
                              then (p_changes->>'duration_minutes')::integer
                              else lg.duration_minutes end,
      field_id = case when p_changes ? 'field_id'
                      then (p_changes->>'field_id')::uuid
                      else lg.field_id end,
      venue_name = case when p_changes ? 'venue_name'
                        then p_changes->>'venue_name'
                        else lg.venue_name end
  where lg.id = p_league_game_id
  returning lg.scheduled_at, lg.ends_at into v_starts_at, v_ends_at;

  if exists (
    select 1 from public.league_games o
    where o.id <> p_league_game_id
      and o.status <> 'cancelled'
      and (o.home_team_id in (v_home_team_id, v_away_team_id)
           or o.away_team_id in (v_home_team_id, v_away_team_id))
      and tstzrange(o.scheduled_at, o.ends_at, '[)') && tstzrange(v_starts_at, v_ends_at, '[)')
  ) then
    raise exception 'A team in this league game already has a game at that time.'
      using errcode = 'P0001', hint = 'team_double_booked';
  end if;

  if p_game_changes <> '{}'::jsonb then
    update public.games g
    set scheduled_at = case when p_game_changes ? 'scheduled_at'
                            then (p_game_changes->>'scheduled_at')::timestamptz
                            else g.scheduled_at end,
        time_zone = case when p_game_changes ? 'time_zone'
                         then p_game_changes->>'time_zone'
                         else g.time_zone end,
        venue_name = case when p_game_changes ? 'venue_name'
                          then p_game_changes->>'venue_name'
                          else g.venue_name end,
        address = case when p_game_changes ? 'address'
                       then p_game_changes->>'address'
                       else g.address end,
        latitude = case when p_game_changes ? 'latitude'
                        then (p_game_changes->>'latitude')::double precision
                        else g.latitude end,
        longitude = case when p_game_changes ? 'longitude'
                         then (p_game_changes->>'longitude')::double precision
                         else g.longitude end,
        place_id = case when p_game_changes ? 'place_id'
                        then p_game_changes->>'place_id'
                        else g.place_id end
    where g.league_game_id = p_league_game_id;
  end if;
end;
$$;

comment on function public.update_league_game(uuid, jsonb, jsonb) is
  'Edits a scheduled league game and both its team games rows in one transaction, refusing a team double booking under the team locks. Service role only.';

-- C2) deactivate_playing_field ------------------------------------------------
-- Returns { deactivated, scheduled_games }: refused (nothing changes) while
-- league games of any league are scheduled on the field in the future.
create or replace function public.deactivate_playing_field(p_field_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scheduled_games integer;
begin
  perform 1
  from public.playing_fields f
  where f.id = p_field_id
  for update;

  if not found then
    raise exception 'Field not found.'
      using errcode = 'P0001', hint = 'field_not_found';
  end if;

  select count(*)::integer into v_scheduled_games
  from public.league_games lg
  where lg.field_id = p_field_id
    and lg.status = 'scheduled'
    and lg.scheduled_at > now();

  if v_scheduled_games > 0 then
    return jsonb_build_object('deactivated', false, 'scheduled_games', v_scheduled_games);
  end if;

  update public.playing_fields f
  set is_active = false
  where f.id = p_field_id;

  return jsonb_build_object('deactivated', true, 'scheduled_games', 0);
end;
$$;

comment on function public.deactivate_playing_field(uuid) is
  'Deactivates a playing field unless league games are scheduled on it in the future (then reports how many and changes nothing). Service role only.';

-- C4) update_playing_field ----------------------------------------------------
-- p_changes keys (written only when present; null clears a nullable column):
--   name, park_name, address, latitude, longitude, place_id, time_zone, notes
-- Then the field's rewritable games (league game 'scheduled' with both team
-- games rows present and 'scheduled') follow it: a changed name, park,
-- address, coordinates or place id rewrites their venue columns; a changed
-- zone moves them to the same local clock time in the new zone.
-- Returns { games_rewritten } (0 when neither the venue nor the zone changed).
-- Errors (nothing is written):
--   HINT field_not_found
--   SQLSTATE 23505: another active field of the owner has the name
--   SQLSTATE 23P01: a moved game lands on another game on the field
--   HINT field_zone_change_overlap: a moved game's team now has another
--     non-cancelled league game at that time
create or replace function public.update_playing_field(p_field_id uuid, p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old           public.playing_fields%rowtype;
  v_new           public.playing_fields%rowtype;
  v_ids           uuid[];
  v_venue_changed boolean;
  v_zone_changed  boolean;
  v_display_name  text;
begin
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'p_changes must be a JSON object.'
      using errcode = '22023', hint = 'invalid_field_input';
  end if;

  -- A zone change moves games, so their teams and leagues are locked first
  -- (lock order): the teams for the double-booking check, the leagues because
  -- guard_league_game_field takes them when a game's time changes.
  if p_changes ? 'time_zone' then
    perform 1
    from public.teams t
    where t.id in (
      select lg.home_team_id from public.league_games lg
      where lg.field_id = p_field_id and lg.status = 'scheduled'
      union
      select lg.away_team_id from public.league_games lg
      where lg.field_id = p_field_id and lg.status = 'scheduled'
    )
    order by t.id
    for no key update;

    perform 1
    from public.leagues l
    where l.id in (
      select lg.league_id from public.league_games lg
      where lg.field_id = p_field_id and lg.status = 'scheduled'
    )
    order by l.id
    for share;
  end if;

  select f.* into v_old
  from public.playing_fields f
  where f.id = p_field_id
  for update;

  if not found then
    raise exception 'Field not found.'
      using errcode = 'P0001', hint = 'field_not_found';
  end if;

  update public.playing_fields f
  set name      = case when p_changes ? 'name' then p_changes->>'name' else f.name end,
      park_name = case when p_changes ? 'park_name' then p_changes->>'park_name' else f.park_name end,
      address   = case when p_changes ? 'address' then p_changes->>'address' else f.address end,
      latitude  = case when p_changes ? 'latitude'
                       then (p_changes->>'latitude')::double precision else f.latitude end,
      longitude = case when p_changes ? 'longitude'
                       then (p_changes->>'longitude')::double precision else f.longitude end,
      place_id  = case when p_changes ? 'place_id' then p_changes->>'place_id' else f.place_id end,
      time_zone = case when p_changes ? 'time_zone' then p_changes->>'time_zone' else f.time_zone end,
      notes     = case when p_changes ? 'notes' then p_changes->>'notes' else f.notes end
  where f.id = p_field_id
  returning f.* into v_new;

  v_venue_changed := v_new.name is distinct from v_old.name
    or v_new.park_name is distinct from v_old.park_name
    or v_new.address is distinct from v_old.address
    or v_new.latitude is distinct from v_old.latitude
    or v_new.longitude is distinct from v_old.longitude
    or v_new.place_id is distinct from v_old.place_id;
  v_zone_changed := v_new.time_zone is distinct from v_old.time_zone;

  if not v_venue_changed and not v_zone_changed then
    return jsonb_build_object('games_rewritten', 0);
  end if;

  v_display_name := case
    when v_new.park_name is not null and v_new.park_name <> ''
      then v_new.park_name || ' – ' || v_new.name
    else v_new.name
  end;

  select coalesce(array_agg(r.id order by r.id), '{}'::uuid[]) into v_ids
  from (
    select lg.id
    from public.league_games lg
    join public.games h on h.id = lg.home_game_id
    join public.games a on a.id = lg.away_game_id
    where lg.field_id = p_field_id
      and lg.status = 'scheduled'
      and h.status = 'scheduled'
      and a.status = 'scheduled'
    order by lg.id
    for update of lg
    for no key update of h, a
  ) r;

  if cardinality(v_ids) = 0 then
    return jsonb_build_object('games_rewritten', 0);
  end if;

  if v_zone_changed then
    -- A game booked on the field between the pre-lock and the field lock: its
    -- teams and league are locked here (already-held rows return at once).
    perform 1
    from public.teams t
    where t.id in (
      select lg.home_team_id from public.league_games lg where lg.id = any(v_ids)
      union
      select lg.away_team_id from public.league_games lg where lg.id = any(v_ids)
    )
    order by t.id
    for no key update;

    perform 1
    from public.leagues l
    where l.id in (select lg.league_id from public.league_games lg where lg.id = any(v_ids))
    order by l.id
    for share;

    set constraints public.league_games_field_no_overlap deferred;

    update public.league_games lg
    set scheduled_at = (lg.scheduled_at at time zone coalesce(lg.time_zone, v_old.time_zone))
                         at time zone v_new.time_zone,
        time_zone = v_new.time_zone
    where lg.id = any(v_ids);

    -- Raises 23P01 here when a moved game lands on another game on the field.
    set constraints public.league_games_field_no_overlap immediate;

    if exists (
      select 1
      from public.league_games m
      join public.league_games o
        on o.id <> m.id
       and o.status <> 'cancelled'
       and (o.home_team_id in (m.home_team_id, m.away_team_id)
            or o.away_team_id in (m.home_team_id, m.away_team_id))
       and tstzrange(o.scheduled_at, o.ends_at, '[)') && tstzrange(m.scheduled_at, m.ends_at, '[)')
      where m.id = any(v_ids)
    ) then
      raise exception 'A team would have two games at once after this time zone change.'
        using errcode = 'P0001', hint = 'field_zone_change_overlap';
    end if;
  end if;

  if v_venue_changed then
    update public.league_games lg
    set venue_name = v_display_name
    where lg.id = any(v_ids);
  end if;

  update public.games g
  set venue_name   = case when v_venue_changed then v_display_name else g.venue_name end,
      address      = case when v_venue_changed then v_new.address else g.address end,
      latitude     = case when v_venue_changed then v_new.latitude else g.latitude end,
      longitude    = case when v_venue_changed then v_new.longitude else g.longitude end,
      place_id     = case when v_venue_changed then v_new.place_id else g.place_id end,
      scheduled_at = case when v_zone_changed then lg.scheduled_at else g.scheduled_at end,
      time_zone    = case when v_zone_changed then lg.time_zone else g.time_zone end
  from public.league_games lg
  where lg.id = any(v_ids)
    and g.id in (lg.home_game_id, lg.away_game_id);

  return jsonb_build_object('games_rewritten', cardinality(v_ids));
end;
$$;

comment on function public.update_playing_field(uuid, jsonb) is
  'Edits a playing field and, in the same transaction, the venue and (on a zone change) local start time of its scheduled games and their team rows. Service role only.';

-- C5) Fields follow a league into or out of an organization ------------------
-- As in 20261130000001, but a renamed field never takes a name in use: an
-- active field whose name the organization already uses gets
-- " (<league name>)", then " 2", " 3", ... while that is taken by an
-- organization field or another field of the joining league.
create or replace function public.sync_league_playing_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_field  record;
  v_base   text;
  v_name   text;
  v_suffix integer;
begin
  if new.organization_id is not distinct from old.organization_id then
    return null;
  end if;

  if old.organization_id is not null then
    if exists (
      select 1 from public.league_games lg
      where lg.league_id = new.id
        and lg.status = 'scheduled'
        and lg.scheduled_at > now()
        and lg.field_id is not null
    ) then
      raise exception 'Move or cancel this league''s scheduled games on organization fields first.'
        using errcode = 'P0001', hint = 'league_has_games_on_organization_fields';
    end if;

    update public.league_games lg
    set field_id = null
    where lg.league_id = new.id
      and lg.field_id is not null;
  end if;

  if new.organization_id is not null then
    for v_field in
      select f.id, f.name, f.is_active
      from public.playing_fields f
      where f.league_id = new.id
      order by f.created_at, f.id
      for update
    loop
      v_name := v_field.name;

      if v_field.is_active and exists (
        select 1 from public.playing_fields o
        where o.organization_id = new.organization_id
          and o.is_active
          and lower(o.name) = lower(v_field.name)
      ) then
        v_base := v_field.name || ' (' || new.name || ')';
        v_name := v_base;
        v_suffix := 1;
        while exists (
          select 1 from public.playing_fields o
          where o.is_active
            and o.id <> v_field.id
            and (o.organization_id = new.organization_id or o.league_id = new.id)
            and lower(o.name) = lower(v_name)
        ) loop
          v_suffix := v_suffix + 1;
          v_name := v_base || ' ' || v_suffix;
        end loop;
      end if;

      update public.playing_fields f
      set organization_id = new.organization_id,
          league_id       = null,
          name            = v_name
      where f.id = v_field.id;
    end loop;
  end if;

  return null;
end;
$$;

-- Privileges -------------------------------------------------------------------
revoke execute on function public.guard_league_game_field() from public, anon, authenticated;
revoke execute on function public.sync_league_playing_fields() from public, anon, authenticated;

revoke execute on function public.replace_league_schedule_draft(uuid, text, jsonb, jsonb, uuid) from public, anon, authenticated;
revoke execute on function public.save_league_schedule_draft_game(uuid, uuid, jsonb, uuid) from public, anon, authenticated;
revoke execute on function public.remove_league_schedule_draft_game(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.discard_league_schedule_draft(uuid, uuid, integer) from public, anon, authenticated;
revoke execute on function public.create_league_games(uuid, text, uuid, jsonb, uuid, integer) from public, anon, authenticated;
revoke execute on function public.update_league_game(uuid, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.deactivate_playing_field(uuid) from public, anon, authenticated;
revoke execute on function public.update_playing_field(uuid, jsonb) from public, anon, authenticated;

grant execute on function public.replace_league_schedule_draft(uuid, text, jsonb, jsonb, uuid) to service_role;
grant execute on function public.save_league_schedule_draft_game(uuid, uuid, jsonb, uuid) to service_role;
grant execute on function public.remove_league_schedule_draft_game(uuid, uuid, uuid) to service_role;
grant execute on function public.discard_league_schedule_draft(uuid, uuid, integer) to service_role;
grant execute on function public.create_league_games(uuid, text, uuid, jsonb, uuid, integer) to service_role;
grant execute on function public.update_league_game(uuid, jsonb, jsonb) to service_role;
grant execute on function public.deactivate_playing_field(uuid) to service_role;
grant execute on function public.update_playing_field(uuid, jsonb) to service_role;
