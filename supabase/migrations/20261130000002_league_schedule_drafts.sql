-- Schedule drafts and atomic league game creation.
--
-- league_schedule_drafts       a league's generated schedule before it is
--                              published; at most one open ('draft') per league
-- league_schedule_draft_games  the draft's games; they book nothing (they are
--                              not league_games), so nobody else sees them
-- create_league_games          inserts a batch of league games, each with its
--                              two team games rows, in one transaction, and
--                              optionally marks the draft they came from
--                              published
--
-- Drafts are written by the service role only (no write policies); league
-- staff read their league's drafts.

-- 1) league_schedule_drafts --------------------------------------------------
create table public.league_schedule_drafts (
  id            uuid primary key default gen_random_uuid(),
  league_id     uuid not null references public.leagues(id) on delete cascade,
  season        text not null,
  settings      jsonb not null,
  status        text not null default 'draft'
                  check (status in ('draft', 'published', 'discarded')),
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  published_at  timestamptz
);

comment on table public.league_schedule_drafts is
  'A league''s schedule before it is published. One open draft per league. Written by the service role only.';
comment on column public.league_schedule_drafts.season is
  'League season label the schedule is for (league_games.season once published).';
comment on column public.league_schedule_drafts.settings is
  'Schedule settings the draft was generated from, validated by the shared zod schema.';
comment on column public.league_schedule_drafts.status is
  'draft (open), published (its games were created by create_league_games) or discarded.';
comment on column public.league_schedule_drafts.published_at is
  'When the draft was published; null otherwise.';

create unique index uq_league_schedule_drafts_one_open
  on public.league_schedule_drafts (league_id)
  where status = 'draft';

create index idx_league_schedule_drafts_league_id
  on public.league_schedule_drafts (league_id);

create trigger trg_league_schedule_drafts_touch_updated_at
  before update on public.league_schedule_drafts
  for each row execute function public.touch_league_snapshot_updated_at();

-- 2) league_schedule_draft_games ---------------------------------------------
create table public.league_schedule_draft_games (
  id                uuid primary key default gen_random_uuid(),
  draft_id          uuid not null references public.league_schedule_drafts(id) on delete cascade,
  home_team_id      uuid not null references public.teams(id) on delete cascade,
  away_team_id      uuid not null references public.teams(id) on delete cascade,
  field_id          uuid references public.playing_fields(id) on delete set null,
  starts_at         timestamptz not null,
  duration_minutes  integer not null
    constraint league_schedule_draft_games_duration_minutes_range check (duration_minutes between 30 and 480),
  constraint league_schedule_draft_games_distinct_teams check (home_team_id <> away_team_id)
);

comment on table public.league_schedule_draft_games is
  'A game in a schedule draft. Books nothing until the draft is published. Written by the service role only.';
comment on column public.league_schedule_draft_games.field_id is
  'The playing field planned for the game; null for none.';
comment on column public.league_schedule_draft_games.starts_at is 'Planned first-pitch time (UTC).';
comment on column public.league_schedule_draft_games.duration_minutes is
  'Planned length of the game in minutes (30 to 480).';

create index idx_league_schedule_draft_games_draft_id
  on public.league_schedule_draft_games (draft_id, starts_at);

-- 3) RLS: league staff read; no client writes ---------------------------------
alter table public.league_schedule_drafts enable row level security;
alter table public.league_schedule_draft_games enable row level security;

create policy league_schedule_drafts_select_league_staff on public.league_schedule_drafts
  for select to authenticated
  using (public.is_league_staff(league_id, auth.uid()));

create policy league_schedule_draft_games_select_league_staff on public.league_schedule_draft_games
  for select to authenticated
  using (
    exists (
      select 1 from public.league_schedule_drafts d
      where d.id = league_schedule_draft_games.draft_id
        and public.is_league_staff(d.league_id, auth.uid())
    )
  );

-- 4) create_league_games -------------------------------------------------------
-- p_games is a JSON array; each element:
--   home_team_id, away_team_id, scheduled_at, time_zone, duration_minutes,
--   field_id, venue_name, address, latitude, longitude, place_id,
--   home_season_id, away_season_id,
--   home_opponent_team_id (the away team's league roster record, set on the
--   home row), away_opponent_team_id (the home team's, set on the away row).
-- Each element becomes a league_games row plus the home and away games rows,
-- paired and back-linked as createLeagueGame does. Returns
-- [{ league_game_id, home_game_id, away_game_id }] in input order.
--
-- Errors abort the whole call (nothing is created):
--   HINT team_double_booked, DETAIL = the element's 0-based index: either team
--     already has a non-cancelled league game overlapping the element's time
--     (earlier elements of the same call included)
--   SQLSTATE 23P01: the field is booked at that time (league_games_field_no_overlap)
--   HINT field_not_usable_by_league: the field is not one the league can use
--   HINT invalid_league_game_input, DETAIL = the index: a required key is missing
--     (teams, start, length, both seasons, both roster records)
--   HINT invalid_league_game_input, no DETAIL: p_draft_id is a draft of another
--     league or of a season other than p_season
--   HINT draft_not_open: p_draft_id is not an open draft
--
-- Callers authorize the actor (league admin) and validate the teams; the
-- function is executable by the service role only. ends_at is set by the
-- league_games_set_ends_at trigger.
create or replace function public.create_league_games(
  p_league_id uuid,
  p_season text,
  p_actor uuid,
  p_games jsonb,
  p_draft_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_draft_status    text;
  v_draft_league_id uuid;
  v_draft_season    text;
  v_element       jsonb;
  v_index          integer;
  v_home_team_id   uuid;
  v_away_team_id   uuid;
  v_starts_at      timestamptz;
  v_duration       integer;
  v_ends_at        timestamptz;
  v_home_name      text;
  v_away_name      text;
  v_league_game_id uuid;
  v_home_game_id   uuid;
  v_away_game_id   uuid;
  v_result         jsonb := '[]'::jsonb;
begin
  if p_games is null or jsonb_typeof(p_games) <> 'array' then
    raise exception 'p_games must be a JSON array.'
      using errcode = '22023', hint = 'invalid_league_game_input';
  end if;

  if p_draft_id is not null then
    select d.status, d.league_id, d.season
    into v_draft_status, v_draft_league_id, v_draft_season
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

    update public.league_schedule_drafts
    set status = 'published', published_at = now()
    where id = p_draft_id;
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

comment on function public.create_league_games(uuid, text, uuid, jsonb, uuid) is
  'Creates a batch of league games, each with its paired home and away games rows, in one transaction; optionally marks the schedule draft published. Service role only.';

revoke execute on function public.create_league_games(uuid, text, uuid, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.create_league_games(uuid, text, uuid, jsonb, uuid) to service_role;
