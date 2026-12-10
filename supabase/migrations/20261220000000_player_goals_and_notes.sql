-- Player goals and notes: season goals (coach or player set, optionally tied to a
-- stat), personal goals (the player's own, across teams), a per-team hide switch for
-- personal goals, and notes in a shared player section or a coach-only section.
-- Also records who last edited a recruiting profile (player_profiles.updated_by), which a
-- signed-in writer can't set to anyone but themselves.
--
-- player_season_goals                 goals for one player, team and season
-- player_personal_goals               goals owned by the player's login, not a team
-- player_personal_goal_hidden_teams   a team the player hides personal goals from
-- player_notes                        notes on a player, optionally on one goal
--
-- Every read and write goes through service-role services (the rules span team
-- roles, parent links, logins and a private section), so RLS is on with no policies.
--
-- Goals are soft-deleted (deleted_at) so Undo can restore one with its id, status and
-- notes; the services purge a player's goals deleted more than 10 minutes ago (the undo
-- window, GOAL_UNDO_WINDOW_MS), and only then do its notes lose the link (on delete set null).
--
-- Apply before deploying the web code that reads them.

-- 1) Season goals -----------------------------------------------------------------
create table public.player_season_goals (
  id               uuid primary key default gen_random_uuid(),
  team_id          uuid not null references public.teams (id) on delete cascade,
  player_id        uuid not null references public.players (id) on delete cascade,
  season_id        uuid not null references public.seasons (id) on delete cascade,
  title            text not null check (char_length(title) between 1 and 120),
  details          text check (char_length(details) <= 1000),
  category         text not null check (category in (
    'hitting', 'pitching', 'fielding_catching', 'baserunning',
    'athleticism', 'attitude', 'academic', 'other')),
  metric           text,
  target_value     numeric,
  status           text not null default 'active' check (status in ('active', 'achieved', 'dropped')),
  sort_order       smallint not null default 0,
  created_by       uuid references auth.users (id) on delete set null,
  created_by_role  text not null check (created_by_role in ('coach', 'player')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  constraint player_season_goals_metric_target check ((metric is null) = (target_value is null))
);

comment on table public.player_season_goals is
  'A goal for one player on one team in one season, optionally tied to a stat metric. Service role only.';
comment on column public.player_season_goals.created_by_role is
  'coach or player; decides who may edit the goal.';
comment on column public.player_season_goals.deleted_at is
  'Set when the goal is deleted; null while live. Restorable for the undo window, then purged.';

create index idx_player_season_goals_player
  on public.player_season_goals (team_id, player_id, season_id, sort_order);

create or replace function public.player_season_goals_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.seasons s where s.id = new.season_id and s.team_id = new.team_id
  ) then
    raise exception 'The season does not belong to the team.'
      using errcode = 'P0001', hint = 'season_not_on_team';
  end if;
  return new;
end;
$$;

create trigger trg_player_season_goals_guard
  before insert or update of team_id, season_id on public.player_season_goals
  for each row execute function public.player_season_goals_guard();

create trigger trg_player_season_goals_touch_updated_at
  before update on public.player_season_goals
  for each row execute function public.touch_league_snapshot_updated_at();

alter table public.player_season_goals enable row level security;
revoke all on public.player_season_goals from anon, authenticated;

-- 2) Personal goals ---------------------------------------------------------------
create table public.player_personal_goals (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 120),
  details      text check (char_length(details) <= 1000),
  target_date  date,
  status       text not null default 'active' check (status in ('active', 'achieved', 'dropped')),
  sort_order   smallint not null default 0,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);

comment on table public.player_personal_goals is
  'A goal owned by a player''s login, shared with every team unless hidden. Service role only.';
comment on column public.player_personal_goals.deleted_at is
  'Set when the goal is deleted; null while live. Restorable for the undo window, then purged.';

create index idx_player_personal_goals_user
  on public.player_personal_goals (user_id, sort_order);

create trigger trg_player_personal_goals_touch_updated_at
  before update on public.player_personal_goals
  for each row execute function public.touch_league_snapshot_updated_at();

alter table public.player_personal_goals enable row level security;
revoke all on public.player_personal_goals from anon, authenticated;

-- 3) Teams a player hides personal goals from -------------------------------------
create table public.player_personal_goal_hidden_teams (
  user_id     uuid not null references auth.users (id) on delete cascade,
  team_id     uuid not null references public.teams (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, team_id)
);

comment on table public.player_personal_goal_hidden_teams is
  'A row hides all of a player''s personal goals from that team; no row means shared. Service role only.';

alter table public.player_personal_goal_hidden_teams enable row level security;
revoke all on public.player_personal_goal_hidden_teams from anon, authenticated;

-- 4) Notes ------------------------------------------------------------------------
create table public.player_notes (
  id                uuid primary key default gen_random_uuid(),
  team_id           uuid not null references public.teams (id) on delete cascade,
  player_id         uuid not null references public.players (id) on delete cascade,
  section           text not null check (section in ('shared', 'coach')),
  body              text not null check (char_length(body) between 1 and 4000),
  season_goal_id    uuid references public.player_season_goals (id) on delete set null,
  personal_goal_id  uuid references public.player_personal_goals (id) on delete set null,
  author_user_id    uuid references auth.users (id) on delete set null,
  author_role       text not null check (author_role in ('coach', 'player', 'parent')),
  author_name       text not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint player_notes_one_goal check (num_nonnulls(season_goal_id, personal_goal_id) <= 1),
  constraint player_notes_coach_section_by_coach check (section <> 'coach' or author_role = 'coach')
);

comment on table public.player_notes is
  'A note on a player: section shared (the player section) or coach (coach-only). author_name is copied '
  'at write time so a removed account still reads. Service role only.';

create index idx_player_notes_feed
  on public.player_notes (team_id, player_id, section, created_at desc, id desc);

create or replace function public.player_notes_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.season_goal_id is not null and not exists (
    select 1 from public.player_season_goals g
    where g.id = new.season_goal_id and g.team_id = new.team_id and g.player_id = new.player_id
  ) then
    raise exception 'The goal does not belong to this player.'
      using errcode = 'P0001', hint = 'goal_not_on_player';
  end if;

  if new.personal_goal_id is not null and not exists (
    select 1
    from public.player_personal_goals g
    join public.players p on p.user_id = g.user_id
    where g.id = new.personal_goal_id and p.id = new.player_id
  ) then
    raise exception 'The goal does not belong to this player.'
      using errcode = 'P0001', hint = 'goal_not_on_player';
  end if;

  return new;
end;
$$;

create trigger trg_player_notes_guard
  before insert or update of team_id, player_id, season_goal_id, personal_goal_id on public.player_notes
  for each row execute function public.player_notes_guard();

-- Only a body change is an edit: a deleted goal or account nulling season_goal_id, personal_goal_id or
-- author_user_id (on delete set null) must not mark the note "edited".
create trigger trg_player_notes_touch_updated_at
  before update on public.player_notes
  for each row
  when (old.body is distinct from new.body)
  execute function public.touch_league_snapshot_updated_at();

alter table public.player_notes enable row level security;
revoke all on public.player_notes from anon, authenticated;

-- 5) Who last edited a recruiting profile -----------------------------------------
alter table public.player_profiles
  add column updated_by uuid references auth.users (id) on delete set null;

comment on column public.player_profiles.updated_by is
  'The login that made the last profile write (the player or a parent), shown as "Last edited by".';

-- The owner can insert and update their row through RLS (player_profiles_insert_own /
-- _update_own), so a client could otherwise write someone else's id here. A signed-in writer
-- is always recorded as themselves; the service role (no auth.uid(), as the other guard
-- triggers detect it) keeps the editor it passes: the web actions check that editor (the
-- player or a linked parent) first.
create or replace function public.player_profiles_stamp_updated_by()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_caller uuid := auth.uid();
begin
  if v_caller is not null then
    new.updated_by := v_caller;
  end if;
  return new;
end;
$$;

comment on function public.player_profiles_stamp_updated_by() is
  'Trigger function: player_profiles.updated_by is the signed-in writer; only the service role sets it to another login.';

create trigger trg_player_profiles_stamp_updated_by
  before insert or update on public.player_profiles
  for each row execute function public.player_profiles_stamp_updated_by();
