BEGIN;
SELECT plan(43);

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
CREATE TEMP TABLE original_stripe_plan AS SELECT (pg_temp.billing()).subscription_id AS id;
SELECT is(pg_temp.apply('past_due', 'pro', false), 'applied', 'Payment retry state is recorded');
SELECT is((SELECT tier::text FROM public.subscriptions WHERE team_id = pg_temp.team() AND status = 'active'), 'starter', 'Failed upgrade retains the paid tier');
SELECT ok((pg_temp.billing()).past_due_since IS NOT NULL, 'First failed renewal starts the grace period');
UPDATE public.stripe_team_billing SET past_due_since = now() - interval '15 days' WHERE team_id = pg_temp.team();
SELECT is(pg_temp.apply('past_due', NULL, false), 'applied', 'Past due state reconciles without a catalog match');
SELECT is((SELECT count(*)::integer FROM public.subscriptions WHERE team_id = pg_temp.team() AND status = 'active'), 0, 'Webhook after grace closes paid access');
SELECT is(pg_temp.apply('active', 'starter', true), 'applied', 'Payment recovery restores access');
SELECT is((SELECT id FROM public.subscriptions WHERE team_id = pg_temp.team() AND status = 'active'), (SELECT id FROM original_stripe_plan), 'Webhook recovery restores the original paid record');
SELECT ok((pg_temp.billing()).past_due_since IS NULL, 'Paid recovery clears the grace timer');
SELECT public.apply_stripe_team_subscription(pg_temp.team(), (pg_temp.billing()).checkout_attempt_id, (pg_temp.billing()).sync_version,
  'sub_test', 'cus_test', 'past_due', NULL, NULL, NULL, false, false);
UPDATE public.stripe_team_billing SET past_due_since = now() - interval '15 days' WHERE team_id = pg_temp.team();
SELECT private.expire_stripe_past_due_plans();
SELECT is((SELECT count(*)::integer FROM public.subscriptions WHERE team_id = pg_temp.team() AND status = 'active'), 0, 'Hourly grace job ends access without another webhook');
SELECT is(pg_temp.apply('active', 'starter', true), 'applied', 'Payment recovery after hourly expiry restores the original plan');
SELECT is((SELECT id FROM public.subscriptions WHERE team_id = pg_temp.team() AND status = 'active'), (SELECT id FROM original_stripe_plan), 'Hourly-expiry recovery restores the original paid record');
SELECT is(public.apply_stripe_team_subscription(pg_temp.team(), (pg_temp.billing()).checkout_attempt_id, (pg_temp.billing()).sync_version,
  'sub_test', 'cus_test', 'canceled', NULL, NULL, NULL, false, false), 'applied', 'Cancellation reconciles without checking the old price');
SELECT is((SELECT count(*)::integer FROM public.subscriptions WHERE team_id = pg_temp.team() AND status = 'active'), 0, 'Cancellation removes paid access');

SELECT ok(not has_table_privilege('authenticated', 'public.stripe_team_billing', 'SELECT'), 'Customers cannot read Stripe identifiers directly');
SELECT ok(not has_table_privilege('service_role', 'public.stripe_team_billing', 'INSERT'), 'Service role reserves through the RPC');
SELECT ok(has_function_privilege('service_role', 'public.set_subscription_plan(text,uuid,public.subscription_tier,public.subscription_status,jsonb,uuid,boolean)', 'EXECUTE'), 'Legacy web plan RPC remains available during migration-first deployment');
CREATE TEMP TABLE old_stripe_attempt AS SELECT (pg_temp.billing()).checkout_attempt_id AS id;
SELECT lives_ok($$ SELECT public.reserve_stripe_team_checkout(pg_temp.team(), pg_temp.actor(), 'price_test') $$, 'Canceled team can subscribe again');
SELECT is((pg_temp.billing()).stripe_customer_id, 'cus_test', 'Resubscription retains the existing Stripe customer');
SELECT is(public.apply_stripe_team_subscription(pg_temp.team(), (SELECT id FROM old_stripe_attempt), (pg_temp.billing()).sync_version,
  'sub_test', 'cus_test', 'active', 'starter', 399, now() + interval '1 month', false, true),
  'ignored', 'A late event for the old subscription cannot grant access to a new attempt');
SELECT throws_ok($$ DELETE FROM public.teams WHERE id = pg_temp.team() $$,
  'P0001', 'Close the team Stripe checkout or subscription before deleting the team', 'Payable checkout blocks team deletion');
SELECT public.expire_stripe_team_checkout(pg_temp.team(), (pg_temp.billing()).checkout_attempt_id, true);
SELECT ok((pg_temp.billing()).stripe_customer_id IS NULL, 'Rejected deleted customer is forgotten');
SELECT lives_ok($$ DELETE FROM public.teams WHERE id = pg_temp.team() $$, 'Closed checkout no longer blocks deleting the team');
SELECT is((SELECT count(*)::integer FROM public.stripe_team_billing WHERE team_id = pg_temp.team()), 0, 'Closed billing record cascades when team is deleted');

INSERT INTO public.teams (id, name, created_by)
VALUES ('43333333-3333-4333-8333-333333333333', 'Stripe Trial Test', pg_temp.actor());
INSERT INTO public.team_members (team_id, user_id, role, is_active)
VALUES ('43333333-3333-4333-8333-333333333333', pg_temp.actor(), 'head_coach', true)
ON CONFLICT DO NOTHING;
SELECT public.set_manual_subscription_plan('team', '43333333-3333-4333-8333-333333333333', 'starter', 'trial');
SELECT lives_ok($$ SELECT public.reserve_stripe_team_checkout('43333333-3333-4333-8333-333333333333', pg_temp.actor(), 'price_pro') $$, 'A trial team can reserve its first paid checkout');
SELECT is(public.apply_stripe_team_subscription('43333333-3333-4333-8333-333333333333',
    (SELECT checkout_attempt_id FROM public.stripe_team_billing WHERE team_id = '43333333-3333-4333-8333-333333333333'),
    0, 'sub_trial', 'cus_trial', 'active', 'pro', 599, now()+interval '1 month', false, true),
    'applied', 'A paid invoice replaces the trial');
SELECT is((SELECT count(*)::integer FROM public.subscriptions WHERE team_id = '43333333-3333-4333-8333-333333333333' AND status = 'trial'), 0, 'The old trial is closed');
SELECT is((SELECT tier::text FROM public.subscriptions WHERE team_id = '43333333-3333-4333-8333-333333333333' AND status = 'active'), 'pro', 'The paid plan is active');

SELECT is(public.apply_stripe_team_subscription('43333333-3333-4333-8333-333333333333',
    (SELECT checkout_attempt_id FROM public.stripe_team_billing WHERE team_id = '43333333-3333-4333-8333-333333333333'),
    1, 'sub_trial', 'cus_trial', 'canceled', NULL, NULL, NULL, false, false), 'applied', 'Paid test subscription cancels');
SELECT lives_ok($$ DELETE FROM public.teams WHERE id = '43333333-3333-4333-8333-333333333333' $$, 'Canceled subscription with a linked plan permits team deletion');
SELECT is((SELECT count(*)::integer FROM public.stripe_team_billing WHERE team_id = '43333333-3333-4333-8333-333333333333'), 0, 'Canceled billing record cascades');

INSERT INTO public.teams (id, name, created_by) VALUES ('44444444-4444-4444-8444-444444444444', 'Stripe Incomplete Test', pg_temp.actor());
INSERT INTO public.team_members (team_id, user_id, role, is_active) VALUES ('44444444-4444-4444-8444-444444444444', pg_temp.actor(), 'head_coach', true) ON CONFLICT DO NOTHING;
SELECT public.reserve_stripe_team_checkout('44444444-4444-4444-8444-444444444444', pg_temp.actor(), 'price_starter');
SELECT is(public.apply_stripe_team_subscription('44444444-4444-4444-8444-444444444444',
    (SELECT checkout_attempt_id FROM public.stripe_team_billing WHERE team_id = '44444444-4444-4444-8444-444444444444'),
    0, 'sub_incomplete', 'cus_incomplete', 'incomplete_expired', NULL, NULL, NULL, false, false), 'applied', 'Incomplete subscription expires');
SELECT lives_ok($$ DELETE FROM public.teams WHERE id = '44444444-4444-4444-8444-444444444444' $$, 'An expired incomplete subscription permits team deletion');
SELECT is((SELECT count(*)::integer FROM public.stripe_team_billing WHERE team_id = '44444444-4444-4444-8444-444444444444'), 0, 'Incomplete expired billing record cascades');

SELECT * FROM finish();
ROLLBACK;
