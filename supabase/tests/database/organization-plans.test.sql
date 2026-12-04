BEGIN;
SELECT plan(37);

-- The detail of the error a statement raises, null when it succeeds.
CREATE FUNCTION pg_temp.error_detail(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN others THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RETURN v_detail;
END $$;

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('c1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'organization-plans-1@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

-- Multi Org holds leagues A and B; the Solo league gets its own automatic organization.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('c2000000-0000-4000-8000-000000000001', 'Plans Multi Org', 'c1000000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('c3000000-0000-4000-8000-000000000001', 'Multi A', 'plans-multi-a', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001'),
  ('c3000000-0000-4000-8000-000000000002', 'Multi B', 'plans-multi-b', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('c3000000-0000-4000-8000-000000000003', 'Solo League', 'plans-solo-league', 'c1000000-0000-4000-8000-000000000001');
CREATE TEMP TABLE solo_org AS
  SELECT organization_id AS id FROM public.leagues WHERE id = 'c3000000-0000-4000-8000-000000000003';

-- Records.
SELECT throws_ok(
  $$INSERT INTO public.subscriptions (entity_type, organization_id, league_id, tier, status)
    VALUES ('organization', 'c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000001', 'pro', 'active')$$,
  '23514', NULL, 'an organization record cannot also name a league');
SELECT throws_ok(
  $$INSERT INTO public.subscriptions (entity_type, organization_id, tier, status) VALUES
    ('organization', 'c2000000-0000-4000-8000-000000000001', 'pro', 'active'),
    ('organization', 'c2000000-0000-4000-8000-000000000001', 'starter', 'trial')$$,
  '23505', NULL, 'an organization has at most one open record');

-- A league cannot be made paid while its multi-league organization is unpaid.
SELECT throws_ok(
  $$SELECT public.set_subscription_plan('league', 'c3000000-0000-4000-8000-000000000001', 'pro', 'active')$$,
  'P0001', 'Put the organization on a paid plan first.', 'a league cannot be paid in an unpaid organization');

-- A league that was already paid can still be maintained, but not raised.
INSERT INTO public.subscriptions (entity_type, league_id, tier, status) VALUES
  ('league', 'c3000000-0000-4000-8000-000000000001', 'pro', 'active'),
  ('league', 'c3000000-0000-4000-8000-000000000002', 'starter', 'active');
SELECT lives_ok(
  $$SELECT public.set_subscription_plan('league', 'c3000000-0000-4000-8000-000000000001', 'pro', 'trial', '{"notes":"x"}')$$,
  'a grandfathered paid league can change status and notes at its tier');
SELECT lives_ok(
  $$SELECT public.set_subscription_plan('league', 'c3000000-0000-4000-8000-000000000001', 'starter', 'active')$$,
  'a grandfathered paid league can be lowered');
SELECT throws_ok(
  $$SELECT public.set_subscription_plan('league', 'c3000000-0000-4000-8000-000000000002', 'pro', 'active')$$,
  'P0001', 'Put the organization on a paid plan first.', 'a grandfathered paid league cannot be raised');

-- Once the organization is paid, its leagues can be.
SELECT lives_ok(
  $$SELECT public.set_subscription_plan('organization', 'c2000000-0000-4000-8000-000000000001', 'pro', 'active')$$,
  'a multi-league organization gets a plan');
SELECT lives_ok(
  $$SELECT public.set_subscription_plan('league', 'c3000000-0000-4000-8000-000000000002', 'pro', 'active')$$,
  'a league in a paid organization can be raised');

-- The organization cannot drop below its paid leagues.
SELECT throws_ok(
  $$SELECT public.set_subscription_plan('organization', 'c2000000-0000-4000-8000-000000000001', 'free', 'active')$$,
  'P0001', 'Drop the organization''s paid leagues to Free first.', 'an organization with paid leagues cannot go free');
SELECT is(
  pg_temp.error_detail($$SELECT public.set_subscription_plan('organization', 'c2000000-0000-4000-8000-000000000001', 'free', 'active')$$),
  'Multi A, Multi B', 'the refusal names the paid leagues');
SELECT throws_ok(
  $$SELECT public.set_subscription_plan('organization', 'c2000000-0000-4000-8000-000000000001', 'pro', 'past_due')$$,
  'P0001', 'Drop the organization''s paid leagues to Free first.', 'a past due organization plan does not count as paid');

-- A single-league organization's plan is its league's.
SELECT lives_ok(
  format($$SELECT public.set_subscription_plan('organization', %L, 'starter', 'active', '{"notes":"keep"}')$$, (SELECT id FROM solo_org)),
  'a single-league organization gets a plan');
SELECT is(
  (SELECT count(*)::int FROM public.subscriptions
   WHERE league_id = 'c3000000-0000-4000-8000-000000000003' AND status NOT IN ('cancelled', 'expired') AND tier = 'starter'),
  1, 'the plan is written on the league');
SELECT is(
  (SELECT count(*)::int FROM public.subscriptions s, solo_org o WHERE s.organization_id = o.id),
  0, 'the single-league organization has no record of its own');

-- A stray organization record merges into the league's plan.
INSERT INTO public.subscriptions (entity_type, organization_id, tier, status, billing_contact_name)
SELECT 'organization', id, 'pro', 'active', 'Pat Payer' FROM solo_org;
SELECT public.set_subscription_plan('league', 'c3000000-0000-4000-8000-000000000003', 'starter', 'active');
SELECT is(
  (SELECT tier::text || '/' || coalesce(billing_contact_name, '') FROM public.subscriptions
   WHERE league_id = 'c3000000-0000-4000-8000-000000000003' AND status NOT IN ('cancelled', 'expired')),
  'starter/Pat Payer', 'the league keeps one plan at the tier set, with the organization record''s contact');
SELECT is(
  (SELECT s.status::text FROM public.subscriptions s, solo_org o WHERE s.organization_id = o.id),
  'cancelled', 'the organization record is closed');

-- Details: a key left out is unchanged, null clears.
SELECT public.set_subscription_plan('league', 'c3000000-0000-4000-8000-000000000003', 'starter', 'active', '{"monthly_price_cents":1500}');
SELECT is(
  (SELECT monthly_price_cents || '/' || notes FROM public.subscriptions
   WHERE league_id = 'c3000000-0000-4000-8000-000000000003' AND status NOT IN ('cancelled', 'expired')),
  '1500/keep', 'a price change leaves the notes alone');
SELECT public.set_subscription_plan('league', 'c3000000-0000-4000-8000-000000000003', 'starter', 'active', '{"notes":null}');
SELECT is(
  (SELECT notes FROM public.subscriptions
   WHERE league_id = 'c3000000-0000-4000-8000-000000000003' AND status NOT IN ('cancelled', 'expired')),
  NULL, 'a null clears the notes');

-- Bad calls.
SELECT throws_ok(
  format($$SELECT public.set_subscription_plan('league', 'c3000000-0000-4000-8000-000000000001', 'starter', 'active', '{}', %L)$$,
    (SELECT id FROM public.subscriptions WHERE league_id = 'c3000000-0000-4000-8000-000000000003' AND status = 'active')),
  'P0001', 'That subscription belongs to something else.', 'a record of another entity is refused');
SELECT throws_ok(
  $$SELECT public.set_subscription_plan('player', 'c1000000-0000-4000-8000-000000000001', 'pro', 'active')$$,
  '22023', NULL, 'player plans are not set here');

-- Moves keep plans with leagues.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('c2000000-0000-4000-8000-000000000002', 'Plans Unpaid Two', 'c1000000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('c3000000-0000-4000-8000-000000000004', 'Unpaid C', 'plans-unpaid-c', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000002'),
  ('c3000000-0000-4000-8000-000000000005', 'Unpaid D', 'plans-unpaid-d', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000002');
INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('c3000000-0000-4000-8000-000000000006', 'Mover League', 'plans-mover-league', 'c1000000-0000-4000-8000-000000000001'),
  ('c3000000-0000-4000-8000-000000000007', 'Stray League', 'plans-stray-league', 'c1000000-0000-4000-8000-000000000001');
INSERT INTO public.subscriptions (entity_type, league_id, tier, status)
VALUES ('league', 'c3000000-0000-4000-8000-000000000006', 'pro', 'active');
CREATE TEMP TABLE stray_org AS
  SELECT organization_id AS id FROM public.leagues WHERE id = 'c3000000-0000-4000-8000-000000000007';
INSERT INTO public.subscriptions (entity_type, organization_id, tier, status)
SELECT 'organization', id, 'pro', 'active' FROM stray_org;

-- A paid league moves into an unpaid organization with its plan.
SELECT public.move_league_to_organization('c3000000-0000-4000-8000-000000000006', 'c2000000-0000-4000-8000-000000000002');
SELECT is(
  (SELECT tier::text || '/' || status::text FROM public.subscriptions WHERE league_id = 'c3000000-0000-4000-8000-000000000006'),
  'pro/active', 'a moved league keeps its own plan');

-- A stray organization record of a one-league automatic organization follows its league.
SELECT public.move_league_to_organization('c3000000-0000-4000-8000-000000000007', 'c2000000-0000-4000-8000-000000000002');
SELECT is((SELECT count(*)::int FROM public.organizations o, stray_org s WHERE o.id = s.id), 0,
  'the emptied automatic organization is gone');
SELECT is(
  (SELECT tier::text || '/' || status::text FROM public.subscriptions
   WHERE league_id = 'c3000000-0000-4000-8000-000000000007' AND status NOT IN ('cancelled', 'expired')),
  'pro/active', 'its organization''s plan became the league''s');

-- An organization left with one league merges its own plan into that league's.
SELECT public.move_league_to_organization('c3000000-0000-4000-8000-000000000001', NULL);
SELECT is(
  (SELECT status::text FROM public.subscriptions WHERE organization_id = 'c2000000-0000-4000-8000-000000000001'),
  'cancelled', 'the organization''s own record is closed');
SELECT is(
  (SELECT count(*)::int || '/' || max(tier::text) FROM public.subscriptions
   WHERE league_id = 'c3000000-0000-4000-8000-000000000002' AND status NOT IN ('cancelled', 'expired')),
  '1/pro', 'the remaining league holds one plan at the higher tier');
SELECT is(
  (SELECT tier::text || '/' || status::text FROM public.subscriptions
   WHERE league_id = 'c3000000-0000-4000-8000-000000000001' AND status NOT IN ('cancelled', 'expired')),
  'pro/active', 'the league that left is raised to the plan it had from the organization');

-- A league leaving a paid organization keeps the plan it inherited, unless
-- the organization it joins already gives it that plan.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('c2000000-0000-4000-8000-000000000004', 'Plans Paid Four', 'c1000000-0000-4000-8000-000000000001'),
  ('c2000000-0000-4000-8000-000000000005', 'Plans Paid Five', 'c1000000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('c3000000-0000-4000-8000-000000000010', 'Paid E', 'plans-paid-e', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000004'),
  ('c3000000-0000-4000-8000-000000000011', 'Paid F', 'plans-paid-f', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000004'),
  ('c3000000-0000-4000-8000-000000000012', 'Paid G', 'plans-paid-g', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000004'),
  ('c3000000-0000-4000-8000-000000000013', 'Paid H', 'plans-paid-h', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000005'),
  ('c3000000-0000-4000-8000-000000000014', 'Paid I', 'plans-paid-i', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000005'),
  ('c3000000-0000-4000-8000-000000000015', 'Paid J', 'plans-paid-j', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000004');
SELECT public.set_subscription_plan('organization', 'c2000000-0000-4000-8000-000000000004', 'pro', 'trial', '{"trial_ends_at":"2027-06-30T00:00:00Z"}');
SELECT public.set_subscription_plan('league', 'c3000000-0000-4000-8000-000000000015', 'starter', 'active');
SELECT public.move_league_to_organization('c3000000-0000-4000-8000-000000000015', NULL);
SELECT is(
  (SELECT tier::text || '/' || status::text || '/' || to_char(trial_ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') FROM public.subscriptions
   WHERE league_id = 'c3000000-0000-4000-8000-000000000015' AND status NOT IN ('cancelled', 'expired')),
  'pro/trial/2027-06-30', 'a league''s own lower plan is raised to the organization''s, with its dates');
SELECT public.set_subscription_plan('organization', 'c2000000-0000-4000-8000-000000000005', 'pro', 'active');
SELECT public.move_league_to_organization('c3000000-0000-4000-8000-000000000010', NULL);
SELECT is(
  (SELECT tier::text || '/' || status::text FROM public.subscriptions
   WHERE league_id = 'c3000000-0000-4000-8000-000000000010' AND status NOT IN ('cancelled', 'expired')),
  'pro/trial', 'a league with no plan of its own keeps its organization''s when it leaves');
SELECT public.move_league_to_organization('c3000000-0000-4000-8000-000000000011', 'c2000000-0000-4000-8000-000000000005');
SELECT is(
  (SELECT count(*)::int FROM public.subscriptions
   WHERE league_id = 'c3000000-0000-4000-8000-000000000011' AND status NOT IN ('cancelled', 'expired')),
  0, 'a league joining an organization on the same plan gets no record of its own');

-- A closed organization record is history: editing it leaves the league's plan alone.
SELECT lives_ok(
  format($$SELECT public.set_subscription_plan('organization', 'c2000000-0000-4000-8000-000000000001', 'pro', 'cancelled', '{"notes":"fixed"}', %L)$$,
    (SELECT id FROM public.subscriptions WHERE organization_id = 'c2000000-0000-4000-8000-000000000001')),
  'a closed organization record can be edited');
SELECT is(
  (SELECT tier::text || '/' || status::text FROM public.subscriptions
   WHERE league_id = 'c3000000-0000-4000-8000-000000000002' AND status NOT IN ('cancelled', 'expired')),
  'pro/active', 'editing it leaves the league plan alone');
SELECT is(
  (SELECT notes FROM public.subscriptions WHERE organization_id = 'c2000000-0000-4000-8000-000000000001'),
  'fixed', 'the closed record itself is edited');

-- Creating refuses to overwrite an open plan.
SELECT throws_ok(
  $$SELECT public.set_subscription_plan('league', 'c3000000-0000-4000-8000-000000000002', 'starter', 'active', '{}', NULL, true)$$,
  'P0001', 'This already has an open plan. Edit that one instead.', 'creating refuses an existing open plan');

-- An organization's plan made before it had leagues becomes its first league's.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('c2000000-0000-4000-8000-000000000003', 'Plans Empty Org', 'c1000000-0000-4000-8000-000000000001');
SELECT lives_ok(
  $$SELECT public.set_subscription_plan('organization', 'c2000000-0000-4000-8000-000000000003', 'pro', 'active')$$,
  'an organization with no leagues gets a plan of its own');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('c3000000-0000-4000-8000-000000000008', 'First League', 'plans-first-league', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000003');
SELECT is(
  (SELECT tier::text || '/' || entity_type::text FROM public.subscriptions
   WHERE league_id = 'c3000000-0000-4000-8000-000000000008' AND status NOT IN ('cancelled', 'expired')),
  'pro/league', 'its first league takes the plan');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('c3000000-0000-4000-8000-000000000009', 'Second League', 'plans-second-league', 'c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000003');
SELECT is(
  (SELECT count(*)::int FROM public.subscriptions
   WHERE (league_id = 'c3000000-0000-4000-8000-000000000009' OR organization_id = 'c2000000-0000-4000-8000-000000000003')
     AND status NOT IN ('cancelled', 'expired')),
  0, 'a second league starts on Free');

SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT public.set_subscription_plan('league', 'c3000000-0000-4000-8000-000000000003', 'pro', 'active')$$,
  '42501', NULL, 'signed-in users cannot set plans');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
