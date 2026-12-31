BEGIN;
SELECT plan(14);

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('41111111-1111-4111-8111-111111111111', '00000000-0000-0000-0000-000000000000', 'stripe-test@example.test',
        'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now());
INSERT INTO public.teams (id, name, created_by)
VALUES ('42222222-2222-4222-8222-222222222222', 'Stripe Billing Test', '41111111-1111-4111-8111-111111111111');
INSERT INTO public.team_members (team_id, user_id, role, is_active)
VALUES ('42222222-2222-4222-8222-222222222222', '41111111-1111-4111-8111-111111111111', 'head_coach', true)
ON CONFLICT DO NOTHING;

CREATE FUNCTION pg_temp.team() RETURNS uuid LANGUAGE sql AS $$ SELECT '42222222-2222-4222-8222-222222222222'::uuid $$;
CREATE FUNCTION pg_temp.actor() RETURNS uuid LANGUAGE sql AS $$ SELECT '41111111-1111-4111-8111-111111111111'::uuid $$;
CREATE FUNCTION pg_temp.billing() RETURNS public.stripe_team_billing LANGUAGE sql AS $$
  SELECT b FROM public.stripe_team_billing b WHERE team_id = pg_temp.team()
$$;
CREATE FUNCTION pg_temp.apply(p_status text, p_tier public.subscription_tier, p_paid boolean, p_version integer DEFAULT NULL)
RETURNS text LANGUAGE sql AS $$
  SELECT public.apply_stripe_team_subscription(
    pg_temp.team(), (pg_temp.billing()).checkout_attempt_id, coalesce(p_version, (pg_temp.billing()).sync_version),
    'sub_test', 'cus_test', p_status, p_tier, 399, now() + interval '1 month', false, p_paid)
$$;
SELECT lives_ok($$ SELECT public.reserve_stripe_team_checkout(pg_temp.team(), pg_temp.actor(), 'price_test') $$, 'Coach reserves checkout');
SELECT is((public.reserve_stripe_team_checkout(pg_temp.team(), pg_temp.actor(), 'price_test')->>'checkout_attempt_id')::uuid,
          (pg_temp.billing()).checkout_attempt_id, 'Same checkout is reused');
SELECT throws_ok($$ SELECT public.reserve_stripe_team_checkout(pg_temp.team(), pg_temp.actor(), 'price_other') $$,
  'P0001', 'A checkout or subscription already exists for this team', 'A second price cannot open a duplicate checkout');
SELECT throws_ok($$ SELECT public.reserve_stripe_team_checkout(pg_temp.team(), gen_random_uuid(), 'price_test') $$,
  '42501', 'Team billing not found', 'An unauthorized actor cannot reserve checkout');
SELECT throws_ok($$ SELECT public.set_manual_subscription_plan('team', pg_temp.team(), 'pro', 'active') $$,
  'P0001', 'This team is billed through Stripe', 'Manual billing cannot race the Stripe checkout');
SELECT is(pg_temp.apply('incomplete', 'starter', false), 'applied', 'Incomplete payment is recorded');
SELECT is((SELECT count(*)::integer FROM public.subscriptions WHERE team_id = pg_temp.team() AND status = 'active'), 0,
  'Unpaid checkout grants no active subscription');
SELECT is(pg_temp.apply('active', 'starter', true, 0), 'retry', 'Stale sync version must retry');
SELECT is(pg_temp.apply('active', 'starter', true), 'applied', 'Paid subscription activates the tier');
SELECT is((SELECT tier::text FROM public.subscriptions WHERE team_id = pg_temp.team() AND status = 'active'), 'starter', 'Existing tier resolver reads Starter');
SELECT is(pg_temp.apply('past_due', 'pro', false), 'applied', 'Payment retry state is recorded');
SELECT is((SELECT tier::text FROM public.subscriptions WHERE team_id = pg_temp.team() AND status = 'active'), 'starter', 'Failed upgrade retains the paid tier');
SELECT is(pg_temp.apply('canceled', 'starter', false), 'applied', 'Canceled subscription reconciles');
SELECT is((SELECT count(*)::integer FROM public.subscriptions WHERE team_id = pg_temp.team() AND status = 'active'), 0, 'Cancellation removes paid access');

SELECT * FROM finish();
ROLLBACK;
