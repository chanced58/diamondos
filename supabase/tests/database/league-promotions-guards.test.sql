BEGIN;
SELECT plan(14);

-- Users: 1 league admin of L, 2 league manager of L.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('d5000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'league-promotions-guard-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 2) AS n
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('d6000000-0000-4000-8000-000000000001', 'Promotions Guard League', 'promotions-guard-league-test',
   'd5000000-0000-4000-8000-000000000001');

INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('d6000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'league_admin'),
  ('d6000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000002', 'league_manager');

-- Three ads at 0, 1, 2.
INSERT INTO public.league_sponsor_ads (id, league_id, sponsor_name, image_path, time_zone, sort_order)
SELECT ('d7000000-0000-4000-8000-00000000000' || n)::uuid, 'd6000000-0000-4000-8000-000000000001',
       'Sponsor ' || n, 'd6000000-0000-4000-8000-000000000001/ads/' || n || '.png', 'UTC', n - 1
FROM generate_series(1, 3) AS n;

CREATE FUNCTION pg_temp.ad_order() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(sponsor_name, ',' ORDER BY sort_order)
  FROM public.league_sponsor_ads WHERE league_id = 'd6000000-0000-4000-8000-000000000001'
$$;

-- Display columns: the service role only.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd5000000-0000-4000-8000-000000000002', true);
SELECT throws_ok(
  $$UPDATE public.leagues SET sponsor_ads_display = 'hidden' WHERE id = 'd6000000-0000-4000-8000-000000000001'$$,
  'P0001', NULL, 'a league manager cannot change how sponsor ads show');
SELECT throws_ok(
  $$UPDATE public.leagues SET announcements_display = 'slideshow' WHERE id = 'd6000000-0000-4000-8000-000000000001'$$,
  'P0001', NULL, 'a league manager cannot change how announcements show');
SELECT lives_ok(
  $$UPDATE public.leagues SET description = 'Managers still edit the league' WHERE id = 'd6000000-0000-4000-8000-000000000001'$$,
  'a league manager still edits other league details');
SELECT set_config('request.jwt.claim.sub', 'd5000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$UPDATE public.leagues SET sponsor_ads_display = 'hidden' WHERE id = 'd6000000-0000-4000-8000-000000000001'$$,
  'P0001', NULL, 'a league admin goes through the plan-checked service too');
RESET ROLE;

SELECT is(
  (SELECT sponsor_ads_display FROM public.leagues WHERE id = 'd6000000-0000-4000-8000-000000000001'),
  'constant', 'the refused changes left the display alone');
SELECT is(
  (SELECT description FROM public.leagues WHERE id = 'd6000000-0000-4000-8000-000000000001'),
  'Managers still edit the league', 'the manager''s other edit saved');

-- Service-role calls carry no user: clear the signed-in user set above.
SELECT set_config('request.jwt.claim.sub', '', true);
SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$UPDATE public.leagues SET sponsor_ads_display = 'slideshow' WHERE id = 'd6000000-0000-4000-8000-000000000001'$$,
  'the service role changes how sponsor ads show');

-- Moves renumber the whole list in one statement under a lock.
SELECT is(
  public.move_league_promotion('sponsorAds', 'd6000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'down'),
  true, 'moving an ad down finds it');
SELECT is(pg_temp.ad_order(), 'Sponsor 2,Sponsor 1,Sponsor 3', 'the first ad moved down one');
SELECT is(
  public.move_league_promotion('sponsorAds', 'd6000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000003', 'down'),
  true, 'moving the last ad down is allowed');
SELECT is(pg_temp.ad_order(), 'Sponsor 2,Sponsor 1,Sponsor 3', 'the last ad stays last');
SELECT is(
  public.move_league_promotion('announcements', 'd6000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'up'),
  false, 'an ad is not found among announcements');
SELECT throws_ok(
  $$SELECT public.move_league_promotion('banners', 'd6000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'up')$$,
  '22023', NULL, 'an unknown kind is refused');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd5000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$SELECT public.move_league_promotion('sponsorAds', 'd6000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000001', 'up')$$,
  '42501', NULL, 'signed-in users cannot call the move function directly');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
