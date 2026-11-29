-- Organization admins hold an admin seat in every league of their organization.
--
-- The seat is an ordinary league_staff row with role league_admin, so every
-- existing league check (RLS, is_league_staff, get_league_role, the league
-- channel membership triggers, guard_last_league_admin) treats an
-- organization admin exactly like any other league admin.
--
--   league_staff.org_granted  the seat exists because of the organization
--   league_staff.direct_role  the user's own active role in the league before
--                             the organization seat replaced it, restored when
--                             the seat goes (null: they had none, the row goes)
--
-- sync_organization_league_staff(league) brings one league's org-granted
-- seats in line with its organization's active admins. Triggers run it when
-- organization staff change and when a league joins or leaves an
-- organization. It grants before it revokes, so guard_last_league_admin never
-- trips mid-sync; a detach that would leave the league with no admin of its
-- own raises that guard's error and rolls back the whole UPDATE of leagues.
--
-- Org-granted seats are managed by the organization: outside the sync nobody
-- may delete them, change their role or activity, or forge one.

-- 1) Columns ----------------------------------------------------------------
alter table public.league_staff
  add column org_granted boolean not null default false,
  add column direct_role public.league_role;

comment on column public.league_staff.org_granted is
  'True when the seat comes from the league''s organization (its admins hold league_admin seats). Managed by sync_organization_league_staff only.';
comment on column public.league_staff.direct_role is
  'On an org-granted seat: the user''s own active role in the league before the organization seat, restored when it goes. Null: no role of their own.';

-- 2) Sync -------------------------------------------------------------------
-- app.org_seat_sync = 'on' tells league_staff_guard_org_granted the change
-- comes from here. It is transaction-local, and the prior value is put back
-- before returning, so it never covers a later statement in the transaction.
-- An error aborts the (sub)transaction, which reverts the setting with it.
create or replace function public.sync_organization_league_staff(p_league_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prior_sync_flag text := current_setting('app.org_seat_sync', true);
  v_organization_id uuid;
begin
  if p_league_id is null then
    return;
  end if;

  -- Lock the league so concurrent syncs of one league run one at a time, and
  -- read its organization as it is now.
  select l.organization_id into v_organization_id
  from public.leagues l
  where l.id = p_league_id
  for update;

  if not found then
    return;
  end if;

  perform set_config('app.org_seat_sync', 'on', true);

  if v_organization_id is not null then
    -- 1. Active org admins with no row in the league get an admin seat.
    insert into public.league_staff (league_id, user_id, role, is_active, org_granted, direct_role)
    select p_league_id, os.user_id, 'league_admin', true, true, null
    from public.organization_staff os
    where os.organization_id = v_organization_id
      and os.is_active
    on conflict (league_id, user_id) do nothing;

    -- 2. Active org admins with a row of their own: the row becomes the
    --    org seat, remembering their own role if it was active. (SET reads
    --    the old values, so direct_role takes the old role.)
    update public.league_staff ls
    set direct_role = case when ls.is_active then ls.role end,
        role        = 'league_admin',
        is_active   = true,
        org_granted = true
    from public.organization_staff os
    where ls.league_id = p_league_id
      and not ls.org_granted
      and os.organization_id = v_organization_id
      and os.user_id = ls.user_id
      and os.is_active;
  end if;

  -- 3. Org seats whose user is no longer an active admin of the league's
  --    organization (or the league has none): back to their own role, or gone.
  update public.league_staff ls
  set role        = ls.direct_role,
      org_granted = false,
      direct_role = null
  where ls.league_id = p_league_id
    and ls.org_granted
    and ls.direct_role is not null
    and not exists (
      select 1 from public.organization_staff os
      where os.organization_id = v_organization_id
        and os.user_id = ls.user_id
        and os.is_active
    );

  delete from public.league_staff ls
  where ls.league_id = p_league_id
    and ls.org_granted
    and ls.direct_role is null
    and not exists (
      select 1 from public.organization_staff os
      where os.organization_id = v_organization_id
        and os.user_id = ls.user_id
        and os.is_active
    );

  perform set_config('app.org_seat_sync', coalesce(v_prior_sync_flag, ''), true);
end;
$$;

revoke execute on function public.sync_organization_league_staff(uuid) from public, anon, authenticated;
grant execute on function public.sync_organization_league_staff(uuid) to service_role;

-- 3) Triggers that run the sync ----------------------------------------------
-- Organization staff change: every league of the organization (both, if the
-- seat moved). Leagues are synced in id order so concurrent runs lock them in
-- the same order.
create or replace function public.sync_organization_league_staff_for_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_organization_id uuid;
  v_new_organization_id uuid;
  v_league_id uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_old_organization_id := old.organization_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_new_organization_id := new.organization_id;
  end if;

  for v_league_id in
    select l.id
    from public.leagues l
    where l.organization_id = v_old_organization_id
       or l.organization_id = v_new_organization_id
    order by l.id
  loop
    perform public.sync_organization_league_staff(v_league_id);
  end loop;

  return null;
end;
$$;

create trigger organization_staff_sync_league_staff
  after insert or delete or update of organization_id, user_id, is_active on public.organization_staff
  for each row execute function public.sync_organization_league_staff_for_staff();

-- A league joining, leaving or moving between organizations.
create or replace function public.sync_organization_league_staff_for_league()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.organization_id is null then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.organization_id is not distinct from old.organization_id then
    return null;
  end if;

  perform public.sync_organization_league_staff(new.id);
  return null;
end;
$$;

create trigger leagues_sync_organization_league_staff
  after insert or update of organization_id on public.leagues
  for each row execute function public.sync_organization_league_staff_for_league();

-- 4) Guard ------------------------------------------------------------------
-- Outside the sync an org-granted seat cannot be deleted, re-roled,
-- deactivated or moved, and no seat can be marked org-granted (or given a
-- remembered role), so a league admin can neither remove an organization
-- admin from the league nor forge a seat the league could not remove.
-- Cascades still pass: when the league or the user is being deleted, its row
-- is already gone and the seat goes with it.
create or replace function public.guard_org_granted_league_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('app.org_seat_sync', true) is not distinct from 'on' then
    return coalesce(new, old);
  end if;

  if tg_op = 'INSERT' then
    if not new.org_granted and new.direct_role is null then
      return new;
    end if;
  elsif tg_op = 'UPDATE' then
    if not old.org_granted
       and not new.org_granted
       and new.direct_role is not distinct from old.direct_role then
      return new;
    end if;
    -- Nothing guarded actually changes.
    if new.league_id = old.league_id
       and new.user_id = old.user_id
       and new.role = old.role
       and new.is_active = old.is_active
       and new.org_granted = old.org_granted
       and new.direct_role is not distinct from old.direct_role then
      return new;
    end if;
  else
    if not old.org_granted then
      return old;
    end if;
  end if;

  if tg_op in ('UPDATE', 'DELETE') then
    if not exists (select 1 from public.leagues where id = old.league_id)
       or not exists (select 1 from auth.users where id = old.user_id)
       or not exists (select 1 from public.user_profiles where id = old.user_id) then
      return coalesce(new, old);
    end if;
  end if;

  raise exception 'This seat comes from the organization and is managed there.'
    using errcode = 'P0001', hint = 'org_granted_seat';
end;
$$;

create trigger league_staff_guard_org_granted
  before insert or delete or update of league_id, user_id, role, is_active, org_granted, direct_role
  on public.league_staff
  for each row execute function public.guard_org_granted_league_staff();

revoke execute on function public.sync_organization_league_staff_for_staff() from public, anon, authenticated;
revoke execute on function public.sync_organization_league_staff_for_league() from public, anon, authenticated;
revoke execute on function public.guard_org_granted_league_staff() from public, anon, authenticated;

-- 5) Existing organization leagues (none today; keeps the file re-runnable) --
select public.sync_organization_league_staff(id)
from public.leagues
where organization_id is not null;
