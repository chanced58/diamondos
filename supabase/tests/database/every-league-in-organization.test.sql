BEGIN;
SELECT plan(13);

-- Users: 1 league admin, 2 platform admin, 3 creator (and a league manager).
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('e1000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'every-league-org-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 3) AS n
ON CONFLICT (id) DO NOTHING;

UPDATE public.user_profiles SET is_platform_admin = true
WHERE id = 'e1000000-0000-4000-8000-000000000002';

-- Organization O, made by hand (not automatic), with no admins.
INSERT INTO public.organizations (id, name, created_by)
VALUES ('e2000000-0000-4000-8000-000000000001', 'Every League Organization', 'e1000000-0000-4000-8000-000000000003');

-- LA is inserted with no organization; LB is in O and schedules its own games.
INSERT INTO public.leagues (id, name, slug, created_by)
VALUES ('e3000000-0000-4000-8000-000000000001', 'Auto Org League', 'auto-org-league-test',
        'e1000000-0000-4000-8000-000000000003');
INSERT INTO public.leagues (id, name, slug, created_by, schedules_games, organization_id)
VALUES ('e3000000-0000-4000-8000-000000000002', 'Hand Org League', 'hand-org-league-test',
        'e1000000-0000-4000-8000-000000000003', true, 'e2000000-0000-4000-8000-000000000001');

-- A league-owned opponent team of LB.
INSERT INTO public.opponent_teams (id, league_id, name, created_by)
VALUES ('e4000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000002', 'Hand Org Opponents',
        'e1000000-0000-4000-8000-000000000003');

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

-- Automatic organization.
SELECT is(
  (SELECT o.auto_created FROM public.leagues l JOIN public.organizations o ON o.id = l.organization_id
   WHERE l.id = 'e3000000-0000-4000-8000-000000000001'),
  true, 'a league inserted with no organization gets an automatic one');
SELECT is(
  (SELECT o.name FROM public.leagues l JOIN public.organizations o ON o.id = l.organization_id
   WHERE l.id = 'e3000000-0000-4000-8000-000000000001'),
  'Auto Org League', 'the automatic organization is named after the league');
SELECT col_not_null('public', 'leagues', 'organization_id', 'every league has an organization');

-- Scheduling is a per-league switch.
SELECT lives_ok(
  $$UPDATE public.leagues SET schedules_games = false WHERE id = 'e3000000-0000-4000-8000-000000000002'$$,
  'a league in an organization can stop scheduling its own games');
SELECT lives_ok(
  $$INSERT INTO public.league_members (league_id, opponent_team_id)
    VALUES ('e3000000-0000-4000-8000-000000000002', 'e4000000-0000-4000-8000-000000000001')$$,
  'a league in an organization can take an opponent-team member');

-- Seats: user 1 is league admin of LA and LB; user 3 is LA's manager.
INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'league_admin'),
  ('e3000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000001', 'league_admin'),
  ('e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000003', 'league_manager');

SELECT is(
  (SELECT os.is_active FROM public.organization_staff os
   JOIN public.leagues l ON l.organization_id = os.organization_id
   WHERE l.id = 'e3000000-0000-4000-8000-000000000001'
     AND os.user_id = 'e1000000-0000-4000-8000-000000000001'),
  true, 'a league admin of an automatic organization''s league becomes its admin');
SELECT is(
  (SELECT ls.org_granted::text || '/' || ls.direct_role::text FROM public.league_staff ls
   WHERE ls.league_id = 'e3000000-0000-4000-8000-000000000001'
     AND ls.user_id = 'e1000000-0000-4000-8000-000000000001'),
  'true/league_admin', 'and their seat becomes the organization''s, their own role remembered');
SELECT is(
  (SELECT count(*)::int FROM public.organization_staff os
   JOIN public.leagues l ON l.organization_id = os.organization_id
   WHERE l.id = 'e3000000-0000-4000-8000-000000000001'
     AND os.user_id = 'e1000000-0000-4000-8000-000000000003'),
  0, 'a league manager does not become an organization admin');
SELECT is(
  (SELECT count(*)::int FROM public.organization_staff
   WHERE organization_id = 'e2000000-0000-4000-8000-000000000001'),
  0, 'a league admin of an organization made by hand does not become its admin');

-- Platform admins hold no seats.
SELECT is(
  pg_temp.error_hint(
    $$INSERT INTO public.organization_staff (organization_id, user_id)
      VALUES ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002')$$),
  'platform_admin_cannot_hold_seat', 'a platform admin cannot be an organization admin');
SELECT is(
  pg_temp.error_hint(
    $$INSERT INTO public.league_staff (league_id, user_id, role)
      VALUES ('e3000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000002', 'league_admin')$$),
  'platform_admin_cannot_hold_seat', 'a platform admin cannot hold a league seat');

-- Two leagues with one name get two organizations with different slugs.
INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('e3000000-0000-4000-8000-000000000003', 'Metro', 'metro-league-test-1', 'e1000000-0000-4000-8000-000000000003'),
  ('e3000000-0000-4000-8000-000000000004', 'Metro', 'metro-league-test-2', 'e1000000-0000-4000-8000-000000000003');
SELECT is(
  (SELECT count(DISTINCT o.slug)::int FROM public.leagues l JOIN public.organizations o ON o.id = l.organization_id
   WHERE l.id IN ('e3000000-0000-4000-8000-000000000003', 'e3000000-0000-4000-8000-000000000004')),
  2, 'two leagues named Metro get two organizations with different slugs');

SELECT ok(
  NOT has_function_privilege('authenticated', 'public.assign_auto_organization()', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.seat_auto_organization_admin()', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.refuse_platform_admin_seat()', 'execute')
  AND NOT has_function_privilege('anon', 'public.refuse_platform_admin_seat()', 'execute'),
  'nobody signed in may execute the trigger functions');

SELECT * FROM finish();
ROLLBACK;
