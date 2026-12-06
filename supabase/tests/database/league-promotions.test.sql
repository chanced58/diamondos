BEGIN;
SELECT plan(20);

-- Users: 1 creator and league admin of L.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('d1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'league-promotions-1@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('d2000000-0000-4000-8000-000000000001', 'Promotions League', 'promotions-league-test',
   'd1000000-0000-4000-8000-000000000001');

INSERT INTO public.league_staff (league_id, user_id, role)
VALUES ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'league_admin');

SELECT has_table('public', 'league_announcements', 'league_announcements exists');
SELECT has_table('public', 'league_sponsor_ads', 'league_sponsor_ads exists');
SELECT col_default_is('public', 'leagues', 'announcements_display', 'constant'::text,
  'announcements show as constant by default');
SELECT col_default_is('public', 'leagues', 'sponsor_ads_display', 'constant'::text,
  'sponsor ads show as constant by default');

SELECT throws_ok(
  $$UPDATE public.leagues SET announcements_display = 'banner'
    WHERE id = 'd2000000-0000-4000-8000-000000000001'$$,
  '23514', NULL, 'an unknown announcements display is refused');
SELECT lives_ok(
  $$UPDATE public.leagues SET sponsor_ads_display = 'hidden'
    WHERE id = 'd2000000-0000-4000-8000-000000000001'$$,
  'hidden is a display');

SELECT throws_ok(
  $$INSERT INTO public.league_sponsor_ads (league_id, sponsor_name, image_path, starts_at, ends_at, time_zone)
    VALUES ('d2000000-0000-4000-8000-000000000001', 'Joe''s Pizza', 'x/ads/a.png',
            '2027-05-02T00:00:00Z', '2027-05-01T00:00:00Z', 'UTC')$$,
  '23514', NULL, 'an ad that ends before it starts is refused');
SELECT throws_ok(
  $$INSERT INTO public.league_announcements (league_id, title, time_zone)
    VALUES ('d2000000-0000-4000-8000-000000000001', repeat('a', 121), 'UTC')$$,
  '23514', NULL, 'a 121-character title is refused');
SELECT throws_ok(
  $$INSERT INTO public.league_announcements (league_id, title, link_url, time_zone)
    VALUES ('d2000000-0000-4000-8000-000000000001', 'Hi', 'javascript:alert(1)', 'UTC')$$,
  '23514', NULL, 'a javascript: link is refused');
SELECT throws_ok(
  $$INSERT INTO public.league_sponsor_ads (league_id, sponsor_name, image_path, time_zone)
    VALUES ('d2000000-0000-4000-8000-000000000001', '', 'x/ads/a.png', 'UTC')$$,
  '23514', NULL, 'an empty sponsor name is refused');

INSERT INTO public.league_announcements (id, league_id, title, body, link_url, time_zone)
VALUES ('d3000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001',
        'Registration opens', 'Sign up by Jan 5', 'https://example.test/register', 'America/Chicago');
INSERT INTO public.league_sponsor_ads (id, league_id, sponsor_name, image_path, time_zone)
VALUES ('d4000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001',
        'Joe''s Pizza', 'd2000000-0000-4000-8000-000000000001/ads/a.png', 'America/Chicago');

-- updated_at is maintained.
ALTER TABLE public.league_announcements DISABLE TRIGGER trg_league_announcements_touch_updated_at;
UPDATE public.league_announcements SET updated_at = now() - interval '1 day'
WHERE id = 'd3000000-0000-4000-8000-000000000001';
ALTER TABLE public.league_announcements ENABLE TRIGGER trg_league_announcements_touch_updated_at;
UPDATE public.league_announcements SET title = 'Registration is open'
WHERE id = 'd3000000-0000-4000-8000-000000000001';
SELECT ok(
  (SELECT updated_at > now() - interval '1 minute' FROM public.league_announcements
   WHERE id = 'd3000000-0000-4000-8000-000000000001'),
  'editing an announcement bumps updated_at');

-- RLS: nobody but the service role reads or writes.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000001', true);
SELECT throws_ok('SELECT * FROM public.league_announcements', '42501', NULL, 'a league admin cannot read announcements directly');
SELECT throws_ok('SELECT * FROM public.league_sponsor_ads', '42501', NULL, 'a league admin cannot read sponsor ads directly');
SELECT throws_ok(
  $$INSERT INTO public.league_sponsor_ads (league_id, sponsor_name, image_path, time_zone)
    VALUES ('d2000000-0000-4000-8000-000000000001', 'Ace', 'x/ads/b.png', 'UTC')$$,
  '42501', NULL, 'a league admin cannot insert a sponsor ad directly');
RESET ROLE;

SET LOCAL ROLE anon;
SELECT throws_ok('SELECT * FROM public.league_announcements', '42501', NULL, 'anon cannot read announcements');
SELECT throws_ok('SELECT * FROM public.league_sponsor_ads', '42501', NULL, 'anon cannot read sponsor ads');
RESET ROLE;

SELECT ok(
  EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'league-media' AND public AND file_size_limit = 5242880
      AND allowed_mime_types @> ARRAY['image/png', 'image/jpeg', 'image/webp']
      AND NOT ('image/svg+xml' = ANY (allowed_mime_types))
  ),
  'league-media is a public 5 MB bucket for PNG, JPEG and WebP, without SVG');

-- Deleting the league removes its items.
SELECT lives_ok(
  $$DELETE FROM public.leagues WHERE id = 'd2000000-0000-4000-8000-000000000001'$$,
  'the league can be deleted');
SELECT is((SELECT count(*)::int FROM public.league_announcements
           WHERE league_id = 'd2000000-0000-4000-8000-000000000001'), 0,
  'its announcements go with it');
SELECT is((SELECT count(*)::int FROM public.league_sponsor_ads
           WHERE league_id = 'd2000000-0000-4000-8000-000000000001'), 0,
  'its sponsor ads go with it');

SELECT * FROM finish();
ROLLBACK;
