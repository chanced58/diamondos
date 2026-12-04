-- Every league belongs to an organization.
--
-- A league created without one gets its own one-league organization
-- (organizations.auto_created), named after the league. The league's own
-- admins become that organization's admins, so a league admin keeps running
-- their league the way an organization admin would.
--
-- Being in an organization no longer forces a league to schedule its own
-- games: leagues.schedules_games is a per-league switch, and a league with it
-- off may use league-owned opponent teams again. The two triggers that held
-- the old rule are dropped.
--
-- A platform admin never holds an organization or league seat: two guards
-- refuse an active seat for one. Seats they already hold are left alone.

-- 1) Automatic organizations -------------------------------------------------
alter table public.organizations
  add column auto_created boolean not null default false;

comment on column public.organizations.auto_created is
  'True for the one-league organization made automatically for a league created without one. Its league''s direct league admins are its admins.';

-- 2) Organization leagues may count coaches' games --------------------------
drop trigger if exists leagues_guard_organization_rules on public.leagues;
drop trigger if exists league_members_guard_organization_rules on public.league_members;
drop function if exists public.guard_organization_league_rules();
drop function if exists public.guard_organization_league_members();

-- 3) A league inserted with no organization gets its own --------------------
-- The slug comes from trg_set_organization_slug: the name, with a suffix
-- from the organization's id when another organization already has it.
-- SECURITY DEFINER: only platform admins may insert organizations under RLS,
-- and the league's creator need not be one (the service role, for example).
--
-- BEFORE INSERT triggers on leagues run in name order. This one sorts after
-- leagues_guard_organization_change, so that guard still sees the null
-- organization the caller sent and lets the insert through.
create or replace function public.assign_auto_organization()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_organization_id uuid;
begin
  if new.organization_id is not null then
    return new;
  end if;

  insert into public.organizations (name, created_by, auto_created)
  values (new.name, new.created_by, true)
  returning id into v_organization_id;

  new.organization_id := v_organization_id;
  return new;
end;
$$;

create trigger leagues_set_auto_organization
  before insert on public.leagues
  for each row execute function public.assign_auto_organization();

-- 4) A league admin of an automatic organization's league is its admin -------
-- An active, direct league_admin seat (inserted, promoted or reactivated) on a
-- league whose organization is automatic adds the user to organization_staff.
-- That runs sync_organization_league_staff, which turns the seat into the
-- organization's (org_granted, with league_admin remembered in direct_role).
-- Changes made by that sync (app.org_seat_sync = 'on') are skipped, and so
-- are platform admins, who hold no seats.
create or replace function public.seat_auto_organization_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('app.org_seat_sync', true) is not distinct from 'on' then
    return null;
  end if;
  if new.org_granted or not new.is_active or new.role <> 'league_admin' then
    return null;
  end if;
  if exists (
    select 1 from public.user_profiles up
    where up.id = new.user_id and up.is_platform_admin
  ) then
    return null;
  end if;

  insert into public.organization_staff (organization_id, user_id)
  select l.organization_id, new.user_id
  from public.leagues l
  join public.organizations o on o.id = l.organization_id
  where l.id = new.league_id
    and o.auto_created
  on conflict (organization_id, user_id) do nothing;

  return null;
end;
$$;

create trigger league_staff_seat_auto_organization_admin
  after insert or update of role, is_active on public.league_staff
  for each row execute function public.seat_auto_organization_admin();

-- 5) No seats for platform admins --------------------------------------------
-- Platform admins reach every organization and league through
-- is_platform_admin; like prevent_platform_admin_team_membership for teams,
-- they must never hold an active seat. Inactive rows pass, so an existing
-- seat can still be switched off.
create or replace function public.refuse_platform_admin_seat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_active and exists (
    select 1 from public.user_profiles up
    where up.id = new.user_id and up.is_platform_admin
  ) then
    raise exception 'Platform administrators cannot hold an organization or league seat.'
      using errcode = 'P0001', hint = 'platform_admin_cannot_hold_seat';
  end if;
  return new;
end;
$$;

create trigger organization_staff_refuse_platform_admin
  before insert or update on public.organization_staff
  for each row execute function public.refuse_platform_admin_seat();

create trigger league_staff_refuse_platform_admin
  before insert or update on public.league_staff
  for each row execute function public.refuse_platform_admin_seat();

-- 6) Backfill: existing leagues with no organization -------------------------
-- Same rules as the triggers above. Setting the organization runs the
-- existing leagues triggers: the league's own fields move to the new
-- organization (leagues_sync_playing_fields), and the staff insert turns the
-- league's admins' seats into the organization's.
do $$
declare
  v_league record;
  v_organization_id uuid;
begin
  for v_league in
    select l.id, l.name, l.created_by
    from public.leagues l
    where l.organization_id is null
    order by l.created_at, l.id
  loop
    insert into public.organizations (name, created_by, auto_created)
    values (v_league.name, v_league.created_by, true)
    returning id into v_organization_id;

    update public.leagues
    set organization_id = v_organization_id
    where id = v_league.id;

    insert into public.organization_staff (organization_id, user_id)
    select v_organization_id, ls.user_id
    from public.league_staff ls
    where ls.league_id = v_league.id
      and ls.role = 'league_admin'
      and ls.is_active
      and not ls.org_granted
      and not exists (
        select 1 from public.user_profiles up
        where up.id = ls.user_id and up.is_platform_admin
      )
    order by ls.user_id
    on conflict (organization_id, user_id) do nothing;
  end loop;
end;
$$;

-- 7) Not null ----------------------------------------------------------------
alter table public.leagues
  alter column organization_id set not null;

comment on column public.leagues.organization_id is
  'The organization this league belongs to. A league inserted without one gets its own automatic organization (assign_auto_organization).';

-- 8) Privileges ----------------------------------------------------------------
revoke execute on function public.assign_auto_organization() from public, anon, authenticated;
revoke execute on function public.seat_auto_organization_admin() from public, anon, authenticated;
revoke execute on function public.refuse_platform_admin_seat() from public, anon, authenticated;
