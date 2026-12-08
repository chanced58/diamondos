-- Plan rules carry the Player Pro add-on (20261215000000_roster_player_pro.sql):
--
--   * private.write_plan_fields (behind set_subscription_plan) sets
--     includes_player_pro and player_pro_grace_days when p_details names them;
--     a JSON null resets them to false / 30.
--   * private.merge_single_league_organization_plan: the merged league plan
--     includes Player Pro if either record did (the organization's only while
--     active or on trial), with the larger grace days.
--   * private.keep_inherited_league_plan: a league leaving an organization
--     whose plan includes Player Pro keeps it, whatever the tiers, unless the
--     organization it joins includes it too. The add-on is independent of tier,
--     so a Free organization plan with it is inherited too.

-- 1. Plan writes. -------------------------------------------------------------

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
      notes                 = case when p_details ? 'notes' then p_details->>'notes' else s.notes end,
      includes_player_pro   = case when p_details ? 'includes_player_pro'
                                then coalesce((p_details->>'includes_player_pro')::boolean, false)
                                else s.includes_player_pro end,
      player_pro_grace_days = case when p_details ? 'player_pro_grace_days'
                                then coalesce((p_details->>'player_pro_grace_days')::smallint, 30)
                                else s.player_pro_grace_days end
  where s.id = p_id;
end;
$$;

revoke execute on function private.write_plan_fields(uuid, public.subscription_tier, public.subscription_status, jsonb) from public;

-- 2. The single-league merge. -------------------------------------------------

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
  v_org_gives_pro boolean;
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
  -- Only a record that counts passes on Player Pro: a past due one covers nobody.
  v_org_gives_pro := v_org.status in ('active', 'trial') and v_org.includes_player_pro;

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
      zoho_deal_id          = coalesce(s.zoho_deal_id, v_org.zoho_deal_id),
      includes_player_pro   = s.includes_player_pro or v_org_gives_pro,
      player_pro_grace_days = case
                                when v_org_gives_pro and not s.includes_player_pro then v_org.player_pro_grace_days
                                when v_org_gives_pro then greatest(s.player_pro_grace_days, v_org.player_pro_grace_days)
                                else s.player_pro_grace_days
                              end
  where s.id = v_own.id;
end;
$$;

comment on function private.merge_single_league_organization_plan(uuid) is
  'When an organization has exactly one league and an open record of its own, makes that record the league''s plan (or merges it into the league''s, keeping the higher tier and the Player Pro add-on). Caller locks the organization.';

revoke execute on function private.merge_single_league_organization_plan(uuid) from public;

-- 3. A league leaving keeps what it had. ------------------------------------------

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
  v_from        public.subscriptions%rowtype;
  v_own         public.subscriptions%rowtype;
  v_from_name   text;
  v_note        text;
  v_tier_needed boolean;
  v_flag_needed boolean;
  v_raise_tier  boolean;
  v_add_flag    boolean;
begin
  select * into v_from
  from public.subscriptions s
  where s.organization_id = p_from_org_id
    and s.status in ('active', 'trial');
  if not found then
    return;
  end if;

  -- The tier it had, unless the organization it joins already gives it.
  v_tier_needed := v_from.tier <> 'free' and not exists (
    select 1 from public.subscriptions s
    where s.organization_id = p_to_org_id
      and s.status in ('active', 'trial')
      and s.tier >= v_from.tier
  );
  -- The Player Pro add-on, unless the organization it joins includes it too.
  v_flag_needed := v_from.includes_player_pro and not exists (
    select 1 from public.subscriptions s
    where s.organization_id = p_to_org_id
      and s.status in ('active', 'trial')
      and s.includes_player_pro
  );
  if not v_tier_needed and not v_flag_needed then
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
      trial_starts_at, trial_ends_at, starts_at, ends_at,
      includes_player_pro, player_pro_grace_days, notes
    )
    values (
      'league', p_league_id,
      case when v_tier_needed then v_from.tier else 'free'::public.subscription_tier end,
      v_from.status,
      -- The status is copied, so its dates are too: a kept trial keeps its end.
      v_from.trial_starts_at,
      v_from.trial_ends_at,
      v_from.starts_at,
      v_from.ends_at,
      v_flag_needed,
      case when v_flag_needed then v_from.player_pro_grace_days else 30 end,
      v_note
    );
    return;
  end if;

  v_raise_tier := v_tier_needed
    and not (v_own.status in ('active', 'trial') and v_own.tier >= v_from.tier);
  -- An own past_due record gains the add-on but stays past_due, so it covers
  -- nobody until its status counts again.
  v_add_flag := v_flag_needed
    and not (v_own.includes_player_pro and v_own.player_pro_grace_days >= v_from.player_pro_grace_days);
  if not v_raise_tier and not v_add_flag then
    return;
  end if;

  update public.subscriptions s
  set tier                  = case when v_raise_tier then v_from.tier else s.tier end,
      status                = case when v_raise_tier then v_from.status else s.status end,
      trial_starts_at       = case when v_raise_tier then v_from.trial_starts_at else s.trial_starts_at end,
      trial_ends_at         = case when v_raise_tier then v_from.trial_ends_at else s.trial_ends_at end,
      starts_at             = case when v_raise_tier then v_from.starts_at else s.starts_at end,
      ends_at               = case when v_raise_tier then v_from.ends_at else s.ends_at end,
      includes_player_pro   = s.includes_player_pro or v_add_flag,
      player_pro_grace_days = case
                                when v_add_flag and not s.includes_player_pro then v_from.player_pro_grace_days
                                when v_add_flag then greatest(s.player_pro_grace_days, v_from.player_pro_grace_days)
                                else s.player_pro_grace_days
                              end,
      notes                 = coalesce(s.notes || E'\n', '') || v_note
  where s.id = v_own.id;
end;
$$;

comment on function private.keep_inherited_league_plan(uuid, uuid, uuid) is
  'Gives a league leaving an organization the plan it had from it: the paid tier (with its dates) unless the organization it joins gives that tier, and the Player Pro add-on (with the larger grace days) unless the organization it joins includes it. Caller locks both organizations.';

revoke execute on function private.keep_inherited_league_plan(uuid, uuid, uuid) from public;
