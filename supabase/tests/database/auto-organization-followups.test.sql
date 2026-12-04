BEGIN;
SELECT plan(21);

-- Users: 1 LA's admin, 2 later LB admin, 3 creator, 4 H's admin, 5 LG's
-- manager, 6 seat holder later made platform admin, 7 LG's and LH's admin.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('ab000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'auto-org-followups-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 7) AS n
ON CONFLICT (id) DO NOTHING;

-- H: an organization made by hand, admin 4.
INSERT INTO public.organizations (id, name, created_by)
VALUES ('ac000000-0000-4000-8000-000000000001', 'Followups Hand Organization', 'ab000000-0000-4000-8000-000000000003');
INSERT INTO public.organization_staff (organization_id, user_id)
VALUES ('ac000000-0000-4000-8000-000000000001', 'ab000000-0000-4000-8000-000000000004');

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

-- 1) A second league ends an automatic organization --------------------------
-- LA gets its own automatic organization, with user 1 as its admin; LB is
-- then inserted into it.
INSERT INTO public.leagues (id, name, slug, created_by)
VALUES ('ad000000-0000-4000-8000-000000000001', 'Followups League A', 'followups-league-a-test',
        'ab000000-0000-4000-8000-000000000003');
INSERT INTO public.league_staff (league_id, user_id, role)
VALUES ('ad000000-0000-4000-8000-000000000001', 'ab000000-0000-4000-8000-000000000001', 'league_admin');

CREATE TEMP TABLE org_a ON COMMIT DROP AS
SELECT organization_id AS id FROM public.leagues WHERE id = 'ad000000-0000-4000-8000-000000000001';

INSERT INTO public.leagues (id, name, slug, created_by, organization_id)
VALUES ('ad000000-0000-4000-8000-000000000002', 'Followups League B', 'followups-league-b-test',
        'ab000000-0000-4000-8000-000000000003', (SELECT id FROM org_a));

SELECT is(
  (SELECT auto_created FROM public.organizations WHERE id = (SELECT id FROM org_a)),
  false, 'an automatic organization a second league is inserted into is no longer automatic');

INSERT INTO public.league_staff (league_id, user_id, role)
VALUES ('ad000000-0000-4000-8000-000000000002', 'ab000000-0000-4000-8000-000000000002', 'league_admin');

SELECT is(
  (SELECT count(*)::int FROM public.organization_staff
   WHERE organization_id = (SELECT id FROM org_a) AND user_id = 'ab000000-0000-4000-8000-000000000002'),
  0, 'a league admin then added to the second league does not become the organization''s admin');
SELECT is(
  (SELECT role::text || '/' || org_granted::text FROM public.league_staff
   WHERE league_id = 'ad000000-0000-4000-8000-000000000002'
     AND user_id = 'ab000000-0000-4000-8000-000000000002' AND is_active),
  'league_admin/false', 'and keeps a league admin seat of their own');

-- LC and LD get automatic organizations; LD is moved into LC's.
INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('ad000000-0000-4000-8000-000000000003', 'Followups League C', 'followups-league-c-test',
   'ab000000-0000-4000-8000-000000000003'),
  ('ad000000-0000-4000-8000-000000000004', 'Followups League D', 'followups-league-d-test',
   'ab000000-0000-4000-8000-000000000003');
INSERT INTO public.league_staff (league_id, user_id, role)
VALUES ('ad000000-0000-4000-8000-000000000004', 'ab000000-0000-4000-8000-000000000001', 'league_admin');

SELECT lives_ok(
  $$SELECT public.move_league_to_organization(
      'ad000000-0000-4000-8000-000000000004',
      (SELECT organization_id FROM public.leagues WHERE id = 'ad000000-0000-4000-8000-000000000003'))$$,
  'a league moves into another league''s automatic organization');
SELECT is(
  (SELECT o.auto_created FROM public.leagues l JOIN public.organizations o ON o.id = l.organization_id
   WHERE l.id = 'ad000000-0000-4000-8000-000000000003'),
  false, 'an automatic organization a second league is moved into is no longer automatic');

-- 2) An automatic organization follows its league's name and state -----------
-- LE gets an automatic organization; LF is in H.
INSERT INTO public.leagues (id, name, slug, created_by, state_code, organization_id) VALUES
  ('ad000000-0000-4000-8000-000000000005', 'Jane Doe''s League', 'followups-league-e-test',
   'ab000000-0000-4000-8000-000000000003', 'ID', NULL),
  ('ad000000-0000-4000-8000-000000000006', 'Followups League F', 'followups-league-f-test',
   'ab000000-0000-4000-8000-000000000003', NULL, 'ac000000-0000-4000-8000-000000000001');

CREATE TEMP TABLE org_e ON COMMIT DROP AS
SELECT o.id, o.slug FROM public.leagues l JOIN public.organizations o ON o.id = l.organization_id
WHERE l.id = 'ad000000-0000-4000-8000-000000000005';

UPDATE public.leagues SET name = 'Treasure Valley League', state_code = 'OR'
WHERE id = 'ad000000-0000-4000-8000-000000000005';
UPDATE public.leagues SET name = 'Followups League F Renamed'
WHERE id = 'ad000000-0000-4000-8000-000000000006';

SELECT is(
  (SELECT name || '/' || state_code FROM public.organizations WHERE id = (SELECT id FROM org_e)),
  'Treasure Valley League/OR', 'renaming a league renames its automatic organization and moves its state');
SELECT is(
  (SELECT slug FROM public.organizations WHERE id = (SELECT id FROM org_e)),
  (SELECT slug FROM org_e), 'the automatic organization keeps its slug');
SELECT is(
  (SELECT name FROM public.organizations WHERE id = 'ac000000-0000-4000-8000-000000000001'),
  'Followups Hand Organization', 'renaming a league leaves an organization made by hand alone');

-- 3) A seat holder made platform admin ---------------------------------------
-- User 6 is LF's league manager, then an admin of H (the seat becomes H's,
-- the manager role remembered), then a platform admin.
INSERT INTO public.league_staff (league_id, user_id, role)
VALUES ('ad000000-0000-4000-8000-000000000006', 'ab000000-0000-4000-8000-000000000006', 'league_manager');
INSERT INTO public.organization_staff (organization_id, user_id)
VALUES ('ac000000-0000-4000-8000-000000000001', 'ab000000-0000-4000-8000-000000000006');
UPDATE public.user_profiles SET is_platform_admin = true
WHERE id = 'ab000000-0000-4000-8000-000000000006';

SELECT lives_ok(
  $$UPDATE public.organization_staff SET is_active = false
    WHERE organization_id = 'ac000000-0000-4000-8000-000000000001'
      AND user_id = 'ab000000-0000-4000-8000-000000000006'$$,
  'a platform admin''s existing organization seat can be deactivated');
SELECT is(
  (SELECT role::text || '/' || org_granted::text FROM public.league_staff
   WHERE league_id = 'ad000000-0000-4000-8000-000000000006'
     AND user_id = 'ab000000-0000-4000-8000-000000000006' AND is_active),
  'league_manager/false', 'and the sync gives their league seat back its own role');
SELECT lives_ok(
  $$UPDATE public.league_staff SET is_active = false
    WHERE league_id = 'ad000000-0000-4000-8000-000000000006'
      AND user_id = 'ab000000-0000-4000-8000-000000000006'$$,
  'a platform admin''s existing league seat can be deactivated');
SELECT is(
  pg_temp.error_hint(
    $$UPDATE public.league_staff SET is_active = true
      WHERE league_id = 'ad000000-0000-4000-8000-000000000006'
        AND user_id = 'ab000000-0000-4000-8000-000000000006'$$),
  'platform_admin_cannot_hold_seat', 'a platform admin''s league seat cannot be reactivated');
SELECT is(
  pg_temp.error_hint(
    $$UPDATE public.organization_staff SET is_active = true
      WHERE organization_id = 'ac000000-0000-4000-8000-000000000001'
        AND user_id = 'ab000000-0000-4000-8000-000000000006'$$),
  'platform_admin_cannot_hold_seat', 'a platform admin''s organization seat cannot be reactivated');

-- 4) Who schedules games -----------------------------------------------------
-- LG (set up) and LH (not set up) are in H; user 7 is their league admin,
-- user 5 LG's manager, user 4 H's admin.
INSERT INTO public.leagues (id, name, slug, created_by, organization_id, setup_completed_at) VALUES
  ('ad000000-0000-4000-8000-000000000007', 'Followups League G', 'followups-league-g-test',
   'ab000000-0000-4000-8000-000000000003', 'ac000000-0000-4000-8000-000000000001', now()),
  ('ad000000-0000-4000-8000-000000000008', 'Followups League H', 'followups-league-h-test',
   'ab000000-0000-4000-8000-000000000003', 'ac000000-0000-4000-8000-000000000001', NULL);
INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('ad000000-0000-4000-8000-000000000007', 'ab000000-0000-4000-8000-000000000007', 'league_admin'),
  ('ad000000-0000-4000-8000-000000000008', 'ab000000-0000-4000-8000-000000000007', 'league_admin'),
  ('ad000000-0000-4000-8000-000000000007', 'ab000000-0000-4000-8000-000000000005', 'league_manager');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'ab000000-0000-4000-8000-000000000004', true);
SELECT lives_ok(
  $$UPDATE public.leagues SET schedules_games = true WHERE id = 'ad000000-0000-4000-8000-000000000007'$$,
  'an organization admin changes who schedules the league''s games');

SELECT set_config('request.jwt.claim.sub', 'ab000000-0000-4000-8000-000000000007', true);
SELECT throws_ok(
  $$UPDATE public.leagues SET schedules_games = false WHERE id = 'ad000000-0000-4000-8000-000000000007'$$,
  'P0001', 'Only organization and platform admins change who schedules this league''s games.',
  'a league admin cannot change it once the league is set up');

SELECT set_config('request.jwt.claim.sub', 'ab000000-0000-4000-8000-000000000005', true);
SELECT throws_ok(
  $$UPDATE public.leagues SET schedules_games = false WHERE id = 'ad000000-0000-4000-8000-000000000007'$$,
  'P0001', 'Only organization and platform admins change who schedules this league''s games.',
  'a league manager cannot change it');

SELECT set_config('request.jwt.claim.sub', 'ab000000-0000-4000-8000-000000000007', true);
SELECT lives_ok(
  $$UPDATE public.leagues SET schedules_games = true WHERE id = 'ad000000-0000-4000-8000-000000000008'$$,
  'a league admin turns it on before the league is set up (the setup wizard)');
SELECT throws_ok(
  $$UPDATE public.leagues SET schedules_games = false WHERE id = 'ad000000-0000-4000-8000-000000000008'$$,
  'P0001', 'Only organization and platform admins change who schedules this league''s games.',
  'but cannot turn it off');

SELECT set_config('request.jwt.claim.sub', 'ab000000-0000-4000-8000-000000000006', true);
SELECT lives_ok(
  $$UPDATE public.leagues SET schedules_games = false WHERE id = 'ad000000-0000-4000-8000-000000000007'$$,
  'a platform admin changes it');
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT lives_ok(
  $$UPDATE public.leagues SET schedules_games = true WHERE id = 'ad000000-0000-4000-8000-000000000007'$$,
  'the service role changes it');
RESET ROLE;

SELECT ok(
  NOT has_function_privilege('authenticated', 'public.sync_league_auto_organization()', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.guard_league_schedules_games_update()', 'execute')
  AND NOT has_function_privilege('anon', 'public.guard_league_schedules_games_update()', 'execute'),
  'nobody signed in may execute the new trigger functions');

SELECT * FROM finish();
ROLLBACK;
