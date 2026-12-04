-- Plan writes and league moves don't lose or misplace plans
-- (docs/superpowers/specs/2026-12-04-organization-plans-design.md).
--
--   * set_subscription_plan reads a league's organization FOR SHARE, so a
--     concurrent move waits and the single-league and paid-organization checks
--     use the organization the league is in when they run.
--   * private.keep_inherited_league_plan: a league leaving a paid
--     organization that stays (it has other leagues) keeps the plan it had
--     from it, as a record of its own (or its own record raised to it),
--     unless the organization it joins already gives it that plan. Only tier,
--     status and the plan's dates are copied; price, contact and Zoho ids stay
--     with the organization.
--   * move_league_to_organization calls it before the move, with the old
--     organization locked.

-- 1. The plan a departing league had from its organization.
create or replace function private.keep_inherited_league_plan(
  p_league_id       uuid,
  p_from_org_id     uuid,
  p_to_org_id       uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from     public.subscriptions%rowtype;
  v_own      public.subscriptions%rowtype;
  v_from_name text;
  v_note     text;
begin
  select * into v_from
  from public.subscriptions s
  where s.organization_id = p_from_org_id
    and s.status in ('active', 'trial')
    and s.tier <> 'free';
  if not found then
    return;
  end if;

  -- The organization it joins already gives it this plan.
  if exists (
    select 1 from public.subscriptions s
    where s.organization_id = p_to_org_id
      and s.status in ('active', 'trial')
      and s.tier >= v_from.tier
  ) then
    return;
  end if;

  select o.name into v_from_name from public.organizations o where o.id = p_from_org_id;
  v_note := format('Kept from %s''s plan when the league moved on %s.', v_from_name, to_char(now(), 'YYYY-MM-DD'));

  select * into v_own
  from public.subscriptions s
  where s.league_id = p_league_id
    and s.status not in ('cancelled', 'expired')
  for update;

  if not found then
    insert into public.subscriptions (
      entity_type, league_id, tier, status,
      trial_starts_at, trial_ends_at, starts_at, ends_at, notes
    )
    values (
      'league', p_league_id, v_from.tier, v_from.status,
      v_from.trial_starts_at, v_from.trial_ends_at, v_from.starts_at, v_from.ends_at, v_note
    );
    return;
  end if;

  if v_own.status in ('active', 'trial') and v_own.tier >= v_from.tier then
    return;
  end if;

  update public.subscriptions s
  set tier   = v_from.tier,
      status = v_from.status,
      notes  = coalesce(s.notes || E'\n', '') || v_note
  where s.id = v_own.id;
end;
$$;

comment on function private.keep_inherited_league_plan(uuid, uuid, uuid) is
  'Gives a league leaving a paid organization the plan it had from it (a record of its own, or its own raised), unless the organization it joins already gives it that plan. Caller locks both organizations.';

revoke execute on function private.keep_inherited_league_plan(uuid, uuid, uuid) from public;

-- 2. set_subscription_plan, with the league read FOR SHARE.
create or replace function public.set_subscription_plan(
  p_entity_type     text,
  p_entity_id       uuid,
  p_tier            public.subscription_tier,
  p_status          public.subscription_status,
  p_details         jsonb default '{}'::jsonb,
  p_subscription_id uuid default null,
  p_create_only     boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity          text := p_entity_type;
  v_entity_id       uuid := p_entity_id;
  v_subscription_id uuid := p_subscription_id;
  v_details         jsonb := coalesce(p_details, '{}'::jsonb);
  v_organization_id uuid;
  v_league_count    integer;
  v_new_paid        boolean := p_tier <> 'free' and p_status in ('active', 'trial');
  v_org_paid        boolean;
  v_current         public.subscriptions%rowtype;
  v_paid_leagues    text;
  v_id              uuid;
begin
  if v_entity is null or v_entity not in ('team', 'league', 'organization') then
    raise exception 'Plans can be set for teams, leagues and organizations.'
      using errcode = '22023', hint = 'invalid_plan_entity';
  end if;

  -- 0. A closed record kept closed is history: it is edited in place, with no
  --    redirect and no rule checks, since nothing it says counts.
  if v_subscription_id is not null and p_status in ('cancelled', 'expired') then
    select s.id into v_id
    from public.subscriptions s
    where s.id = v_subscription_id
      and s.status in ('cancelled', 'expired')
      and s.entity_type::text = v_entity
      and case v_entity
            when 'team' then s.team_id = v_entity_id
            when 'league' then s.league_id = v_entity_id
            else s.organization_id = v_entity_id
          end
    for update;
    if v_id is not null then
      perform private.write_plan_fields(v_id, p_tier, p_status, v_details);
      return v_id;
    end if;
  end if;

  -- 1. The entity, and for leagues and organizations the organization, locked.
  if v_entity = 'team' then
    perform 1 from public.teams t where t.id = v_entity_id;
    if not found then
      raise exception 'Not found.' using errcode = 'P0001', hint = 'plan_entity_not_found';
    end if;
  else
    if v_entity = 'league' then
      -- Locked so a move waits, and the organization read is the committed one.
      select l.organization_id into v_organization_id from public.leagues l where l.id = v_entity_id for share;
    else
      select o.id into v_organization_id from public.organizations o where o.id = v_entity_id;
    end if;
    if v_organization_id is null then
      raise exception 'Not found.' using errcode = 'P0001', hint = 'plan_entity_not_found';
    end if;

    perform 1 from public.organizations o where o.id = v_organization_id for update;

    select count(*) into v_league_count
    from public.leagues l
    where l.organization_id = v_organization_id;

    -- 2. A single-league organization has one plan, on its league.
    if v_league_count = 1 then
      perform private.merge_single_league_organization_plan(v_organization_id);
      if v_entity = 'organization' then
        select l.id into v_entity_id from public.leagues l where l.organization_id = v_organization_id;
        v_entity := 'league';
        v_subscription_id := null;
      end if;
    elsif v_league_count >= 2 then
      select exists (
        select 1 from public.subscriptions s
        where s.organization_id = v_organization_id
          and s.status in ('active', 'trial')
          and s.tier <> 'free'
      ) into v_org_paid;

      -- 3. A league is made paid, or raised, only in a paid organization.
      if v_entity = 'league' and v_new_paid and not v_org_paid then
        select * into v_current
        from public.subscriptions s
        where s.league_id = v_entity_id
          and s.status not in ('cancelled', 'expired');
        if not (
          found
          and v_current.tier <> 'free'
          and v_current.status in ('active', 'trial')
          and p_tier <= v_current.tier
        ) then
          raise exception 'Put the organization on a paid plan first.'
            using errcode = 'P0001', hint = 'organization_plan_required';
        end if;
      end if;

      -- 4. The organization stays paid while a league has a paid plan of its own.
      if v_entity = 'organization' and not v_new_paid then
        select string_agg(l.name, ', ' order by l.name) into v_paid_leagues
        from public.leagues l
        where l.organization_id = v_organization_id
          and exists (
            select 1 from public.subscriptions s
            where s.league_id = l.id
              and s.status in ('active', 'trial')
              and s.tier <> 'free'
          );
        if v_paid_leagues is not null then
          raise exception 'Drop the organization''s paid leagues to Free first.'
            using errcode = 'P0001', hint = 'leagues_have_paid_plans', detail = v_paid_leagues;
        end if;
      end if;
    end if;
  end if;

  -- 5. The record to write: the one named, else the entity's open record.
  if v_subscription_id is not null then
    select s.id into v_id
    from public.subscriptions s
    where s.id = v_subscription_id
      and s.entity_type::text = v_entity
      and case v_entity
            when 'team' then s.team_id = v_entity_id
            when 'league' then s.league_id = v_entity_id
            else s.organization_id = v_entity_id
          end
    for update;
    if v_id is null then
      raise exception 'That subscription belongs to something else.'
        using errcode = 'P0001', hint = 'plan_subscription_mismatch';
    end if;
  else
    select s.id into v_id
    from public.subscriptions s
    where s.status not in ('cancelled', 'expired')
      and case v_entity
            when 'team' then s.team_id = v_entity_id
            when 'league' then s.league_id = v_entity_id
            else s.organization_id = v_entity_id
          end
    for update;
    if v_id is not null and p_create_only then
      raise exception 'This already has an open plan. Edit that one instead.'
        using errcode = 'P0001', hint = 'plan_already_open';
    end if;
  end if;

  if v_id is null then
    insert into public.subscriptions (entity_type, team_id, league_id, organization_id, tier, status)
    values (
      v_entity::public.billable_entity_type,
      case when v_entity = 'team' then v_entity_id end,
      case when v_entity = 'league' then v_entity_id end,
      case when v_entity = 'organization' then v_entity_id end,
      p_tier,
      p_status
    )
    returning id into v_id;
  end if;

  -- 6. Tier, status and the named billing fields.
  perform private.write_plan_fields(v_id, p_tier, p_status, v_details);

  return v_id;
end;
$$;

-- 3. move_league_to_organization, keeping the inherited plan.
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
  --     organization about to be deleted becomes the league's first; leaving
  --     an organization that stays, it keeps the plan it had from it.
  if v_delete_old then
    perform private.merge_single_league_organization_plan(v_old_organization_id);
  else
    perform 1 from public.organizations o where o.id = v_old_organization_id for update;
    perform private.keep_inherited_league_plan(p_league_id, v_old_organization_id, v_target_id);
  end if;

  -- 4. The move. leagues_sync_organization_league_staff syncs the seats,
  --    leagues_sync_playing_fields the fields.
  update public.leagues
  set organization_id = v_target_id
  where id = p_league_id;

  -- 4b. An organization left with, or reaching, exactly one league has one
  --     plan, on that league.
  if not v_delete_old then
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
