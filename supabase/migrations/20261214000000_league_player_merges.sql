-- Combine league players (see CLAUDE.md LeaguePlayerCombine).
--
-- A league admin combines a duplicate player record (source) into the player
-- whose league page they are on (target), for all of the duplicate's seasons
-- (seasons null: now and later) or for the named snapshot seasons. Nothing
-- recorded changes: the league snapshot rebuilds credit the duplicate's lines
-- in those seasons to the kept player. Undo stamps undone_at.
--
-- Service role only (RLS on, no policies); writes go through the two
-- functions below, which take a per-league advisory lock so concurrent
-- combines check against each other.

create table public.league_player_merges (
  id               uuid primary key default gen_random_uuid(),
  league_id        uuid not null references public.leagues(id) on delete cascade,
  source_player_id uuid not null references public.players(id) on delete cascade,
  target_player_id uuid not null references public.players(id) on delete cascade,
  seasons          text[],
  -- Null once the admin's account is deleted; the combine stays.
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  undone_at        timestamptz,
  undone_by        uuid references auth.users(id) on delete set null,
  constraint league_player_merges_not_self check (source_player_id <> target_player_id),
  constraint league_player_merges_seasons_not_empty check (seasons is null or cardinality(seasons) > 0)
);

comment on table public.league_player_merges is
  'Combines of a duplicate player record into a kept player, per league, for all seasons (null) or the named snapshot seasons. Applied by the league snapshot rebuilds; service role only.';

create index league_player_merges_active_idx
  on public.league_player_merges (league_id)
  where undone_at is null;

alter table public.league_player_merges enable row level security;
revoke all on public.league_player_merges from anon, authenticated;

-- Whether two season lists share a season; null means every season.
create or replace function private.player_merge_seasons_overlap(p_a text[], p_b text[])
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_a is null or p_b is null or p_a && p_b;
$$;

create or replace function public.create_league_player_merge(
  p_league_id uuid,
  p_source uuid,
  p_target uuid,
  p_seasons text[],
  p_actor uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source record;
  v_target record;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('league_player_merges:' || p_league_id::text));

  if p_source = p_target then
    raise exception 'Pick a different player.' using errcode = 'P0001', hint = 'merge_same_player';
  end if;

  select is_guest_only, user_id into v_source from public.players where id = p_source;
  if not found then
    raise exception 'Player not found.' using errcode = 'P0001', hint = 'merge_player_not_found';
  end if;
  select is_guest_only, user_id into v_target from public.players where id = p_target;
  if not found then
    raise exception 'Player not found.' using errcode = 'P0001', hint = 'merge_player_not_found';
  end if;

  if coalesce(v_source.is_guest_only, false) or coalesce(v_target.is_guest_only, false) then
    raise exception 'Guest players can''t be combined.' using errcode = 'P0001', hint = 'merge_guest_player';
  end if;

  if v_source.user_id is not null and v_target.user_id is not null and v_source.user_id <> v_target.user_id then
    raise exception 'These records belong to two different app accounts.'
      using errcode = 'P0001', hint = 'merge_different_accounts';
  end if;

  if v_source.user_id is not null and v_target.user_id is null then
    raise exception 'The duplicate has an app account; combine the other record into it instead.'
      using errcode = 'P0001', hint = 'merge_source_has_account';
  end if;

  if exists (
    select 1
    from public.league_player_merges m
    where m.league_id = p_league_id
      and m.source_player_id = p_source
      and m.undone_at is null
      and private.player_merge_seasons_overlap(m.seasons, p_seasons)
  ) then
    raise exception 'Some of these seasons are already combined into another player.'
      using errcode = 'P0001', hint = 'merge_seasons_overlap';
  end if;

  -- Following active combines from the kept player, for any of these
  -- seasons, must never lead back to the duplicate.
  if exists (
    with recursive chain(player_id, depth) as (
      select p_target, 0
      union
      select m.target_player_id, c.depth + 1
      from chain c
      join public.league_player_merges m
        on m.source_player_id = c.player_id
       and m.league_id = p_league_id
       and m.undone_at is null
       and private.player_merge_seasons_overlap(m.seasons, p_seasons)
      where c.depth < 50
    )
    select 1 from chain where player_id = p_source
  ) then
    raise exception 'That would combine these players into each other.'
      using errcode = 'P0001', hint = 'merge_cycle';
  end if;

  insert into public.league_player_merges (league_id, source_player_id, target_player_id, seasons, created_by)
  values (p_league_id, p_source, p_target, p_seasons, p_actor)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.undo_league_player_merge(
  p_league_id uuid,
  p_merge_id uuid,
  p_actor uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext('league_player_merges:' || p_league_id::text));

  update public.league_player_merges
     set undone_at = now(), undone_by = p_actor
   where id = p_merge_id
     and league_id = p_league_id
     and undone_at is null;
  if not found then
    raise exception 'This combine was already undone.' using errcode = 'P0001', hint = 'merge_not_found';
  end if;
end;
$$;

revoke all on function public.create_league_player_merge(uuid, uuid, uuid, text[], uuid) from public, anon, authenticated;
revoke all on function public.undo_league_player_merge(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function private.player_merge_seasons_overlap(text[], text[]) from public, anon, authenticated;
grant execute on function public.create_league_player_merge(uuid, uuid, uuid, text[], uuid) to service_role;
grant execute on function public.undo_league_player_merge(uuid, uuid, uuid) to service_role;
grant execute on function private.player_merge_seasons_overlap(text[], text[]) to service_role;
