BEGIN;
SELECT plan(7);

-- User 1 is the organization's admin.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('dc000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'organization-home-layout@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organizations (id, name, created_by)
VALUES ('dd000000-0000-4000-8000-000000000001', 'Org Layout', 'dc000000-0000-4000-8000-000000000001');
INSERT INTO public.organization_staff (organization_id, user_id)
VALUES ('dd000000-0000-4000-8000-000000000001', 'dc000000-0000-4000-8000-000000000001');

SELECT has_column('public', 'organizations', 'home_layout', 'organizations have a home layout');
SELECT is(
  (SELECT home_layout FROM public.organizations WHERE id = 'dd000000-0000-4000-8000-000000000001'),
  NULL, 'a new organization uses the default layout');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'dc000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$UPDATE public.organizations SET home_layout = '{"main":[],"side":[]}' WHERE id = 'dd000000-0000-4000-8000-000000000001'$$,
  'P0001', NULL, 'an organization admin cannot change the layout directly');
SELECT lives_ok(
  $$UPDATE public.organizations SET name = 'Org Layout 2' WHERE id = 'dd000000-0000-4000-8000-000000000001'$$,
  'an organization admin still edits other details');
RESET ROLE;

SELECT set_config('request.jwt.claim.sub', '', true);
SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$UPDATE public.organizations SET home_layout = '{"main":["leagues"],"side":["sponsors"]}' WHERE id = 'dd000000-0000-4000-8000-000000000001'$$,
  'the service role saves a layout');
SELECT throws_ok(
  $$UPDATE public.organizations SET home_layout = '["leagues"]' WHERE id = 'dd000000-0000-4000-8000-000000000001'$$,
  '23514', NULL, 'a layout must be an object');
SELECT lives_ok(
  $$UPDATE public.organizations SET home_layout = NULL WHERE id = 'dd000000-0000-4000-8000-000000000001'$$,
  'the service role returns to the default layout');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
