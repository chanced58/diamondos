BEGIN;
SELECT plan(12);

-- A head coach of one team. Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('fb100000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'team-branding-guard@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.teams (id, name, created_by, primary_color) VALUES
  ('fb200000-0000-4000-8000-000000000001', 'Branding Guard Team', 'fb100000-0000-4000-8000-000000000001', '#112233');

INSERT INTO public.team_members (team_id, user_id, role, is_active) VALUES
  ('fb200000-0000-4000-8000-000000000001', 'fb100000-0000-4000-8000-000000000001', 'head_coach', true);

-- Branding columns: the service role only.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'fb100000-0000-4000-8000-000000000001', true);

SELECT throws_ok(
  $$UPDATE public.teams SET primary_color = '#000000' WHERE id = 'fb200000-0000-4000-8000-000000000001'$$,
  'P0001', NULL, 'a coach cannot change the team colors directly');
SELECT throws_ok(
  $$UPDATE public.teams SET logo_url = 'https://example.test/x.png' WHERE id = 'fb200000-0000-4000-8000-000000000001'$$,
  'P0001', NULL, 'a coach cannot change the team logo directly');
SELECT throws_ok(
  $$UPDATE public.teams SET mascot = 'Huskies' WHERE id = 'fb200000-0000-4000-8000-000000000001'$$,
  'P0001', NULL, 'a coach cannot change the team mascot directly');
SELECT lives_ok(
  $$UPDATE public.teams SET name = 'Branding Guard Team Renamed' WHERE id = 'fb200000-0000-4000-8000-000000000001'$$,
  'a coach still edits other team columns');
SELECT lives_ok(
  $$UPDATE public.teams SET primary_color = primary_color, secondary_color = secondary_color
    WHERE id = 'fb200000-0000-4000-8000-000000000001'$$,
  'writing the branding columns unchanged is allowed');

-- Logo objects: no signed-in writes.
SELECT throws_ok(
  $$INSERT INTO storage.objects (bucket_id, name)
    VALUES ('team-logos', 'fb200000-0000-4000-8000-000000000001/logo.png')$$,
  '42501', NULL, 'a signed-in user cannot upload a team logo object');

RESET ROLE;

-- Service-role calls carry no user: clear the signed-in user set above.
SELECT set_config('request.jwt.claim.sub', '', true);
SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$UPDATE public.teams SET primary_color = '#445566', logo_url = 'https://example.test/logo.png'
    WHERE id = 'fb200000-0000-4000-8000-000000000001'$$,
  'the service role changes team branding');
SELECT lives_ok(
  $$UPDATE public.teams SET mascot = 'Huskies' WHERE id = 'fb200000-0000-4000-8000-000000000001'$$,
  'the service role sets the mascot');
SELECT throws_ok(
  $$UPDATE public.teams SET mascot = repeat('x', 41) WHERE id = 'fb200000-0000-4000-8000-000000000001'$$,
  '23514', NULL, 'a mascot over 40 characters is refused');
RESET ROLE;

SELECT is(
  (SELECT primary_color FROM public.teams WHERE id = 'fb200000-0000-4000-8000-000000000001'),
  '#445566', 'the service role write is saved');

SELECT is(
  (SELECT count(*)::int FROM pg_policies
   WHERE schemaname = 'storage' AND tablename = 'objects'
     AND policyname IN ('authenticated users can upload team logos', 'authenticated users can update team logos')),
  0, 'the open team-logos write policies are gone');
SELECT is(
  (SELECT count(*)::int FROM pg_policies
   WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'anyone can view team logos'),
  1, 'team logos stay readable');

SELECT * FROM finish();
ROLLBACK;
