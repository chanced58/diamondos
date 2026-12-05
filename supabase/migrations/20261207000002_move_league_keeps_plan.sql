-- Plans follow leagues when they move (docs/superpowers/specs/2026-12-04-organization-plans-design.md).
--
-- move_league_to_organization (from 20261205000001) now, in the same
-- transaction:
--   * locks the target organization FOR UPDATE (was FOR KEY SHARE), so a
--     plan merge there serializes with set_subscription_plan;
--   * before leaving a one-league automatic organization it deletes, turns a
--     stray organization record into the league's plan, so the cascade can't
--     drop it;
--   * afterwards merges the organization record of the organization it left,
--     and of the one it joined, into the league's plan when that organization
--     has exactly one league (private.merge_single_league_organization_plan,
--     20261207000001), keeping the higher tier so nobody loses access.
-- A league's own record keeps its league_id, so it always moves with it.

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
    perform 1 from public.organizations o where o.id = v_target_id for update;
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

  -- 3b. Its plan travels with it: a stray record of the automatic
  --     organization about to be deleted becomes the league's first.
  if v_delete_old then
    perform private.merge_single_league_organization_plan(v_old_organization_id);
  end if;

  -- 4. The move. leagues_sync_organization_league_staff syncs the seats,
  --    leagues_sync_playing_fields the fields.
  update public.leagues
  set organization_id = v_target_id
  where id = p_league_id;

  -- 4b. An organization left with, or reaching, exactly one league has one
  --     plan, on that league.
  if not v_delete_old then
    perform 1 from public.organizations o where o.id = v_old_organization_id for update;
    perform private.merge_single_league_organization_plan(v_old_organization_id);
  end if;
  perform private.merge_single_league_organization_plan(v_target_id);

  -- 5. The automatic organization left behind, now with no league or field.
  if v_delete_old then
    delete from public.organizations o where o.id = v_old_organization_id;
  end if;

  return v_target_id;
end;
$$;

comment on function public.move_league_to_organization(uuid, uuid) is
  'Moves a league to an organization (null: its own new automatic one) and returns the league''s organization afterwards. An automatic organization left with no league is deleted, its fields going with the league. Plans follow the league (see set_subscription_plan). Service role only.';

revoke execute on function public.move_league_to_organization(uuid, uuid) from public, anon, authenticated;
grant execute on function public.move_league_to_organization(uuid, uuid) to service_role;
