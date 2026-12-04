-- Organization plans (docs/superpowers/specs/2026-12-04-organization-plans-design.md).
--
-- An organization can hold a subscription record of its own. A league's plan
-- is the higher of its own record and its organization's. Every team, league
-- and organization plan write goes through set_subscription_plan, which holds
-- the rules:
--   * an organization with one league has one plan, stored on the league;
--   * a league in a multi-league organization can be made paid (or raised)
--     only while the organization is paid;
--   * a multi-league organization can't drop below paid while a league in it
--     has a paid plan of its own.
-- "Paid" = a tier other than free that is active or on trial. "Open" = not
-- cancelled or expired (one open record per entity). A trigger on leagues
-- keeps a single-league organization's plan on its league whenever a league
-- is added, removed or moved.

-- 1. Organization records.
alter table public.subscriptions
  add column if not exists organization_id uuid references public.organizations(id) on delete cascade;

create index if not exists idx_subscriptions_organization_id on public.subscriptions(organization_id);

create unique index if not exists idx_subscriptions_organization_unique_active
  on public.subscriptions(organization_id)
  where organization_id is not null and status not in ('cancelled', 'expired');

alter table public.subscriptions
  drop constraint if exists subscriptions_entity_check;

alter table public.subscriptions
  add constraint subscriptions_entity_check check (
    (entity_type = 'team'         and team_id is not null         and league_id is null and user_id is null and organization_id is null) or
    (entity_type = 'league'       and league_id is not null       and team_id is null   and user_id is null and organization_id is null) or
    (entity_type = 'player'       and user_id is not null         and team_id is null   and league_id is null and organization_id is null) or
    (entity_type = 'organization' and organization_id is not null and team_id is null   and league_id is null and user_id is null)
  );

-- 2. A stray organization record of a single-league organization (left from
--    when it had more leagues) becomes its league's plan, keeping the higher
--    of the two so nobody loses access. The caller holds the organization row.
create or replace function private.merge_single_league_organization_plan(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_league_count integer;
  v_league_id    uuid;
  v_league_name  text;
  v_org          public.subscriptions%rowtype;
  v_own          public.subscriptions%rowtype;
  v_take_org     boolean;
begin
  select count(*) into v_league_count
  from public.leagues l
  where l.organization_id = p_organization_id;
  if v_league_count <> 1 then
    return;
  end if;

  select l.id, l.name into v_league_id, v_league_name
  from public.leagues l
  where l.organization_id = p_organization_id;

  select * into v_org
  from public.subscriptions s
  where s.organization_id = p_organization_id
    and s.status not in ('cancelled', 'expired')
  for update;
  if not found then
    return;
  end if;

  select * into v_own
  from public.subscriptions s
  where s.league_id = v_league_id
    and s.status not in ('cancelled', 'expired')
  for update;

  if not found then
    update public.subscriptions
    set entity_type     = 'league',
        league_id       = v_league_id,
        organization_id = null
    where id = v_org.id;
    return;
  end if;

  v_take_org := v_org.status in ('active', 'trial')
    and (v_own.status not in ('active', 'trial') or v_org.tier > v_own.tier);

  update public.subscriptions
  set status = 'cancelled',
      notes  = coalesce(notes || E'\n', '')
               || format('Merged into %s''s plan on %s.', v_league_name, to_char(now(), 'YYYY-MM-DD'))
  where id = v_org.id;

  update public.subscriptions s
  set tier                  = case when v_take_org then v_org.tier else s.tier end,
      status                = case when v_take_org then v_org.status else s.status end,
      billing_contact_name  = coalesce(s.billing_contact_name, v_org.billing_contact_name),
      billing_contact_email = coalesce(s.billing_contact_email, v_org.billing_contact_email),
      trial_starts_at       = coalesce(s.trial_starts_at, v_org.trial_starts_at),
      trial_ends_at         = coalesce(s.trial_ends_at, v_org.trial_ends_at),
      starts_at             = coalesce(s.starts_at, v_org.starts_at),
      ends_at               = coalesce(s.ends_at, v_org.ends_at),
      monthly_price_cents   = coalesce(s.monthly_price_cents, v_org.monthly_price_cents),
      zoho_account_id       = coalesce(s.zoho_account_id, v_org.zoho_account_id),
      zoho_deal_id          = coalesce(s.zoho_deal_id, v_org.zoho_deal_id)
  where s.id = v_own.id;
end;
$$;

comment on function private.merge_single_league_organization_plan(uuid) is
  'When an organization has exactly one league and an open record of its own, makes that record the league''s plan (or merges it into the league''s, keeping the higher). Caller locks the organization.';

revoke execute on function private.merge_single_league_organization_plan(uuid) from public;

-- 3. Tier, status, and each billing field the details name (null clears).
create or replace function private.write_plan_fields(
  p_id      uuid,
  p_tier    public.subscription_tier,
  p_status  public.subscription_status,
  p_details jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.subscriptions s
  set tier                  = p_tier,
      status                = p_status,
      billing_contact_name  = case when p_details ? 'billing_contact_name' then p_details->>'billing_contact_name' else s.billing_contact_name end,
      billing_contact_email = case when p_details ? 'billing_contact_email' then p_details->>'billing_contact_email' else s.billing_contact_email end,
      trial_starts_at       = case when p_details ? 'trial_starts_at' then (p_details->>'trial_starts_at')::timestamptz else s.trial_starts_at end,
      trial_ends_at         = case when p_details ? 'trial_ends_at' then (p_details->>'trial_ends_at')::timestamptz else s.trial_ends_at end,
      starts_at             = case when p_details ? 'starts_at' then (p_details->>'starts_at')::timestamptz else s.starts_at end,
      ends_at               = case when p_details ? 'ends_at' then (p_details->>'ends_at')::timestamptz else s.ends_at end,
      monthly_price_cents   = case when p_details ? 'monthly_price_cents' then (p_details->>'monthly_price_cents')::integer else s.monthly_price_cents end,
      notes                 = case when p_details ? 'notes' then p_details->>'notes' else s.notes end
  where s.id = p_id;
end;
$$;

revoke execute on function private.write_plan_fields(uuid, public.subscription_tier, public.subscription_status, jsonb) from public;

-- 4. The one way team, league and organization plans are written.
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
      select l.organization_id into v_organization_id from public.leagues l where l.id = v_entity_id;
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

comment on function public.set_subscription_plan(text, uuid, public.subscription_tier, public.subscription_status, jsonb, uuid, boolean) is
  'Sets a team''s, league''s or organization''s plan under the organization plan rules (a single-league organization''s plan is its league''s; a league is made paid only in a paid organization; an organization stays paid while a league has its own paid plan). A closed record kept closed is edited in place; p_create_only refuses an existing open plan (HINT plan_already_open). Returns the record id. Service role only.';

revoke execute on function public.set_subscription_plan(text, uuid, public.subscription_tier, public.subscription_status, jsonb, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.set_subscription_plan(text, uuid, public.subscription_tier, public.subscription_status, jsonb, uuid, boolean)
  to service_role;

-- 5. Adding, removing or moving a league keeps a single-league organization's
--    plan on its league: an organization plan made while it had no leagues
--    becomes its first league's (so a second league starts on Free), and one
--    left when it drops back to one league merges into that league's.
create or replace function private.leagues_merge_organization_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_organization_ids uuid[];
  v_organization_id  uuid;
begin
  if tg_op = 'INSERT' then
    v_organization_ids := array[new.organization_id];
  elsif tg_op = 'DELETE' then
    v_organization_ids := array[old.organization_id];
  else
    v_organization_ids := array[old.organization_id, new.organization_id];
  end if;

  foreach v_organization_id in array v_organization_ids
  loop
    continue when v_organization_id is null;
    perform 1 from public.organizations o where o.id = v_organization_id for update;
    perform private.merge_single_league_organization_plan(v_organization_id);
  end loop;
  return null;
end;
$$;

revoke execute on function private.leagues_merge_organization_plan() from public;

drop trigger if exists leagues_merge_organization_plan on public.leagues;
create trigger leagues_merge_organization_plan
  after insert or delete or update of organization_id on public.leagues
  for each row execute function private.leagues_merge_organization_plan();
