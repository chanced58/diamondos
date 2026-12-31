-- The Free plan's game limit, enforced where games are written
-- (docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md, "The game limit").
--
-- A team without the `unlimited_games` feature (Free, see 20270104000001) has
-- at most 10 games in a calendar year (FREE_GAME_LIMIT in @baseball/shared).
-- Coaches may write `games` directly under RLS, so a BEFORE trigger checks
-- the web services, the phone and direct writes alike. Two hand-made writes
-- still get past it (a known, accepted gap): one that sets league_game_id on a
-- game, and un-cancelling a cancelled game that has a play.
--
-- A game's year is that of its local day (private.game_local_day: in its own
-- time zone, UTC when it has none or the zone is unknown). A game counts,
-- played or not, unless it is a league game (league_game_id: the league
-- scheduled it) or is cancelled with no plays recorded.
--
-- Only a write that puts one more counted game in a team's year is checked: a
-- new game, one un-cancelled, or one moved into the year or to the team. A
-- game that already counted there passes, so a team over the limit after a
-- downgrade keeps, edits, scores and finishes every game it has. Nothing
-- fires when a deleted league game clears its games' league_game_id (the
-- foreign key's `on delete set null`), so that is never refused either; those
-- games count from then on.
--
-- A dual scorekeeping mirror game (inserted with paired_game_id by the web's
-- service role) counts for its team but is never refused, since that team
-- didn't ask for it. A signed-in coach can't pass the limit by pairing a game.
--
-- The check takes a per-team transaction advisory lock, then recounts and
-- refuses (P0001, HINT `game_limit_reached`, DETAIL the year). The second of
-- two racing writes waits, then counts the first (each statement of the
-- trigger function reads a fresh snapshot under READ COMMITTED, PostgREST's
-- level), as does each row of a multi-row insert.

-- 1) The count ----------------------------------------------------------------
create or replace function private.team_games_in_year(p_team_id uuid, p_year integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.games g
  where g.team_id = p_team_id
    and g.league_game_id is null
    and extract(year from private.game_local_day(g.scheduled_at, g.time_zone)) = p_year
    and (
      g.status <> 'cancelled'
      or exists (select 1 from public.game_events ge where ge.game_id = g.id)
    );
$$;

comment on function private.team_games_in_year(uuid, integer) is
  'Games that count toward a team''s yearly limit: on its schedule in that year (each game''s local day), league games and cancelled games with no plays aside.';

revoke execute on function private.team_games_in_year(uuid, integer) from public, anon, authenticated;

-- 2) What the web shows ---------------------------------------------------------
create or replace function public.team_game_usage(p_team_id uuid, p_year integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when private.team_has_feature(p_team_id, 'unlimited_games') then null
    else private.team_games_in_year(p_team_id, p_year)
  end;
$$;

comment on function public.team_game_usage(uuid, integer) is
  'Games a team has used of its yearly limit; null when its plan includes unlimited games. Service role only.';

revoke execute on function public.team_game_usage(uuid, integer) from public, anon, authenticated;
grant execute on function public.team_game_usage(uuid, integer) to service_role;

-- 3) The check ------------------------------------------------------------------
create or replace function private.guard_team_game_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- FREE_GAME_LIMIT in @baseball/shared (packages/shared/src/constants/tiers.ts).
  v_limit constant integer := 10;
  v_year  integer;
begin
  -- Only a game that counts can take a place. (A new game has no plays.)
  if new.league_game_id is not null
     or (new.status = 'cancelled'
         and not exists (select 1 from public.game_events ge where ge.game_id = new.id)) then
    return new;
  end if;
  v_year := extract(year from private.game_local_day(new.scheduled_at, new.time_zone))::integer;

  -- A game that already counted for the team in that year keeps its place. One
  -- that didn't isn't in the recount below, which reads its stored row.
  if tg_op = 'UPDATE'
     and old.team_id = new.team_id
     and old.league_game_id is null
     and extract(year from private.game_local_day(old.scheduled_at, old.time_zone))::integer = v_year
     and (old.status <> 'cancelled'
          or exists (select 1 from public.game_events ge where ge.game_id = old.id)) then
    return new;
  end if;

  -- A mirror game: see the header.
  if tg_op = 'INSERT'
     and new.paired_game_id is not null
     and coalesce(auth.role(), 'service_role') = 'service_role' then
    return new;
  end if;

  if private.team_has_feature(new.team_id, 'unlimited_games') then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('team_games:' || new.team_id::text, 0));

  if private.team_games_in_year(new.team_id, v_year) >= v_limit then
    raise exception 'This team''s plan includes % games a year, and % is full. Upgrade to add more.', v_limit, v_year
      using errcode = 'P0001', hint = 'game_limit_reached', detail = v_year::text;
  end if;
  return new;
end;
$$;

comment on function private.guard_team_game_limit() is
  'Trigger function: refuses a games write that puts one more game in a team''s calendar year when the year is full and the team lacks unlimited_games (HINT game_limit_reached, DETAIL the year).';

revoke execute on function private.guard_team_game_limit() from public, anon, authenticated;

drop trigger if exists games_guard_team_game_limit on public.games;
create trigger games_guard_team_game_limit
  before insert or update of team_id, scheduled_at, time_zone, status on public.games
  for each row
  execute function private.guard_team_game_limit();
