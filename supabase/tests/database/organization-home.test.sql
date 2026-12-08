BEGIN;
SELECT plan(19);

-- Users: 1 admin of organization X, 2 creator.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('d8000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'organization-home-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 2) AS n
ON CONFLICT (id) DO NOTHING;

-- Organizations X (admin 1) and Y, made by hand.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('d9000000-0000-4000-8000-000000000001', 'Org Home X', 'd8000000-0000-4000-8000-000000000002'),
  ('d9000000-0000-4000-8000-000000000002', 'Org Home Y', 'd8000000-0000-4000-8000-000000000002');
INSERT INTO public.organization_staff (organization_id, user_id)
VALUES ('d9000000-0000-4000-8000-000000000001', 'd8000000-0000-4000-8000-000000000001');

-- Leagues L1 and L2 in X.
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('da000000-0000-4000-8000-000000000001', 'Org Home League 1', 'org-home-league-1-test',
   'd8000000-0000-4000-8000-000000000002', 'd9000000-0000-4000-8000-000000000001'),
  ('da000000-0000-4000-8000-000000000002', 'Org Home League 2', 'org-home-league-2-test',
   'd8000000-0000-4000-8000-000000000002', 'd9000000-0000-4000-8000-000000000001');
-- L1 keeps a direct admin of its own, so it can move to Y, which has none.
INSERT INTO public.league_staff (league_id, user_id, role)
VALUES ('da000000-0000-4000-8000-000000000001', 'd8000000-0000-4000-8000-000000000002', 'league_admin');

-- Three announcements at 0, 1, 2; L1 hidden from X's home page.
INSERT INTO public.organization_announcements (id, organization_id, title, time_zone, sort_order)
SELECT ('db000000-0000-4000-8000-00000000000' || n)::uuid, 'd9000000-0000-4000-8000-000000000001',
       'News ' || n, 'UTC', n - 1
FROM generate_series(1, 3) AS n;
INSERT INTO public.organization_sponsor_ads (organization_id, sponsor_name, image_path, time_zone)
VALUES ('d9000000-0000-4000-8000-000000000001', 'Sponsor', 'organizations/x/ads/1.png', 'UTC');
INSERT INTO public.organization_home_hidden_leagues (league_id, organization_id)
VALUES ('da000000-0000-4000-8000-000000000001', 'd9000000-0000-4000-8000-000000000001');

CREATE FUNCTION pg_temp.news_order() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(title || '@' || sort_order, ',' ORDER BY sort_order)
  FROM public.organization_announcements WHERE organization_id = 'd9000000-0000-4000-8000-000000000001'
$$;

SELECT has_table('public', 'organization_announcements', 'organization announcements table exists');
SELECT has_table('public', 'organization_sponsor_ads', 'organization sponsor ads table exists');
SELECT has_table('public', 'organization_home_hidden_leagues', 'hidden leagues table exists');
SELECT col_default_is('public', 'organization_announcements', 'show_on_league_homes', 'false',
  'announcements stay off league pages unless asked');
SELECT col_default_is('public', 'organizations', 'announcements_display', 'constant',
  'organizations show announcements all at once by default');

-- Display columns: the service role only, even for the organization's admin.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd8000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$UPDATE public.organizations SET announcements_display = 'slideshow' WHERE id = 'd9000000-0000-4000-8000-000000000001'$$,
  'P0001', NULL, 'an organization admin cannot change how announcements show directly');
SELECT lives_ok(
  $$UPDATE public.organizations SET name = 'Org Home X2' WHERE id = 'd9000000-0000-4000-8000-000000000001'$$,
  'an organization admin still edits other details');
SELECT throws_ok($$SELECT 1 FROM public.organization_announcements$$, '42501', NULL,
  'signed-in users cannot read organization announcements');
SELECT throws_ok($$SELECT 1 FROM public.organization_sponsor_ads$$, '42501', NULL,
  'signed-in users cannot read organization sponsor ads');
SELECT throws_ok($$SELECT 1 FROM public.organization_home_hidden_leagues$$, '42501', NULL,
  'signed-in users cannot read hidden leagues');
SELECT throws_ok(
  $$SELECT public.move_organization_promotion('announcements', 'd9000000-0000-4000-8000-000000000001', 'db000000-0000-4000-8000-000000000002', 'up')$$,
  '42501', NULL, 'signed-in users cannot call the move function directly');
RESET ROLE;

-- Service-role calls carry no user.
SELECT set_config('request.jwt.claim.sub', '', true);
SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$UPDATE public.organizations SET sponsor_ads_display = 'slideshow' WHERE id = 'd9000000-0000-4000-8000-000000000001'$$,
  'the service role changes how sponsor ads show');
SELECT is(
  public.move_organization_promotion('announcements', 'd9000000-0000-4000-8000-000000000001', 'db000000-0000-4000-8000-000000000002', 'up'),
  true, 'moving an announcement up finds it');
SELECT is(pg_temp.news_order(), 'News 2@0,News 1@1,News 3@2', 'the second announcement is first, renumbered 0..n-1');
SELECT is(
  public.move_organization_promotion('announcements', 'd9000000-0000-4000-8000-000000000001', 'db000000-0000-4000-8000-000000000009', 'up'),
  false, 'an unknown item is not found');
SELECT throws_ok(
  $$SELECT public.move_organization_promotion('banners', 'd9000000-0000-4000-8000-000000000001', 'db000000-0000-4000-8000-000000000001', 'up')$$,
  '22023', NULL, 'an unknown kind is refused');

-- A league moved to another organization loses its hidden row there.
SELECT lives_ok(
  $$SELECT public.move_league_to_organization('da000000-0000-4000-8000-000000000001', 'd9000000-0000-4000-8000-000000000002')$$,
  'the league moves to Y');
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM public.organization_home_hidden_leagues WHERE league_id = 'da000000-0000-4000-8000-000000000001'),
  0, 'the moved league is no longer hidden anywhere');

-- Deleting an organization removes its announcements. Y holds L1 now and X
-- still holds L2, so delete a fresh organization with an announcement.
INSERT INTO public.organizations (id, name, created_by)
VALUES ('d9000000-0000-4000-8000-000000000003', 'Org Home Z', 'd8000000-0000-4000-8000-000000000002');
INSERT INTO public.organization_announcements (organization_id, title, time_zone)
VALUES ('d9000000-0000-4000-8000-000000000003', 'Bye', 'UTC');
DELETE FROM public.organizations WHERE id = 'd9000000-0000-4000-8000-000000000003';
SELECT is(
  (SELECT count(*)::int FROM public.organization_announcements WHERE organization_id = 'd9000000-0000-4000-8000-000000000003'),
  0, 'deleting an organization deletes its announcements');

SELECT * FROM finish();
ROLLBACK;
