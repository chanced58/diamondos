-- Stripe owns payment state. The established subscriptions table continues to
-- own feature access. A team has one Stripe Checkout attempt/subscription at a time.
create table public.stripe_team_billing (
  team_id uuid primary key references public.teams(id) on delete cascade,
  checkout_attempt_id uuid not null unique default gen_random_uuid(),
  checkout_price_id text not null,
  checkout_started_at timestamptz not null default now(),
  checkout_session_id text unique,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  subscription_id uuid unique references public.subscriptions(id) on delete set null,
  stripe_status text not null default 'checkout_pending',
  past_due_since timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  sync_version integer not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.stripe_team_billing enable row level security;
revoke all on public.stripe_team_billing from public, anon, authenticated;
grant select, update on public.stripe_team_billing to service_role;

-- An open checkout can still be paid, and an open subscription can still bill.
-- Close it in Stripe before deleting the team. Closed billing records cascade.
create function private.guard_stripe_team_deletion()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.stripe_team_billing where team_id = old.id
      and stripe_status not in ('canceled', 'incomplete_expired', 'checkout_expired')) then
    raise exception 'Close the team Stripe checkout or subscription before deleting the team'
      using errcode = 'P0001', hint = 'stripe_billing_open';
  end if;
  return old;
end;
$$;
create trigger guard_stripe_team_deletion before delete on public.teams
for each row execute function private.guard_stripe_team_deletion();

-- Serialize new attempts for one team. Retries reuse the same Stripe
-- idempotency key and a new attempt cannot replace a payable subscription.
create function public.reserve_stripe_team_checkout(
  p_team_id uuid, p_actor_id uuid, p_price_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_billing public.stripe_team_billing;
begin
  perform 1 from public.teams where id = p_team_id for update;
  if not found or not exists (
    select 1 from public.team_members
    where team_id = p_team_id and user_id = p_actor_id and is_active
      and role in ('head_coach', 'athletic_director')
  ) then
    raise exception 'Team billing not found' using errcode = '42501';
  end if;

  select * into v_billing from public.stripe_team_billing
  where team_id = p_team_id for update;

  if found and v_billing.stripe_status not in ('canceled', 'incomplete_expired', 'checkout_expired') then
    if v_billing.stripe_status = 'checkout_pending' and v_billing.checkout_price_id = p_price_id then
      return to_jsonb(v_billing);
    end if;
    raise exception 'A checkout or subscription already exists for this team'
      using errcode = 'P0001', hint = 'stripe_billing_open';
  end if;

  if exists (
    select 1 from public.subscriptions
    where entity_type = 'team' and team_id = p_team_id
      and status not in ('cancelled', 'expired')
      and (includes_player_pro or (tier <> 'free' and status <> 'trial'))
  ) then
    raise exception 'This team already has a paid or manually managed plan'
      using errcode = 'P0001', hint = 'stripe_manual_plan';
  end if;

  insert into public.stripe_team_billing (team_id, checkout_price_id)
  values (p_team_id, p_price_id)
  on conflict (team_id) do update set
    checkout_attempt_id = gen_random_uuid(),
    checkout_price_id = excluded.checkout_price_id,
    checkout_started_at = now(),
    checkout_session_id = null,
    stripe_subscription_id = null,
    subscription_id = null,
    stripe_status = 'checkout_pending',
    past_due_since = null,
    current_period_end = null,
    cancel_at_period_end = false,
    sync_version = public.stripe_team_billing.sync_version + 1,
    updated_at = now()
  returning * into v_billing;
  return to_jsonb(v_billing);
end;
$$;

-- A checkout may only be released after Stripe says it expired. Match the
-- attempt so a delayed expiry cannot release another checkout.
create function public.expire_stripe_team_checkout(p_team_id uuid, p_attempt_id uuid, p_forget_customer boolean default false)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.stripe_team_billing
  set stripe_status = 'checkout_expired',
      stripe_customer_id = case when p_forget_customer then null else stripe_customer_id end,
      sync_version = sync_version + 1, updated_at = now()
  where team_id = p_team_id and checkout_attempt_id = p_attempt_id
    and stripe_status = 'checkout_pending' and stripe_subscription_id is null;
$$;

-- A webhook fetches Stripe's current subscription after reading sync_version.
-- Competing deliveries must refetch on a version mismatch. A canceled
-- subscription can never overwrite a more recent checkout attempt.
create function public.apply_stripe_team_subscription(
  p_team_id uuid,
  p_attempt_id uuid,
  p_expected_version integer,
  p_stripe_subscription_id text,
  p_customer_id text,
  p_stripe_status text,
  p_tier public.subscription_tier,
  p_monthly_price_cents integer,
  p_period_end timestamptz,
  p_cancel_at_period_end boolean,
  p_paid boolean
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_billing public.stripe_team_billing;
  v_plan public.subscriptions;
  v_plan_id uuid;
  v_details jsonb;
begin
  select * into v_billing from public.stripe_team_billing
  where team_id = p_team_id for update;
  if not found or v_billing.checkout_attempt_id <> p_attempt_id
    or (v_billing.stripe_subscription_id is not null and v_billing.stripe_subscription_id <> p_stripe_subscription_id)
    or v_billing.stripe_status = 'checkout_expired' then
    return 'ignored';
  end if;
  if v_billing.sync_version <> p_expected_version then
    return 'retry';
  end if;
  if v_billing.stripe_status in ('canceled', 'incomplete_expired') then
    return 'ignored';
  end if;
  if p_stripe_status not in ('active', 'trialing', 'past_due', 'incomplete', 'unpaid', 'paused', 'canceled', 'incomplete_expired')
    or (p_stripe_status not in ('canceled', 'unpaid', 'paused', 'incomplete_expired', 'past_due') and
      (p_tier is null or p_tier not in ('starter', 'pro', 'all_star') or p_monthly_price_cents is null or p_monthly_price_cents <= 0 or p_period_end is null))
    or (v_billing.stripe_customer_id is not null and v_billing.stripe_customer_id <> p_customer_id) then
    raise exception 'Invalid Stripe subscription state' using errcode = '22023';
  end if;

  v_plan_id := v_billing.subscription_id;

  -- The first payment can replace an existing Free or trial plan. An
  -- unrelated manual paid record must never be overwritten by a webhook.
  if p_stripe_status = 'active' and p_paid then
    if v_plan_id is null then
      select * into v_plan from public.subscriptions
      where entity_type = 'team' and team_id = p_team_id
        and status not in ('cancelled', 'expired') for update;
      if found then
        if v_plan.includes_player_pro or (v_plan.tier <> 'free' and v_plan.status <> 'trial') then
          raise exception 'A manually managed plan was added during Stripe checkout'
            using errcode = 'P0001', hint = 'stripe_manual_plan';
        end if;
        -- Preserve the old record in history; the new Stripe record has its own lifespan.
        update public.subscriptions set status = 'cancelled', ends_at = now() where id = v_plan.id;
      end if;
    end if;
    v_details := jsonb_build_object(
      'monthly_price_cents', p_monthly_price_cents,
      'starts_at', now(),
      'ends_at', p_period_end,
      'includes_player_pro', false
    );
    if v_plan_id is not null then
      v_details := v_details - 'starts_at';
    end if;
    v_plan_id := public.set_subscription_plan('team', p_team_id, p_tier, 'active', v_details, v_plan_id);
  elsif v_plan_id is not null and (p_stripe_status in ('canceled', 'unpaid', 'paused', 'incomplete_expired')
      or (p_stripe_status = 'past_due' and v_billing.past_due_since <= now() - interval '14 days')) then
    -- End only this Stripe-owned record. The resolver can fall back to the
    -- league/tournament or Free. During payment retries keep the paid tier.
    update public.subscriptions
    set status = 'cancelled', ends_at = now()
    where id = v_plan_id and status not in ('cancelled', 'expired');
  end if;

  update public.stripe_team_billing
  set stripe_subscription_id = p_stripe_subscription_id,
      stripe_customer_id = p_customer_id,
      stripe_status = p_stripe_status,
      past_due_since = case when p_stripe_status = 'past_due' then coalesce(v_billing.past_due_since, now()) else null end,
      subscription_id = v_plan_id,
      current_period_end = p_period_end,
      cancel_at_period_end = p_cancel_at_period_end,
      sync_version = sync_version + 1,
      updated_at = now()
  where team_id = p_team_id;
  return 'applied';
end;
$$;

revoke execute on function public.reserve_stripe_team_checkout(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.expire_stripe_team_checkout(uuid, uuid, boolean) from public, anon, authenticated;
revoke execute on function public.apply_stripe_team_subscription(uuid, uuid, integer, text, text, text, public.subscription_tier, integer, timestamptz, boolean, boolean) from public, anon, authenticated;
grant execute on function public.reserve_stripe_team_checkout(uuid, uuid, text) to service_role;
grant execute on function public.expire_stripe_team_checkout(uuid, uuid, boolean) to service_role;
grant execute on function public.apply_stripe_team_subscription(uuid, uuid, integer, text, text, text, public.subscription_tier, integer, timestamptz, boolean, boolean) to service_role;

-- Stripe can leave a subscription past_due indefinitely without another event.
-- Serialize with webhook reconciliation and close only the Stripe-owned plan.
create function private.expire_stripe_past_due_plans()
returns void language sql security definer set search_path = '' as $$
  with overdue as (
    select subscription_id from public.stripe_team_billing
    where stripe_status = 'past_due' and past_due_since <= now() - interval '14 days'
      and subscription_id is not null for update skip locked
  )
  update public.subscriptions s set status = 'cancelled', ends_at = now()
  from overdue where s.id = overdue.subscription_id and s.status not in ('cancelled', 'expired');
$$;
revoke execute on function private.expire_stripe_past_due_plans() from public, anon, authenticated, service_role;
select cron.schedule('expire-stripe-past-due-plans', '15 * * * *', 'select private.expire_stripe_past_due_plans()');

-- Real administrative writes use the same lock as checkout reservations. The
-- preview function still uses set_subscription_plan inside its rollback.
create function public.set_manual_subscription_plan(
  p_entity_type text, p_entity_id uuid, p_tier public.subscription_tier,
  p_status public.subscription_status, p_details jsonb default '{}'::jsonb,
  p_subscription_id uuid default null, p_create_only boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_entity_type = 'team' then
    perform 1 from public.teams where id = p_entity_id for update;
    if exists (
      select 1 from public.stripe_team_billing
      where team_id = p_entity_id and stripe_status not in ('canceled', 'incomplete_expired', 'checkout_expired')
    ) then
      raise exception 'This team is billed through Stripe' using errcode = 'P0001', hint = 'stripe_billing_open';
    end if;
  end if;
  return public.set_subscription_plan(p_entity_type, p_entity_id, p_tier, p_status, p_details, p_subscription_id, p_create_only);
end;
$$;
revoke execute on function public.set_manual_subscription_plan(text, uuid, public.subscription_tier, public.subscription_status, jsonb, uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_manual_subscription_plan(text, uuid, public.subscription_tier, public.subscription_status, jsonb, uuid, boolean) to service_role;
