-- Move a league to another organization, or to a new automatic one.
--
-- move_league_to_organization(p_league_id, p_organization_id) returns the
-- league's organization afterwards. A null p_organization_id gives the league
-- its own new automatic organization (organizations.auto_created), named
-- after it, whose admins are the league's direct league admins, as for a
-- league inserted with no organization (assign_auto_organization and
-- seat_auto_organization_admin, 20261205000000). Service role only.
--
-- When the league leaves an automatic organization it is the only league of,
-- that organization goes: its fields go with the league to the new
-- organization (so the league's games on them keep their field) and the
-- organization row is deleted. Its organization_staff rows go by ON DELETE
-- CASCADE; guard_last_organization_admin already lets them go when the
-- organization row itself is gone (20261129000000), so no setting or guard
-- change is needed.
--
-- Everything else is done by the existing triggers on the leagues UPDATE:
-- seats by sync_organization_league_staff (which raises HINT
-- last_league_admin when the league would be left with no admin) and fields
-- by sync_league_playing_fields (HINT league_has_games_on_organization_fields).
--
-- sync_league_playing_fields is replaced (from 20261130000003) so that its
-- future-games guard and its field clearing look only at games on fields owned
-- by the organization being left. A field the league takes with it (above)
-- is owned by the league at that point, so its games are neither refused nor
-- unlinked.

-- 1) Fields follow a league into or out of an organization ------------------
-- As in 20261130000003, except that leaving an organization refuses, and
-- unlinks, only the league's games on fields of the organization it leaves.
create or replace function public.sync_league_playing_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_field  record;
  v_base   text;
  v_name   text;
  v_suffix integer;
begin
  if new.organization_id is not distinct from old.organization_id then
    return null;
  end if;

  if old.organization_id is not null then
    if exists (
      select 1
      from public.league_games lg
      join public.playing_fields f on f.id = lg.field_id
      where lg.league_id = new.id
        and lg.status = 'scheduled'
        and lg.scheduled_at > now()
        and f.organization_id = old.organization_id
    ) then
      raise exception 'Move or cancel this league''s scheduled games on organization fields first.'
        using errcode = 'P0001', hint = 'league_has_games_on_organization_fields';
    end if;

    update public.league_games lg
    set field_id = null
    from public.playing_fields f
    where lg.league_id = new.id
      and f.id = lg.field_id
      and f.organization_id = old.organization_id;
  end if;

  if new.organization_id is not null then
    for v_field in
      select f.id, f.name, f.is_active
      from public.playing_fields f
      where f.league_id = new.id
      order by f.created_at, f.id
      for update
    loop
      v_name := v_field.name;

      if v_field.is_active and exists (
        select 1 from public.playing_fields o
        where o.organization_id = new.organization_id
          and o.is_active
          and lower(o.name) = lower(v_field.name)
      ) then
        v_base := v_field.name || ' (' || new.name || ')';
        v_name := v_base;
        v_suffix := 1;
        while exists (
          select 1 from public.playing_fields o
          where o.is_active
            and o.id <> v_field.id
            and (o.organization_id = new.organization_id or o.league_id = new.id)
            and lower(o.name) = lower(v_name)
        ) loop
          v_suffix := v_suffix + 1;
          v_name := v_base || ' ' || v_suffix;
        end loop;
      end if;

      update public.playing_fields f
      set organization_id = new.organization_id,
          league_id       = null,
          name            = v_name
      where f.id = v_field.id;
    end loop;
  end if;

  return null;
end;
$$;

revoke execute on function public.sync_league_playing_fields() from public, anon, authenticated;

-- 2) move_league_to_organization ---------------------------------------------
-- Errors (nothing is changed):
--   HINT league_not_found        no such league
--   HINT organization_not_found  p_organization_id names no organization
--   HINT league_has_games_on_organization_fields  the league has a scheduled
--     future game on a field of the organization it leaves
--   HINT last_league_admin       the league would be left with no admin
--
-- Locks: the league row (FOR UPDATE), then the target organization (FOR KEY
-- SHARE, so it cannot be deleted meanwhile) or, when the organization being
-- left is automatic, that organization (FOR UPDATE, so no league joins it
-- between the check that it has no other league and its deletion).
create or replace function public.move_league_to_organization(
  p_league_id uuid,
  p_organization_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_league_name          text;
  v_league_created_by    uuid;
  v_old_organization_id  uuid;
  v_old_auto_created     boolean;
  v_target_id            uuid := p_organization_id;
  v_delete_old           boolean := false;
begin
  -- 1. The league and the organization it is in now.
  select l.name, l.created_by, l.organization_id
  into v_league_name, v_league_created_by, v_old_organization_id
  from public.leagues l
  where l.id = p_league_id
  for update;

  if not found then
    raise exception 'League not found.'
      using errcode = 'P0001', hint = 'league_not_found';
  end if;

  if v_target_id is not distinct from v_old_organization_id then
    return v_old_organization_id;
  end if;

  if v_target_id is not null then
    perform 1 from public.organizations o where o.id = v_target_id for key share;
    if not found then
      raise exception 'Organization not found.'
        using errcode = 'P0001', hint = 'organization_not_found';
    end if;
  else
    -- 2. Its own new automatic organization, as assign_auto_organization
    --    makes one, with the league's direct league admins as its admins (as
    --    seat_auto_organization_admin would seat them). A direct admin's seat
    --    may already be an organization's, its own role kept in direct_role.
    --    Seated before the move, so the sync grants their seats before it
    --    revokes the old organization's. No league is in the new organization
    --    yet, so these inserts sync no league.
    insert into public.organizations (name, created_by, auto_created)
    values (v_league_name, v_league_created_by, true)
    returning id into v_target_id;

    insert into public.organization_staff (organization_id, user_id)
    select v_target_id, ls.user_id
    from public.league_staff ls
    where ls.league_id = p_league_id
      and ls.is_active
      and case when ls.org_granted then ls.direct_role else ls.role end = 'league_admin'
      and not exists (
        select 1 from public.user_profiles up
        where up.id = ls.user_id and up.is_platform_admin
      )
    order by ls.user_id
    on conflict (organization_id, user_id) do nothing;
  end if;

  -- 3. Leaving an automatic organization it is the only league of: its fields
  --    become the league's own, so sync_league_playing_fields neither refuses
  --    nor unlinks the league's games on them and carries them to the target.
  select o.auto_created into v_old_auto_created
  from public.organizations o
  where o.id = v_old_organization_id;

  if v_old_auto_created then
    perform 1 from public.organizations o where o.id = v_old_organization_id for update;

    if not exists (
      select 1 from public.leagues l
      where l.organization_id = v_old_organization_id
        and l.id <> p_league_id
    ) then
      v_delete_old := true;

      update public.playing_fields f
      set organization_id = null,
          league_id       = p_league_id
      where f.organization_id = v_old_organization_id;
    end if;
  end if;

  -- 4. The move. leagues_sync_organization_league_staff syncs the seats,
  --    leagues_sync_playing_fields the fields.
  update public.leagues
  set organization_id = v_target_id
  where id = p_league_id;

  -- 5. The automatic organization left behind, now with no league or field.
  if v_delete_old then
    delete from public.organizations o where o.id = v_old_organization_id;
  end if;

  return v_target_id;
end;
$$;

comment on function public.move_league_to_organization(uuid, uuid) is
  'Moves a league to an organization (null: its own new automatic one) and returns the league''s organization afterwards. An automatic organization left with no league is deleted, its fields going with the league. Service role only.';

revoke execute on function public.move_league_to_organization(uuid, uuid) from public, anon, authenticated;
grant execute on function public.move_league_to_organization(uuid, uuid) to service_role;
