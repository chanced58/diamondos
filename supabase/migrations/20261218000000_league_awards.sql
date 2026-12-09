-- League awards: a hand-entered League Champion per season and the league's
-- own player or team awards (MVP, Cy Young, Sportsmanship…).
--
-- league_awards          award types; every league has one built-in
--                        League Champion row (a team award) that can't be
--                        deleted, renamed or retyped
-- league_award_winners   who won an award in a season; several per award and
--                        season, one champion per season. Player and team
--                        references are on delete set null, with name copies
--                        written at every save, so a deleted row still reads
-- league_award_seasons   seasons a league admin added for history DiamondOS
--                        has no data for (e.g. a 2015 champion)
--
-- Every read and write goes through service-role services (League Admin →
-- Awards, the league home, /l/[slug]/awards), so RLS is on with no policies.
--
-- Apply before deploying the web code that reads them.

-- 1) Award types ------------------------------------------------------------------
create table public.league_awards (
  id           uuid primary key default gen_random_uuid(),
  league_id    uuid not null references public.leagues (id) on delete cascade,
  name         text not null check (name = btrim(name) and char_length(name) between 1 and 60),
  description  text not null default '' check (char_length(description) <= 200),
  recipient    text not null check (recipient in ('player', 'team')),
  is_champion  boolean not null default false,
  sort_order   integer not null default 0,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint league_awards_champion_shape
    check (not is_champion or (recipient = 'team' and name = 'League Champion'))
);

comment on table public.league_awards is
  'A league''s award types. One built-in League Champion row per league (is_champion). Service role only.';
comment on column public.league_awards.sort_order is
  'Display order of the custom awards; the champion always shows first.';

create unique index league_awards_league_name_key on public.league_awards (league_id, lower(name));
create unique index league_awards_one_champion on public.league_awards (league_id) where is_champion;
create index idx_league_awards_league_order on public.league_awards (league_id, sort_order);

create trigger trg_league_awards_touch_updated_at
  before update on public.league_awards
  for each row execute function public.touch_league_snapshot_updated_at();

alter table public.league_awards enable row level security;
revoke all on public.league_awards from anon, authenticated;

-- 2) Winners ----------------------------------------------------------------------
create table public.league_award_winners (
  id                 uuid primary key default gen_random_uuid(),
  league_id          uuid not null references public.leagues (id) on delete cascade,
  award_id           uuid not null references public.league_awards (id) on delete cascade,
  award_is_champion  boolean not null default false,
  award_recipient    text not null default 'team' check (award_recipient in ('player', 'team')),
  season             text not null check (season = btrim(season) and char_length(season) between 1 and 60),
  player_id          uuid references public.players (id) on delete set null,
  player_name        text not null default '',
  team_id            uuid references public.teams (id) on delete set null,
  opponent_team_id   uuid references public.opponent_teams (id) on delete set null,
  team_name          text not null,
  note               text not null default '' check (char_length(note) <= 200),
  created_by         uuid references auth.users (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint league_award_winners_one_team check (num_nonnulls(team_id, opponent_team_id) <= 1)
);

comment on table public.league_award_winners is
  'Winners of a league award in a season. award_is_champion and award_recipient are copied from the award '
  'by a trigger; player_name and team_name are copies written at every save. Service role only.';

create unique index league_award_winners_one_champion
  on public.league_award_winners (award_id, season) where award_is_champion;
create unique index league_award_winners_player_once
  on public.league_award_winners (award_id, season, player_id) where player_id is not null;
create unique index league_award_winners_team_once
  on public.league_award_winners (award_id, season, coalesce(team_id, opponent_team_id))
  where award_recipient = 'team' and coalesce(team_id, opponent_team_id) is not null;
create index idx_league_award_winners_league on public.league_award_winners (league_id, season);
create index idx_league_award_winners_award on public.league_award_winners (award_id);
create index idx_league_award_winners_player on public.league_award_winners (player_id) where player_id is not null;
create index idx_league_award_winners_team on public.league_award_winners (team_id) where team_id is not null;
create index idx_league_award_winners_opponent_team
  on public.league_award_winners (opponent_team_id) where opponent_team_id is not null;

create trigger trg_league_award_winners_touch_updated_at
  before update on public.league_award_winners
  for each row execute function public.touch_league_snapshot_updated_at();

alter table public.league_award_winners enable row level security;
revoke all on public.league_award_winners from anon, authenticated;

-- 3) Added seasons ----------------------------------------------------------------
create table public.league_award_seasons (
  id          uuid primary key default gen_random_uuid(),
  league_id   uuid not null references public.leagues (id) on delete cascade,
  season      text not null check (season = btrim(season) and char_length(season) between 1 and 60),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);

comment on table public.league_award_seasons is
  'Seasons a league admin added on League Admin → Awards for history with no data in DiamondOS. Service role only.';

create unique index league_award_seasons_league_season_key
  on public.league_award_seasons (league_id, lower(season));

alter table public.league_award_seasons enable row level security;
revoke all on public.league_award_seasons from anon, authenticated;

-- 4) The built-in champion --------------------------------------------------------
create or replace function public.create_league_champion_award()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.league_awards (league_id, name, recipient, is_champion, sort_order)
  values (new.id, 'League Champion', 'team', true, 0)
  on conflict do nothing;
  return new;
end;
$$;

comment on function public.create_league_champion_award() is
  'Trigger function: every new league gets its built-in League Champion award.';

create trigger leagues_create_champion_award
  after insert on public.leagues
  for each row execute function public.create_league_champion_award();

insert into public.league_awards (league_id, name, recipient, is_champion, sort_order)
select l.id, 'League Champion', 'team', true, 0
from public.leagues l
where not exists (select 1 from public.league_awards a where a.league_id = l.id and a.is_champion);

create or replace function public.guard_league_award_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- A league being deleted takes its champion along: the league row is gone by the time the cascade runs.
    if old.is_champion and exists (select 1 from public.leagues where id = old.league_id) then
      raise exception 'League Champion is built in and can''t be changed or deleted.'
        using errcode = 'P0001', hint = 'award_champion_built_in';
    end if;
    return old;
  end if;

  if (old.is_champion or new.is_champion)
     and (new.name is distinct from old.name
          or new.recipient is distinct from old.recipient
          or new.is_champion is distinct from old.is_champion
          or new.league_id is distinct from old.league_id) then
    raise exception 'League Champion is built in and can''t be changed or deleted.'
      using errcode = 'P0001', hint = 'award_champion_built_in';
  end if;

  if new.league_id is distinct from old.league_id then
    raise exception 'An award can''t move to another league.'
      using errcode = 'P0001', hint = 'award_winner_league_mismatch';
  end if;

  if new.recipient is distinct from old.recipient
     and exists (select 1 from public.league_award_winners w where w.award_id = old.id) then
    raise exception 'An award''s “Given to” can''t change once it has winners.'
      using errcode = 'P0001', hint = 'award_recipient_locked';
  end if;
  return new;
end;
$$;

comment on function public.guard_league_award_change() is
  'Trigger function: the League Champion award is built in, and an award''s recipient is fixed once it has winners.';

create trigger league_awards_guard_change
  before update or delete on public.league_awards
  for each row execute function public.guard_league_award_change();

-- 5) Winner rules -----------------------------------------------------------------
create or replace function public.guard_league_award_winner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_award public.league_awards%rowtype;
begin
  -- FOR SHARE: a concurrent change of the award's recipient waits for this winner (and its
  -- lock check then sees it), or this insert waits for the change and reads the new recipient.
  select * into v_award from public.league_awards where id = new.award_id for share;
  if not found then
    return new; -- the foreign key reports it
  end if;

  if new.league_id is distinct from v_award.league_id then
    raise exception 'A winner must be in its award''s league.'
      using errcode = 'P0001', hint = 'award_winner_league_mismatch';
  end if;

  new.award_is_champion := v_award.is_champion;
  new.award_recipient := v_award.recipient;

  -- A delete of the winning player or team nulls its id (on delete set null): the
  -- winner keeps its name copy, so don't hold that update to the save-time shape.
  if tg_op = 'UPDATE'
     and new.award_id = old.award_id
     and (new.player_id is null or new.player_id is not distinct from old.player_id)
     and (new.team_id is null or new.team_id is not distinct from old.team_id)
     and (new.opponent_team_id is null or new.opponent_team_id is not distinct from old.opponent_team_id)
     and (new.player_id is distinct from old.player_id
          or new.team_id is distinct from old.team_id
          or new.opponent_team_id is distinct from old.opponent_team_id) then
    return new;
  end if;

  if num_nonnulls(new.team_id, new.opponent_team_id) <> 1
     or (v_award.recipient = 'player' and new.player_id is null)
     or (v_award.recipient = 'team' and new.player_id is not null) then
    raise exception 'A player award needs a player, and a team award no player, and every winner one team.'
      using errcode = 'P0001', hint = 'award_winner_shape';
  end if;
  return new;
end;
$$;

comment on function public.guard_league_award_winner() is
  'Trigger function: a winner is in its award''s league, names a player exactly for a player award, and one team; '
  'copies award_is_champion and award_recipient from the award.';

create trigger league_award_winners_guard
  before insert or update on public.league_award_winners
  for each row execute function public.guard_league_award_winner();

-- 6) Add and reorder --------------------------------------------------------------
create or replace function public.insert_league_award(
  p_league_id uuid,
  p_name text,
  p_description text,
  p_recipient text,
  p_actor uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_sort integer;
  v_id uuid;
begin
  -- The lock move_league_award takes: one add or move at a time per league.
  perform pg_advisory_xact_lock(hashtextextended('league_awards:' || p_league_id::text, 0));

  select count(*)::integer, coalesce(max(sort_order) + 1, 0)
    into v_count, v_sort
    from public.league_awards
   where league_id = p_league_id and not is_champion;
  if v_count >= 30 then
    raise exception 'A league can have at most 30 awards.'
      using errcode = 'P0001', hint = 'award_limit_reached';
  end if;

  insert into public.league_awards (league_id, name, description, recipient, sort_order, created_by)
  values (p_league_id, p_name, coalesce(p_description, ''), p_recipient, v_sort, p_actor)
  returning id into v_id;
  return v_id;
end;
$$;

comment on function public.insert_league_award(uuid, text, text, text, uuid) is
  'Adds a custom league award last in order, refusing past 30 (HINT award_limit_reached), '
  'under the per-league lock move_league_award takes. Service role only.';

revoke all on function public.insert_league_award(uuid, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.insert_league_award(uuid, text, text, text, uuid) to service_role;

create or replace function public.move_league_award(
  p_award_id uuid,
  p_direction text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_league_id uuid;
  v_is_champion boolean;
  v_ids uuid[];
  v_from integer;
  v_to integer;
  v_swap uuid;
begin
  if p_direction is null or p_direction not in ('up', 'down') then
    raise exception 'Unknown direction.' using errcode = '22023';
  end if;

  select league_id, is_champion into v_league_id, v_is_champion
    from public.league_awards where id = p_award_id;
  if not found then
    return;
  end if;
  if v_is_champion then
    raise exception 'League Champion is built in and can''t be changed or deleted.'
      using errcode = 'P0001', hint = 'award_champion_built_in';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('league_awards:' || v_league_id::text, 0));

  select array_agg(id order by sort_order, created_at, id) into v_ids
    from public.league_awards
   where league_id = v_league_id and not is_champion;

  v_from := array_position(v_ids, p_award_id);
  if v_from is null then
    return;
  end if;
  v_to := case p_direction when 'up' then v_from - 1 else v_from + 1 end;
  if v_to between 1 and cardinality(v_ids) then
    v_swap := v_ids[v_from];
    v_ids[v_from] := v_ids[v_to];
    v_ids[v_to] := v_swap;
  end if;

  -- Renumber the whole list 0..n-1 in one statement.
  update public.league_awards a
     set sort_order = (o.ordinality - 1)::integer
    from unnest(v_ids) with ordinality as o(id, ordinality)
   where a.id = o.id and a.sort_order is distinct from (o.ordinality - 1)::integer;
end;
$$;

comment on function public.move_league_award(uuid, text) is
  'Moves a custom league award up or down and renumbers the list, one add or move at a time per league. Service role only.';

revoke all on function public.move_league_award(uuid, text) from public, anon, authenticated;
grant execute on function public.move_league_award(uuid, text) to service_role;

revoke all on function public.create_league_champion_award() from public, anon, authenticated;
revoke all on function public.guard_league_award_change() from public, anon, authenticated;
revoke all on function public.guard_league_award_winner() from public, anon, authenticated;
