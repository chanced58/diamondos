BEGIN;
SELECT plan(24);

-- Users: 1 LA's own admin, 2 B's admin, 3 LC's own admin, 4 creator.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('f1000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'move-league-org-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 4) AS n
ON CONFLICT (id) DO NOTHING;

-- Organizations made by hand: B with admin 2; O with no admins.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('f2000000-0000-4000-8000-000000000001', 'Move Test Organization B', 'f1000000-0000-4000-8000-000000000004'),
  ('f2000000-0000-4000-8000-000000000002', 'Move Test Organization O', 'f1000000-0000-4000-8000-000000000004');
INSERT INTO public.organization_staff (organization_id, user_id)
VALUES ('f2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002');

-- LA names no organization, so it gets its own automatic one. LB is in B;
-- LC and LD are in O. All schedule their own games.
INSERT INTO public.leagues (id, name, slug, created_by, schedules_games, organization_id) VALUES
  ('f3000000-0000-4000-8000-000000000001', 'Move League A', 'move-league-a-test',
   'f1000000-0000-4000-8000-000000000004', true, NULL),
  ('f3000000-0000-4000-8000-000000000002', 'Move League B', 'move-league-b-test',
   'f1000000-0000-4000-8000-000000000004', true, 'f2000000-0000-4000-8000-000000000001'),
  ('f3000000-0000-4000-8000-000000000003', 'Move League C', 'move-league-c-test',
   'f1000000-0000-4000-8000-000000000004', true, 'f2000000-0000-4000-8000-000000000002'),
  ('f3000000-0000-4000-8000-000000000004', 'Move League D', 'move-league-d-test',
   'f1000000-0000-4000-8000-000000000004', true, 'f2000000-0000-4000-8000-000000000002');

-- User 1 is LA's own admin (so also its automatic organization's admin), user
-- 3 LC's. LB's only admin is B's admin, through B.
INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('f3000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'league_admin'),
  ('f3000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000003', 'league_admin');

-- LA's automatic organization, remembered for after it is gone.
CREATE TEMP TABLE auto_org ON COMMIT DROP AS
SELECT organization_id AS id FROM public.leagues WHERE id = 'f3000000-0000-4000-8000-000000000001';

INSERT INTO public.teams (id, name, created_by) VALUES
  ('f4000000-0000-4000-8000-000000000001', 'Move Hawks', 'f1000000-0000-4000-8000-000000000004'),
  ('f4000000-0000-4000-8000-000000000002', 'Move Owls', 'f1000000-0000-4000-8000-000000000004');

-- Fields: FA of LA's automatic organization, FO of O.
INSERT INTO public.playing_fields (id, organization_id, name, time_zone) VALUES
  ('f5000000-0000-4000-8000-000000000001', (SELECT id FROM auto_org), 'Field A', 'America/Chicago'),
  ('f5000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000002', 'Field O', 'America/Chicago');

-- Future scheduled games: GA (LA on FA) and GC (LC on FO).
INSERT INTO public.league_games (id, league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone) VALUES
  ('f6000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000001', '2030',
   'f4000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000002',
   '2030-06-01 09:00:00+00', 'f5000000-0000-4000-8000-000000000001', 'America/Chicago'),
  ('f6000000-0000-4000-8000-000000000002', 'f3000000-0000-4000-8000-000000000003', '2030',
   'f4000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000002',
   '2030-06-02 09:00:00+00', 'f5000000-0000-4000-8000-000000000002', 'America/Chicago');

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

-- role/granted|direct of the user's active seat in the league, else NULL.
CREATE FUNCTION pg_temp.seat(p_league_id uuid, p_user_id uuid)
RETURNS text
LANGUAGE sql
AS $$
  SELECT ls.role::text || '/' || CASE WHEN ls.org_granted THEN 'granted' ELSE 'direct' END
  FROM public.league_staff ls
  WHERE ls.league_id = p_league_id AND ls.user_id = p_user_id AND ls.is_active
$$;

-- Unknown league or organization.
SELECT is(
  pg_temp.error_hint($$SELECT public.move_league_to_organization(
    'f0000000-0000-4000-8000-000000000099', 'f2000000-0000-4000-8000-000000000001')$$),
  'league_not_found', 'moving a league that does not exist is refused');
SELECT is(
  pg_temp.error_hint($$SELECT public.move_league_to_organization(
    'f3000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000099')$$),
  'organization_not_found', 'moving a league to an organization that does not exist is refused');

-- Moving to the organization it is already in changes nothing.
SELECT is(
  public.move_league_to_organization('f3000000-0000-4000-8000-000000000001', (SELECT id FROM auto_org)),
  (SELECT id FROM auto_org), 'moving a league to its own organization returns it unchanged');
SELECT is(
  (SELECT count(*)::int FROM public.organizations WHERE id = (SELECT id FROM auto_org)),
  1, 'and keeps that organization');

-- (a) LA leaves its automatic organization (its only league) for B.
SET LOCAL ROLE service_role;
SELECT is(
  public.move_league_to_organization('f3000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001'),
  'f2000000-0000-4000-8000-000000000001'::uuid,
  'the service role moves a league from its automatic organization into B, getting B back');
RESET ROLE;
SELECT is(
  (SELECT organization_id FROM public.leagues WHERE id = 'f3000000-0000-4000-8000-000000000001'),
  'f2000000-0000-4000-8000-000000000001'::uuid, 'the league is in B');
SELECT is(
  (SELECT organization_id FROM public.playing_fields
   WHERE id = 'f5000000-0000-4000-8000-000000000001' AND league_id IS NULL),
  'f2000000-0000-4000-8000-000000000001'::uuid, 'its field went with it to B');
SELECT is(
  (SELECT field_id FROM public.league_games WHERE id = 'f6000000-0000-4000-8000-000000000001'),
  'f5000000-0000-4000-8000-000000000001'::uuid, 'its future scheduled game keeps its field');
SELECT is(
  (SELECT count(*)::int FROM public.organizations WHERE id = (SELECT id FROM auto_org)),
  0, 'the automatic organization it left is gone');
SELECT is(
  (SELECT count(*)::int FROM public.organization_staff WHERE organization_id = (SELECT id FROM auto_org)),
  0, 'and so are its admins');
SELECT is(pg_temp.seat('f3000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001'),
  'league_admin/direct', 'the league''s own admin keeps an active admin seat of their own');
SELECT is(pg_temp.seat('f3000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002'),
  'league_admin/granted', 'and B''s admin gets a seat');

-- (b) LC leaves O (two leagues, made by hand) for its own new organization.
SELECT is(
  pg_temp.error_hint($$SELECT public.move_league_to_organization('f3000000-0000-4000-8000-000000000003', NULL)$$),
  'league_has_games_on_organization_fields',
  'leaving is refused while a scheduled future game is on a field of the organization');
SELECT is(
  (SELECT count(*)::int FROM public.organizations WHERE name = 'Move League C'),
  0, 'the refused move leaves no new organization behind');

UPDATE public.league_games SET status = 'cancelled' WHERE id = 'f6000000-0000-4000-8000-000000000002';

SELECT lives_ok(
  $$SELECT public.move_league_to_organization('f3000000-0000-4000-8000-000000000003', NULL)$$,
  'with the game cancelled, the league moves to a new organization of its own');
SELECT is(
  (SELECT o.auto_created::text || '/' || o.name FROM public.leagues l
   JOIN public.organizations o ON o.id = l.organization_id
   WHERE l.id = 'f3000000-0000-4000-8000-000000000003'),
  'true/Move League C', 'the new organization is automatic and named after the league');
SELECT is(
  (SELECT os.is_active FROM public.organization_staff os
   JOIN public.leagues l ON l.organization_id = os.organization_id
   WHERE l.id = 'f3000000-0000-4000-8000-000000000003'
     AND os.user_id = 'f1000000-0000-4000-8000-000000000003'),
  true, 'the league''s own admin is the new organization''s admin');
SELECT is(pg_temp.seat('f3000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000003'),
  'league_admin/granted', 'their league seat is active, now the organization''s');
SELECT is(
  (SELECT direct_role::text FROM public.league_staff
   WHERE league_id = 'f3000000-0000-4000-8000-000000000003'
     AND user_id = 'f1000000-0000-4000-8000-000000000003'),
  'league_admin', 'with their own league admin role remembered');
SELECT is(
  (SELECT field_id FROM public.league_games WHERE id = 'f6000000-0000-4000-8000-000000000002'),
  NULL, 'its game on the old organization''s field loses the field');
SELECT is(
  (SELECT organization_id FROM public.leagues WHERE id = 'f3000000-0000-4000-8000-000000000004'),
  'f2000000-0000-4000-8000-000000000002'::uuid, 'the organization it left, made by hand, stays with its other league');

-- LB's only admin is B's: a new organization would have none.
SELECT is(
  pg_temp.error_hint($$SELECT public.move_league_to_organization('f3000000-0000-4000-8000-000000000002', NULL)$$),
  'last_league_admin', 'a league with no admin of its own cannot move to a new organization');
SELECT is(
  (SELECT organization_id FROM public.leagues WHERE id = 'f3000000-0000-4000-8000-000000000002'),
  'f2000000-0000-4000-8000-000000000001'::uuid, 'the refused move changed nothing');

SELECT ok(
  NOT has_function_privilege('authenticated', 'public.move_league_to_organization(uuid, uuid)', 'execute')
  AND NOT has_function_privilege('anon', 'public.move_league_to_organization(uuid, uuid)', 'execute')
  AND has_function_privilege('service_role', 'public.move_league_to_organization(uuid, uuid)', 'execute'),
  'only the service role may move a league');

SELECT * FROM finish();
ROLLBACK;
