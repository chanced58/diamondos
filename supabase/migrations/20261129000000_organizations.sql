-- Organizations: one body (e.g. Boise Little League) running several leagues.
--
-- organizations           the organization itself (name, slug, logo, state)
-- organization_staff      its admins; every active row is an admin
-- leagues.organization_id the organization a league belongs to (optional)
--
-- A league in an organization schedules its own games with real teams:
-- schedules_games must be on and it may have no active league-owned
-- opponent_teams members. Two triggers hold that rule, one on leagues and one
-- on league_members.
--
-- Staff seats are written by the service role only (no write policies). An
-- organization never loses its last active admin, except when the
-- organization itself is deleted (its staff go by ON DELETE CASCADE).

-- 1) Tables -----------------------------------------------------------------
create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  slug        text not null unique,
  logo_url    text,
  state_code  char(2),
  created_by  uuid not null references auth.users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint organizations_slug_format check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);

comment on table public.organizations is
  'An organization running several leagues. Admins are its active organization_staff rows.';

create table public.organization_staff (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  is_active        boolean not null default true,
  joined_at        timestamptz not null default now(),
  unique (organization_id, user_id)
);

create index idx_organization_staff_user_id on public.organization_staff (user_id);

comment on table public.organization_staff is
  'Organization admins. Written by the service role only; an organization keeps at least one active admin.';

alter table public.leagues
  add column organization_id uuid references public.organizations(id) on delete restrict;

create index idx_leagues_organization_id on public.leagues (organization_id)
  where organization_id is not null;

comment on column public.leagues.organization_id is
  'The organization this league belongs to, if any. Such a league must schedule its own games with real teams.';

-- 2) Slug autogen and updated_at --------------------------------------------
-- A missing slug is made from the name; a suffix from the id is added only
-- when another organization already has that slug.
create or replace function public.set_organization_slug()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  base text;
begin
  if new.slug is null or new.slug = '' then
    base := coalesce(
      nullif(trim(both '-' from regexp_replace(lower(coalesce(new.name, '')), '[^a-z0-9]+', '-', 'g')), ''),
      'organization'
    );
    if exists (select 1 from public.organizations where slug = base) then
      base := base || '-' || left(replace(new.id::text, '-', ''), 6);
    end if;
    new.slug := base;
  end if;
  return new;
end;
$$;

create trigger trg_set_organization_slug
  before insert on public.organizations
  for each row execute function public.set_organization_slug();

create or replace function public.touch_organizations_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger trg_touch_organizations_updated_at
  before update on public.organizations
  for each row execute function public.touch_organizations_updated_at();

-- 3) Helper -----------------------------------------------------------------
create or replace function public.is_organization_admin(p_organization_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.organization_staff
    where organization_id = p_organization_id
      and user_id = p_user_id
      and is_active
  );
$$;

revoke execute on function public.is_organization_admin(uuid, uuid) from public, anon;
grant execute on function public.is_organization_admin(uuid, uuid) to authenticated, service_role;

-- 4) Last admin guard -------------------------------------------------------
-- Deleting, deactivating or moving an active seat is refused when no other
-- active admin of the organization remains. The organization row is locked
-- first, so concurrent removals in one organization run one at a time and the
-- second sees the first's result. When the organization itself is being
-- deleted its row is already gone, and the seat goes with it.
create or replace function public.guard_last_organization_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not old.is_active then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE'
     and new.is_active and new.organization_id = old.organization_id then
    return new;
  end if;

  -- The organization is being deleted (cascade): nothing to protect.
  perform 1 from public.organizations where id = old.organization_id for update;
  if not found then
    return coalesce(new, old);
  end if;

  if not exists (
    select 1 from public.organization_staff
    where organization_id = old.organization_id
      and id <> old.id
      and is_active
  ) then
    raise exception 'An organization must keep at least one admin.'
      using errcode = 'P0001', hint = 'last_organization_admin';
  end if;

  return coalesce(new, old);
end;
$$;

create trigger organization_staff_guard_last_admin
  before delete or update of is_active, organization_id on public.organization_staff
  for each row execute function public.guard_last_organization_admin();

-- 5) The organization-league rule -------------------------------------------
-- Both functions are SECURITY DEFINER: the caller may not be able to read
-- every league_members or leagues row through RLS, and the rule must see all.
create or replace function public.guard_organization_league_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.organization_id is null then
    return new;
  end if;

  if not new.schedules_games
     or exists (
       select 1 from public.league_members lm
       where lm.league_id = new.id
         and lm.is_active
         and lm.opponent_team_id is not null
     ) then
    raise exception 'A league in an organization schedules its own games with real teams.'
      using errcode = 'P0001', hint = 'organization_league_requires_scheduled_games';
  end if;

  return new;
end;
$$;

create trigger leagues_guard_organization_rules
  before insert or update of organization_id, schedules_games on public.leagues
  for each row execute function public.guard_organization_league_rules();

-- FOR SHARE on the league row conflicts with an UPDATE of organization_id, so
-- a league joining an organization and an opponent member joining the league
-- at the same moment run one after the other and the second sees the first.
create or replace function public.guard_organization_league_members()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_organization_id uuid;
begin
  if new.opponent_team_id is null or not new.is_active then
    return new;
  end if;

  select l.organization_id into v_organization_id
  from public.leagues l
  where l.id = new.league_id
  for share;

  if v_organization_id is not null then
    raise exception 'A league in an organization schedules its own games with real teams.'
      using errcode = 'P0001', hint = 'organization_league_requires_scheduled_games';
  end if;

  return new;
end;
$$;

create trigger league_members_guard_organization_rules
  before insert or update on public.league_members
  for each row execute function public.guard_organization_league_members();

-- Only DiamondOS moves a league into or out of an organization. League staff
-- may update their league row under RLS, so without this they could attach it
-- to any organization or detach it. Service-role calls (no auth.uid()) and
-- platform admins pass, as in leagues_guard_scoring_settings_update.
create or replace function public.guard_league_organization_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.organization_id is null then
      return new;
    end if;
  elsif new.organization_id is not distinct from old.organization_id then
    return new;
  end if;

  if auth.uid() is null or public.is_platform_admin() then
    return new;
  end if;

  raise exception 'Only DiamondOS can move a league into or out of an organization.'
    using errcode = 'P0001', hint = 'organization_change_not_allowed';
end;
$$;

create trigger leagues_guard_organization_change
  before insert or update of organization_id on public.leagues
  for each row execute function public.guard_league_organization_change();

revoke execute on function public.guard_league_organization_change() from public, anon, authenticated;
revoke execute on function public.set_organization_slug() from public, anon, authenticated;
revoke execute on function public.guard_last_organization_admin() from public, anon, authenticated;
revoke execute on function public.guard_organization_league_rules() from public, anon, authenticated;
revoke execute on function public.guard_organization_league_members() from public, anon, authenticated;

-- 6) RLS --------------------------------------------------------------------
alter table public.organizations enable row level security;
alter table public.organization_staff enable row level security;

create policy organizations_select on public.organizations
  for select to authenticated
  using (
    public.is_organization_admin(id, auth.uid())
    or public.is_platform_admin()
    or exists (
      select 1 from public.leagues l
      where l.organization_id = organizations.id
        and (public.is_league_member(l.id, auth.uid()) or public.is_league_staff(l.id, auth.uid()))
    )
  );

create policy organizations_update on public.organizations
  for update to authenticated
  using (public.is_organization_admin(id, auth.uid()) or public.is_platform_admin())
  with check (public.is_organization_admin(id, auth.uid()) or public.is_platform_admin());

create policy organizations_insert on public.organizations
  for insert to authenticated
  with check (public.is_platform_admin());

create policy organizations_delete on public.organizations
  for delete to authenticated
  using (public.is_platform_admin());

-- No write policies: seats are written by the service role only.
create policy organization_staff_select on public.organization_staff
  for select to authenticated
  using (
    public.is_organization_admin(organization_id, auth.uid())
    or user_id = auth.uid()
    or public.is_platform_admin()
  );
