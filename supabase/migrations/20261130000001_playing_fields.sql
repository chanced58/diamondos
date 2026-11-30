-- Playing fields and league game field bookings.
--
-- playing_fields          a saved field, owned by an organization or by a
--                         standalone league (exactly one)
-- league_games.field_id   the field a league game is played on (optional)
-- league_games.duration_minutes / ends_at
--                         the game's length; ends_at is kept equal to
--                         scheduled_at + duration by a trigger (callers never
--                         set it)
--
-- A league uses its organization's fields when it has one, otherwise its own
-- (can_league_use_field). No two non-cancelled league games overlap on one
-- field; since organization fields are shared, that holds across every league
-- of the organization.
--
-- When a league joins an organization its own fields become the
-- organization's. When it leaves, the fields stay with the organization, so
-- leaving is refused while the league has scheduled future games on a field,
-- and its other games lose the field link.
--
-- Fields are written by the service role only (no write policies); league
-- staff of a league that can use a field read it.
--
-- Also drops league_fields, league_schedule_templates and
-- league_schedule_slots (20260801000004), which nothing reads or writes.

create extension if not exists btree_gist;

-- 1) playing_fields ---------------------------------------------------------
create table public.playing_fields (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid references public.organizations(id) on delete cascade,
  league_id        uuid references public.leagues(id) on delete cascade,
  name             text not null,
  park_name        text,
  address          text,
  latitude         double precision,
  longitude        double precision,
  place_id         text,
  time_zone        text not null,
  notes            text,
  is_active        boolean not null default true,
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint playing_fields_one_owner check (num_nonnulls(organization_id, league_id) = 1)
);

comment on table public.playing_fields is
  'A saved playing field, owned by an organization (shared by its leagues) or a standalone league. Deactivated, never deleted. Written by the service role only.';
comment on column public.playing_fields.organization_id is
  'Owner when the field belongs to an organization; exactly one of organization_id / league_id is set.';
comment on column public.playing_fields.league_id is
  'Owner when the field belongs to a standalone league; exactly one of organization_id / league_id is set.';
comment on column public.playing_fields.name is
  'Field name ("Field 2"); unique per owner among active fields, ignoring case.';
comment on column public.playing_fields.park_name is
  'Optional park; the display name is "park_name – name" when set, else name.';
comment on column public.playing_fields.time_zone is
  'IANA zone of the field; league games on it are scheduled in this zone.';
comment on column public.playing_fields.is_active is
  'False once deactivated; inactive fields keep their games but are not offered for new ones.';

create unique index uq_playing_fields_owner_active_name
  on public.playing_fields (coalesce(organization_id, league_id), lower(name))
  where is_active;

create index idx_playing_fields_organization_id on public.playing_fields (organization_id)
  where organization_id is not null;
create index idx_playing_fields_league_id on public.playing_fields (league_id)
  where league_id is not null;

create trigger trg_playing_fields_touch_updated_at
  before update on public.playing_fields
  for each row execute function public.touch_league_snapshot_updated_at();

-- 2) Which fields a league can use -------------------------------------------
create or replace function public.can_league_use_field(p_league_id uuid, p_field_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.playing_fields f
    join public.leagues l on l.id = p_league_id
    where f.id = p_field_id
      and case
            when l.organization_id is not null then f.organization_id = l.organization_id
            else f.league_id = l.id
          end
  );
$$;

revoke execute on function public.can_league_use_field(uuid, uuid) from public, anon;
grant execute on function public.can_league_use_field(uuid, uuid) to authenticated, service_role;

-- 3) league_games: field, length, end ---------------------------------------
alter table public.league_games
  add column field_id uuid references public.playing_fields(id) on delete set null,
  add column duration_minutes integer not null default 120
    constraint league_games_duration_minutes_range check (duration_minutes between 30 and 480),
  add column ends_at timestamptz;

comment on column public.league_games.field_id is
  'The playing field the game is on; null for a typed venue or none. Must be a field the league can use (can_league_use_field).';
comment on column public.league_games.duration_minutes is
  'Scheduled length of the game in minutes (30 to 480).';
comment on column public.league_games.ends_at is
  'scheduled_at + duration_minutes, maintained by trigger league_games_set_ends_at; never set by callers.';

-- Backfill without bumping updated_at on every existing league game.
alter table public.league_games disable trigger trg_league_games_touch_updated_at;
update public.league_games
set ends_at = scheduled_at + duration_minutes * interval '1 minute';
alter table public.league_games enable trigger trg_league_games_touch_updated_at;

alter table public.league_games alter column ends_at set not null;

create or replace function public.set_league_game_ends_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.ends_at := new.scheduled_at + new.duration_minutes * interval '1 minute';
  return new;
end;
$$;

create trigger league_games_set_ends_at
  before insert or update on public.league_games
  for each row execute function public.set_league_game_ends_at();

alter table public.league_games
  add constraint league_games_field_no_overlap
  exclude using gist (
    field_id with =,
    tstzrange(scheduled_at, ends_at, '[)') with &&
  ) where (field_id is not null and status <> 'cancelled');

create index idx_league_games_field_id on public.league_games (field_id)
  where field_id is not null;

-- 4) A league game's field must be one its league can use -------------------
-- FOR SHARE on the league row conflicts with an UPDATE of organization_id, so
-- a game booking a field and its league leaving or joining an organization run
-- one after the other and the second sees the first.
create or replace function public.guard_league_game_field()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.field_id is null then
    return new;
  end if;

  perform 1 from public.leagues l where l.id = new.league_id for share;

  if not public.can_league_use_field(new.league_id, new.field_id) then
    raise exception 'This field belongs to another league or organization.'
      using errcode = 'P0001', hint = 'field_not_usable_by_league';
  end if;

  return new;
end;
$$;

create trigger league_games_guard_field
  before insert or update of field_id, league_id on public.league_games
  for each row execute function public.guard_league_game_field();

-- 5) Fields follow a league into or out of an organization ------------------
-- Leaving an organization (detach, or a move to another one): refused while
-- the league has a scheduled future game on a field; otherwise the league's
-- games lose their field link (the fields stay with the organization).
-- Joining one: the league's own fields become the organization's; an active
-- field whose name the organization already uses gets " (<league name>)".
create or replace function public.sync_league_playing_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
    update public.playing_fields f
    set organization_id = new.organization_id,
        league_id       = null,
        name = case
                 when f.is_active and exists (
                   select 1 from public.playing_fields o
                   where o.organization_id = new.organization_id
                     and o.is_active
                     and lower(o.name) = lower(f.name)
                 ) then f.name || ' (' || new.name || ')'
                 else f.name
               end
    where f.league_id = new.id;
  end if;

  return null;
end;
$$;

create trigger leagues_sync_playing_fields
  after update of organization_id on public.leagues
  for each row execute function public.sync_league_playing_fields();

revoke execute on function public.set_league_game_ends_at() from public, anon, authenticated;
revoke execute on function public.guard_league_game_field() from public, anon, authenticated;
revoke execute on function public.sync_league_playing_fields() from public, anon, authenticated;

-- 6) RLS: league staff of a league that can use the field read it -----------
alter table public.playing_fields enable row level security;

-- No write policies: fields are written by the service role only.
create policy playing_fields_select_league_staff on public.playing_fields
  for select to authenticated
  using (
    exists (
      select 1 from public.leagues l
      where (l.id = playing_fields.league_id or l.organization_id = playing_fields.organization_id)
        and public.is_league_staff(l.id, auth.uid())
        and public.can_league_use_field(l.id, playing_fields.id)
    )
  );

-- 7) Unused scheduling tables from 20260801000004 ---------------------------
-- Refuse to drop them if they hold rows: those would need a decision first.
-- A table that does not exist is skipped (dynamic SQL, so a missing table
-- does not abort the migration with 42P01).
do $$
declare
  v_table    text;
  v_has_rows boolean;
begin
  foreach v_table in array array['league_schedule_slots', 'league_schedule_templates', 'league_fields']
  loop
    if pg_catalog.to_regclass('public.' || v_table) is not null then
      execute format('select exists (select 1 from public.%I)', v_table) into v_has_rows;
      if v_has_rows then
        raise exception 'public.% holds rows; not dropping league_fields / league_schedule_templates / league_schedule_slots.', v_table;
      end if;
    end if;
  end loop;
end;
$$;

drop table if exists public.league_schedule_slots;
drop table if exists public.league_schedule_templates;
drop table if exists public.league_fields;
