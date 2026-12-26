BEGIN;
SELECT plan(19);

-- Users: 1 head coach of team T, 2 league admin of league L.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('e5000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'team-sponsor-ads-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 2) AS n
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.teams (id, name, created_by) VALUES
  ('e4000000-0000-4000-8000-000000000001', 'Sponsor Team', 'e5000000-0000-4000-8000-000000000001'),
  ('e4000000-0000-4000-8000-000000000002', 'Other Sponsor Team', 'e5000000-0000-4000-8000-000000000001');

INSERT INTO public.team_members (team_id, user_id, role, is_active) VALUES
  ('e4000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'head_coach', true);

INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('e6000000-0000-4000-8000-000000000001', 'Team Sponsor League', 'team-sponsor-league-test',
   'e5000000-0000-4000-8000-000000000002');
INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('e6000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000002', 'league_admin');

-- A league-owned team.
INSERT INTO public.opponent_teams (id, team_id, league_id, name)
VALUES ('e8000000-0000-4000-8000-000000000001', NULL, 'e6000000-0000-4000-8000-000000000001', 'League Owned Team');

-- Exactly one owner.
SELECT throws_ok(
  $$INSERT INTO public.team_sponsor_ads (sponsor_name, image_path, time_zone)
    VALUES ('Nobody', 'teams/x/ads/1.png', 'UTC')$$,
  '23514', NULL, 'an ad with no owner is refused');
SELECT throws_ok(
  $$INSERT INTO public.team_sponsor_ads (team_id, opponent_team_id, sponsor_name, image_path, time_zone)
    VALUES ('e4000000-0000-4000-8000-000000000001', 'e8000000-0000-4000-8000-000000000001',
            'Both', 'teams/x/ads/1.png', 'UTC')$$,
  '23514', NULL, 'an ad with two owners is refused');

CREATE TEMP TABLE added (n int, id uuid);
GRANT ALL ON added TO service_role;

-- Display column: the service role only.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'e5000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$UPDATE public.teams SET sponsor_ads_display = 'constant' WHERE id = 'e4000000-0000-4000-8000-000000000001'$$,
  'P0001', NULL, 'a head coach cannot change how sponsors show on the team');
SELECT lives_ok(
  $$UPDATE public.teams SET name = 'Sponsor Team Renamed' WHERE id = 'e4000000-0000-4000-8000-000000000001'$$,
  'a head coach still edits other team columns');
SELECT set_config('request.jwt.claim.sub', 'e5000000-0000-4000-8000-000000000002', true);
SELECT throws_ok(
  $$UPDATE public.opponent_teams SET sponsor_ads_display = 'constant' WHERE id = 'e8000000-0000-4000-8000-000000000001'$$,
  'P0001', NULL, 'a league admin cannot change how sponsors show on a league-owned team');
SELECT lives_ok(
  $$UPDATE public.opponent_teams SET name = 'League Owned Renamed' WHERE id = 'e8000000-0000-4000-8000-000000000001'$$,
  'a league admin still edits other league-owned team columns');
RESET ROLE;

SELECT is(
  (SELECT sponsor_ads_display FROM public.teams WHERE id = 'e4000000-0000-4000-8000-000000000001'),
  'hidden', 'the refused change left the display alone');

-- Service-role calls carry no user: clear the signed-in user set above.
SELECT set_config('request.jwt.claim.sub', '', true);
SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$UPDATE public.teams SET sponsor_ads_display = 'slideshow' WHERE id = 'e4000000-0000-4000-8000-000000000001'$$,
  'the service role changes how sponsors show on a team');
SELECT lives_ok(
  $$UPDATE public.opponent_teams SET sponsor_ads_display = 'constant' WHERE id = 'e8000000-0000-4000-8000-000000000001'$$,
  'the service role changes how sponsors show on a league-owned team');

-- Adding: last in order, limited.
INSERT INTO added SELECT 1, public.insert_team_sponsor_ad('team', 'e4000000-0000-4000-8000-000000000001',
  '{"sponsor_name":"First","image_path":"teams/e4000000-0000-4000-8000-000000000001/ads/1.png","time_zone":"UTC"}'::jsonb,
  2, 'e5000000-0000-4000-8000-000000000001');
INSERT INTO added SELECT 2, public.insert_team_sponsor_ad('team', 'e4000000-0000-4000-8000-000000000001',
  '{"sponsor_name":"Second","image_path":"teams/e4000000-0000-4000-8000-000000000001/ads/2.png","time_zone":"UTC"}'::jsonb,
  2, 'e5000000-0000-4000-8000-000000000001');
SELECT is(
  (SELECT string_agg(sponsor_name || sort_order::text, ',' ORDER BY sort_order)
     FROM public.team_sponsor_ads WHERE team_id = 'e4000000-0000-4000-8000-000000000001'),
  'First0,Second1', 'two ads are added at positions 0 and 1');
SELECT throws_ok(
  $$SELECT public.insert_team_sponsor_ad('team', 'e4000000-0000-4000-8000-000000000001',
    '{"sponsor_name":"Third","image_path":"teams/x/ads/3.png","time_zone":"UTC"}'::jsonb,
    2, 'e5000000-0000-4000-8000-000000000001')$$,
  'P0001', NULL, 'a third ad past the limit is refused');
SELECT throws_ok(
  $$SELECT public.insert_team_sponsor_ad('league', 'e6000000-0000-4000-8000-000000000001',
    '{"sponsor_name":"Wrong","image_path":"teams/x/ads/4.png","time_zone":"UTC"}'::jsonb,
    2, 'e5000000-0000-4000-8000-000000000001')$$,
  '22023', NULL, 'an unknown owner kind is refused');
SELECT lives_ok(
  $$SELECT public.insert_team_sponsor_ad('opponent_team', 'e8000000-0000-4000-8000-000000000001',
    '{"sponsor_name":"League Owned Ad","image_path":"teams/e8000000-0000-4000-8000-000000000001/ads/1.png","time_zone":"UTC"}'::jsonb,
    2, 'e5000000-0000-4000-8000-000000000002')$$,
  'a league-owned team gets its own ads');

-- Moving.
SELECT is(
  public.move_team_sponsor_ad('team', 'e4000000-0000-4000-8000-000000000001', (SELECT id FROM added WHERE n = 2), 'up'),
  true, 'moving the second ad up finds it');
SELECT is(
  (SELECT string_agg(sponsor_name, ',' ORDER BY sort_order)
     FROM public.team_sponsor_ads WHERE team_id = 'e4000000-0000-4000-8000-000000000001'),
  'Second,First', 'the second ad is now first');
SELECT is(
  public.move_team_sponsor_ad('team', 'e4000000-0000-4000-8000-000000000002', (SELECT id FROM added WHERE n = 1), 'down'),
  false, 'another team''s ad id is not found');
RESET ROLE;

-- Access: no direct reads or calls for signed-in users.
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.insert_team_sponsor_ad(text, uuid, jsonb, integer, uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.move_team_sponsor_ad(text, uuid, uuid, text)', 'EXECUTE'),
  'signed-in users cannot call the sponsor functions');
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.team_sponsor_ads', 'SELECT'),
  'signed-in users cannot read team_sponsor_ads');

-- Deleting a team removes its ads.
DELETE FROM public.teams WHERE id = 'e4000000-0000-4000-8000-000000000001';
SELECT is(
  (SELECT count(*)::int FROM public.team_sponsor_ads WHERE sponsor_name IN ('First', 'Second')),
  0, 'deleting the team removes its ads');

SELECT * FROM finish();
ROLLBACK;
