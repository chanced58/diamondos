-- Resetting a cancelled game takes a place under the Free game limit
-- (docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md, "The game limit").
--
-- A cancelled game counts toward the limit (20270104000002) only when plays
-- were recorded in it. "Has plays" was "has any event", but Reset appends its
-- `game_reset` event before it puts the game back to scheduled, so an unplayed
-- cancelled game looked played by the time the trigger ran, and the limit was
-- skipped: ten games, cancel one, add another, reset the first made eleven.
--
-- A `game_reset` is not a play, so it no longer counts as one. A game with
-- plays from before a reset still has them (the log is append-only), and
-- keeps its place as before.

create or replace function private.game_has_plays(p_game_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.game_events ge
    where ge.game_id = p_game_id and ge.event_type <> 'game_reset'
  );
$$;

comment on function private.game_has_plays(uuid) is
  'Whether anything but a reset was ever recorded in the game.';

revoke execute on function private.game_has_plays(uuid) from public, anon, authenticated;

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
    and (g.status <> 'cancelled' or private.game_has_plays(g.id));
$$;

revoke execute on function private.team_games_in_year(uuid, integer) from public, anon, authenticated;

-- As in 20270104000002, with private.game_has_plays in both checks.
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
     or (new.status = 'cancelled' and not private.game_has_plays(new.id)) then
    return new;
  end if;
  v_year := extract(year from private.game_local_day(new.scheduled_at, new.time_zone))::integer;

  -- A game that already counted for the team in that year keeps its place. One
  -- that didn't isn't in the recount below, which reads its stored row.
  if tg_op = 'UPDATE'
     and old.team_id = new.team_id
     and old.league_game_id is null
     and extract(year from private.game_local_day(old.scheduled_at, old.time_zone))::integer = v_year
     and (old.status <> 'cancelled' or private.game_has_plays(old.id)) then
    return new;
  end if;

  -- A mirror game: see the header of 20270104000002.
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

revoke execute on function private.guard_team_game_limit() from public, anon, authenticated;
