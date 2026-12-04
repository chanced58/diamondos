BEGIN;
SELECT plan(26);

-- Users: 1 creator, 2 league manager of LA, 3 coach (no league seat),
-- 4 league admin of LA.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('a1000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'playing-fields-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 4) AS n
ON CONFLICT (id) DO NOTHING;

-- Organizations O and OC (no organization admins, so no derived seats to
-- manage).
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('a2000000-0000-4000-8000-000000000001', 'Fields Test Organization', 'a1000000-0000-4000-8000-000000000001'),
  ('a2000000-0000-4000-8000-000000000002', 'Fields Test Organization C', 'a1000000-0000-4000-8000-000000000001');

-- LA and LB are in O; LC is in OC; LD names none, so it gets its own
-- automatic organization. All schedule their own games.
INSERT INTO public.leagues (id, name, slug, created_by, schedules_games, organization_id) VALUES
  ('a3000000-0000-4000-8000-000000000001', 'PF League A', 'pf-league-a-test',
   'a1000000-0000-4000-8000-000000000001', true, 'a2000000-0000-4000-8000-000000000001'),
  ('a3000000-0000-4000-8000-000000000002', 'PF League B', 'pf-league-b-test',
   'a1000000-0000-4000-8000-000000000001', true, 'a2000000-0000-4000-8000-000000000001'),
  ('a3000000-0000-4000-8000-000000000003', 'PF League C', 'pf-league-c-test',
   'a1000000-0000-4000-8000-000000000001', true, 'a2000000-0000-4000-8000-000000000002'),
  ('a3000000-0000-4000-8000-000000000004', 'PF League D', 'pf-league-d-test',
   'a1000000-0000-4000-8000-000000000001', true, NULL);

INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('a3000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002', 'league_manager'),
  ('a3000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000004', 'league_admin');

-- Teams; the coach is head coach of team 1.
INSERT INTO public.teams (id, name, created_by) VALUES
  ('a4000000-0000-4000-8000-000000000001', 'Fields Hawks', 'a1000000-0000-4000-8000-000000000001'),
  ('a4000000-0000-4000-8000-000000000002', 'Fields Owls', 'a1000000-0000-4000-8000-000000000001');
INSERT INTO public.team_members (team_id, user_id, role)
VALUES ('a4000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', 'head_coach');

-- Fields: F1 owned by O; F3 by OC. F2 is owned by LD itself, and F4 and F5
-- by LC, as fields were before every league had an organization (F5 clashes
-- with F1's name).
INSERT INTO public.playing_fields (id, organization_id, league_id, name, time_zone) VALUES
  ('a5000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', NULL, 'Field 1', 'America/Chicago'),
  ('a5000000-0000-4000-8000-000000000002', NULL, 'a3000000-0000-4000-8000-000000000004', 'Field 1', 'America/Chicago'),
  ('a5000000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000002', NULL, 'Field 1', 'America/Chicago'),
  ('a5000000-0000-4000-8000-000000000004', NULL, 'a3000000-0000-4000-8000-000000000003', 'Field 9', 'America/Chicago'),
  ('a5000000-0000-4000-8000-000000000005', NULL, 'a3000000-0000-4000-8000-000000000003', 'Field 1', 'America/Chicago');

-- HINT of the error a statement raises, NULL when it succeeds.
CREATE FUNCTION pg_temp.error_hint(p_sql text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_hint text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  RETURN v_hint;
END;
$$;

-- Owner check.
SELECT throws_ok(
  $$INSERT INTO public.playing_fields (organization_id, league_id, name, time_zone)
    VALUES ('a2000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000004', 'Both', 'UTC')$$,
  '23514', NULL, 'a field with both owners is refused');
SELECT throws_ok(
  $$INSERT INTO public.playing_fields (name, time_zone) VALUES ('Neither', 'UTC')$$,
  '23514', NULL, 'a field with no owner is refused');

-- Unique active name per owner, ignoring case.
SELECT throws_ok(
  $$INSERT INTO public.playing_fields (organization_id, name, time_zone)
    VALUES ('a2000000-0000-4000-8000-000000000001', 'field 1', 'UTC')$$,
  '23505', NULL, 'a second active "field 1" under one owner is refused');
SELECT lives_ok(
  $$INSERT INTO public.playing_fields (organization_id, name, time_zone, is_active)
    VALUES ('a2000000-0000-4000-8000-000000000001', 'field 1', 'UTC', false)$$,
  'the same name is allowed once one of the two is inactive');

-- Bookings on F1 (2030-06-01, 120 minutes by default).
SELECT lives_ok(
  $$INSERT INTO public.league_games (id, league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone)
    VALUES ('a6000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', '2030',
            'a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002',
            '2030-06-01 09:00:00+00', 'a5000000-0000-4000-8000-000000000001', 'America/Chicago')$$,
  'an organization league books its organization''s field');
SELECT is(
  (SELECT ends_at FROM public.league_games WHERE id = 'a6000000-0000-4000-8000-000000000001'),
  '2030-06-01 11:00:00+00'::timestamptz,
  'ends_at is scheduled_at + 120 minutes on insert');
SELECT throws_ok(
  $$INSERT INTO public.league_games (league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone)
    VALUES ('a3000000-0000-4000-8000-000000000001', '2030',
            'a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002',
            '2030-06-01 10:00:00+00', 'a5000000-0000-4000-8000-000000000001', 'America/Chicago')$$,
  '23P01', NULL, 'a 10:00 game on a field booked 09:00-11:00 is refused');
SELECT throws_ok(
  $$INSERT INTO public.league_games (league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone)
    VALUES ('a3000000-0000-4000-8000-000000000002', '2030',
            'a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002',
            '2030-06-01 10:00:00+00', 'a5000000-0000-4000-8000-000000000001', 'America/Chicago')$$,
  '23P01', NULL, 'another league of the organization cannot book the field at an overlapping time');
SELECT lives_ok(
  $$INSERT INTO public.league_games (league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone)
    VALUES ('a3000000-0000-4000-8000-000000000002', '2030',
            'a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002',
            '2030-06-01 11:00:00+00', 'a5000000-0000-4000-8000-000000000001', 'America/Chicago')$$,
  'a game starting when the previous one ends fits');

UPDATE public.league_games SET status = 'cancelled' WHERE id = 'a6000000-0000-4000-8000-000000000001';

SELECT lives_ok(
  $$INSERT INTO public.league_games (id, league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone)
    VALUES ('a6000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000001', '2030',
            'a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002',
            '2030-06-01 08:30:00+00', 'a5000000-0000-4000-8000-000000000001', 'America/Chicago')$$,
  'a cancelled game does not block its field');
SELECT lives_ok(
  $$INSERT INTO public.league_games (league_id, season, home_team_id, away_team_id, scheduled_at)
    VALUES ('a3000000-0000-4000-8000-000000000001', '2030',
            'a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', '2030-06-01 09:00:00+00'),
           ('a3000000-0000-4000-8000-000000000001', '2030',
            'a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002', '2030-06-01 09:30:00+00')$$,
  'games with no field never block each other');

-- 08:30 + 120 = 10:30; shortened to 90 minutes it ends at 10:00.
UPDATE public.league_games SET duration_minutes = 90 WHERE id = 'a6000000-0000-4000-8000-000000000002';
SELECT is(
  (SELECT ends_at FROM public.league_games WHERE id = 'a6000000-0000-4000-8000-000000000002'),
  '2030-06-01 10:00:00+00'::timestamptz,
  'ends_at follows an update of duration_minutes');
SELECT throws_ok(
  $$UPDATE public.league_games SET duration_minutes = 20 WHERE id = 'a6000000-0000-4000-8000-000000000002'$$,
  '23514', NULL, 'a length under 30 minutes is refused');

-- Owner rule.
SELECT is(
  pg_temp.error_hint(
    $$INSERT INTO public.league_games (league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone)
      VALUES ('a3000000-0000-4000-8000-000000000003', '2030',
              'a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002',
              '2030-06-01 09:00:00+00', 'a5000000-0000-4000-8000-000000000002', 'America/Chicago')$$),
  'field_not_usable_by_league',
  'a league''s game cannot use another league''s field');
SELECT is(
  pg_temp.error_hint(
    $$INSERT INTO public.league_games (league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone)
      VALUES ('a3000000-0000-4000-8000-000000000003', '2030',
              'a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002',
              '2030-06-01 09:00:00+00', 'a5000000-0000-4000-8000-000000000001', 'America/Chicago')$$),
  'field_not_usable_by_league',
  'a league''s game cannot use a field of an organization it is not in');
SELECT lives_ok(
  $$INSERT INTO public.league_games (id, league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone)
    VALUES ('a6000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-000000000003', '2030',
            'a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002',
            '2030-06-01 09:00:00+00', 'a5000000-0000-4000-8000-000000000003', 'America/Chicago')$$,
  'a league books its organization''s field');

-- Move LC to O: refused while it has a scheduled future game on a field.
SELECT is(
  pg_temp.error_hint(
    $$UPDATE public.leagues SET organization_id = 'a2000000-0000-4000-8000-000000000001'
      WHERE id = 'a3000000-0000-4000-8000-000000000003'$$),
  'league_has_games_on_organization_fields',
  'leaving is refused while a scheduled future game is on an organization field');

-- With only a completed game and a past scheduled game on fields it succeeds.
UPDATE public.league_games SET status = 'completed' WHERE id = 'a6000000-0000-4000-8000-000000000003';
INSERT INTO public.league_games (league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone)
VALUES ('a3000000-0000-4000-8000-000000000003', '2020',
        'a4000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002',
        '2020-06-01 09:00:00+00', 'a5000000-0000-4000-8000-000000000003', 'America/Chicago');

SELECT lives_ok(
  $$UPDATE public.leagues SET organization_id = 'a2000000-0000-4000-8000-000000000001'
    WHERE id = 'a3000000-0000-4000-8000-000000000003'$$,
  'a league with only past or completed games on fields moves to another organization');
SELECT is(
  (SELECT count(*)::int FROM public.league_games
   WHERE league_id = 'a3000000-0000-4000-8000-000000000003' AND field_id IS NOT NULL),
  0,
  'leaving clears the field on the league''s games');
SELECT is(
  (SELECT organization_id FROM public.playing_fields WHERE id = 'a5000000-0000-4000-8000-000000000003'),
  'a2000000-0000-4000-8000-000000000002'::uuid,
  'the field of the organization it left stays there');
SELECT is(
  (SELECT name FROM public.playing_fields
   WHERE id = 'a5000000-0000-4000-8000-000000000005'
     AND organization_id = 'a2000000-0000-4000-8000-000000000001' AND league_id IS NULL),
  'Field 1 (PF League C)',
  'the league''s own field moves to the organization, a name clash renamed');
SELECT is(
  (SELECT name FROM public.playing_fields
   WHERE id = 'a5000000-0000-4000-8000-000000000004'
     AND organization_id = 'a2000000-0000-4000-8000-000000000001' AND league_id IS NULL),
  'Field 9',
  'a field with no clash moves under its own name');

-- RLS.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000002', true);
SELECT is(
  (SELECT count(*)::int FROM public.playing_fields),
  4,
  'a league manager sees the fields their league can use (the organization''s), not another league''s');
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*)::int FROM public.playing_fields), 0, 'a coach with no league seat sees none');
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000004', true);
SELECT throws_ok(
  $$INSERT INTO public.playing_fields (organization_id, name, time_zone)
    VALUES ('a2000000-0000-4000-8000-000000000001', 'Admin Field', 'UTC')$$,
  '42501', NULL, 'a league admin cannot insert a field directly');
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$INSERT INTO public.playing_fields (organization_id, name, time_zone)
    VALUES ('a2000000-0000-4000-8000-000000000001', 'Service Field', 'UTC')$$,
  'the service role inserts a field');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
