-- Follow-ups to every league being in an organization (20261205000000,
-- 20261205000001).
--
-- 1) An automatic organization is one league's. When a second league joins it
--    (inserted into it or moved there) it stops being automatic, so the seat
--    rule (seat_auto_organization_admin), the "takes its fields along and is
--    deleted" move rule (move_league_to_organization) and the "Single league"
--    label no longer apply to it.
-- 2) An automatic organization follows its league's name and state.
-- 3) The platform-admin seat guards refuse only a new active seat (an insert,
--    a reactivation, or a seat moved to another user, organization or
--    league), so the seat sync can still deactivate or change a seat someone
--    held before they became a platform admin.
-- 4) Only the service role, platform admins and admins of the league's
--    organization change leagues.schedules_games; a league admin may also turn
--    it on before the league's setup is complete (the setup wizard). RLS lets
--    any league staff update the leagues row, so a trigger holds the rule.

-- 1) and 2) Automatic organizations follow their league ----------------------
-- AFTER INSERT on leagues: the organization row exists (the BEFORE INSERT
-- trigger leagues_set_auto_organization made it, or the caller named it).
-- SECURITY DEFINER: organizations is writable only by its admins and
-- platform admins under RLS, and the league's writer need not be either.
create or replace function public.sync_league_auto_organization()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auto_created boolean;
begin
  if tg_op = 'UPDATE'
     and new.organization_id is not distinct from old.organization_id
     and new.name is not distinct from old.name
     and new.state_code is not distinct from old.state_code then
    return null;
  end if;

  select o.auto_created into v_auto_created
  from public.organizations o
  where o.id = new.organization_id;

  if not coalesce(v_auto_created, false) then
    return null;
  end if;

  if exists (
    select 1 from public.leagues l
    where l.organization_id = new.organization_id
      and l.id <> new.id
  ) then
    update public.organizations o
    set auto_created = false
    where o.id = new.organization_id;
    return null;
  end if;

  -- The slug stays: it is in the organization's URLs.
  update public.organizations o
  set name       = new.name,
      state_code = new.state_code
  where o.id = new.organization_id
    and (o.name is distinct from new.name or o.state_code is distinct from new.state_code);

  return null;
end;
$$;

create trigger leagues_sync_auto_organization
  after insert or update of organization_id, name, state_code on public.leagues
  for each row execute function public.sync_league_auto_organization();

-- Automatic organizations that already hold more than one league.
update public.organizations o
set auto_created = false
where o.auto_created
  and (select count(*) from public.leagues l where l.organization_id = o.id) > 1;

-- 3) Platform admins: no new seats -------------------------------------------
-- Replaces 20261205000000's version, which refused every write leaving a
-- platform admin's seat active, including the seat sync's changes to a seat
-- held from before the promotion.
create or replace function public.refuse_platform_admin_seat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.is_active then
    return new;
  end if;

  -- An active seat staying with the same user and organization or league.
  if tg_op = 'UPDATE'
     and old.is_active
     and new.user_id = old.user_id
     and (to_jsonb(new) ->> 'organization_id') is not distinct from (to_jsonb(old) ->> 'organization_id')
     and (to_jsonb(new) ->> 'league_id') is not distinct from (to_jsonb(old) ->> 'league_id') then
    return new;
  end if;

  if exists (
    select 1 from public.user_profiles up
    where up.id = new.user_id and up.is_platform_admin
  ) then
    raise exception 'Platform administrators cannot hold an organization or league seat.'
      using errcode = 'P0001', hint = 'platform_admin_cannot_hold_seat';
  end if;
  return new;
end;
$$;

-- 4) Who schedules games -----------------------------------------------------
-- Modelled on leagues_guard_scoring_settings_update: service-role calls (no
-- auth.uid()) pass. An organization admin also holds a league_admin seat in
-- the league, so the league seat alone can't tell the two apart; the
-- organization seat does.
create or replace function public.guard_league_schedules_games_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := auth.uid();
begin
  if new.schedules_games is not distinct from old.schedules_games then
    return new;
  end if;

  if v_caller is null
     or public.is_platform_admin()
     or public.is_organization_admin(new.organization_id, v_caller) then
    return new;
  end if;

  -- The setup wizard: a league admin turning it on before setup is complete.
  if new.schedules_games
     and old.setup_completed_at is null
     and public.get_league_role(new.id, v_caller) = 'league_admin' then
    return new;
  end if;

  raise exception 'Only organization and platform admins change who schedules this league''s games.'
    using errcode = 'P0001', hint = 'schedules_games_change_not_allowed';
end;
$$;

create trigger leagues_guard_schedules_games_update
  before update of schedules_games on public.leagues
  for each row execute function public.guard_league_schedules_games_update();

-- Privileges -------------------------------------------------------------------
revoke execute on function public.sync_league_auto_organization() from public, anon, authenticated;
revoke execute on function public.refuse_platform_admin_seat() from public, anon, authenticated;
revoke execute on function public.guard_league_schedules_games_update() from public, anon, authenticated;
