BEGIN;
SELECT plan(14);

-- Users: 1 organization admin, 2 coach (league admin of leagues 2 and 3), 3 stranger.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('71000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'organizations-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 3) AS n
ON CONFLICT (id) DO NOTHING;

-- Organization 1 (slug generated) and an empty organization 2, each with one admin.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('72000000-0000-4000-8000-000000000001', 'Boise Little League', '71000000-0000-4000-8000-000000000001'),
  ('72000000-0000-4000-8000-000000000002', 'Empty Organization', '71000000-0000-4000-8000-000000000001');
INSERT INTO public.organization_staff (organization_id, user_id) VALUES
  ('72000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000001'),
  ('72000000-0000-4000-8000-000000000002', '71000000-0000-4000-8000-000000000001');

-- League 1 counts team-created games (schedules_games false); leagues 2 and 3 schedule their own.
INSERT INTO public.leagues (id, name, slug, created_by, schedules_games) VALUES
  ('73000000-0000-4000-8000-000000000001', 'Org Team Game League', 'org-team-game-league-test', '71000000-0000-4000-8000-000000000001', false),
  ('73000000-0000-4000-8000-000000000002', 'Org Scheduled League', 'org-scheduled-league-test', '71000000-0000-4000-8000-000000000001', true),
  ('73000000-0000-4000-8000-000000000003', 'Org Outside League', 'org-outside-league-test', '71000000-0000-4000-8000-000000000002', true);

-- The coach is league admin of leagues 2 and 3.
INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('73000000-0000-4000-8000-000000000002', '71000000-0000-4000-8000-000000000002', 'league_admin'),
  ('73000000-0000-4000-8000-000000000003', '71000000-0000-4000-8000-000000000002', 'league_admin');

-- A league-owned opponent team.
INSERT INTO public.opponent_teams (id, league_id, name, created_by)
VALUES ('74000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-000000000001', 'Org Opponents', '71000000-0000-4000-8000-000000000001');

-- Slug autogen and format.
SELECT is((SELECT slug FROM public.organizations WHERE id = '72000000-0000-4000-8000-000000000001'),
  'boise-little-league', 'slug is generated from the name');
SELECT throws_ok(
  $$INSERT INTO public.organizations (name, slug, created_by) VALUES ('X', 'Bad Slug', '71000000-0000-4000-8000-000000000001')$$,
  '23514', NULL, 'a slug outside the kebab-case format is refused');

-- Helper.
SELECT is(public.is_organization_admin('72000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000001'), true,
  'active staff is an org admin');
SELECT is(public.is_organization_admin('72000000-0000-4000-8000-000000000001', '71000000-0000-4000-8000-000000000002'), false,
  'a coach is not');

-- Last admin guard.
SELECT throws_ok(
  $$DELETE FROM public.organization_staff
    WHERE organization_id = '72000000-0000-4000-8000-000000000001' AND user_id = '71000000-0000-4000-8000-000000000001'$$,
  'P0001', 'An organization must keep at least one admin.', 'the last admin cannot be removed');
SELECT lives_ok(
  $$DELETE FROM public.organizations WHERE id = '72000000-0000-4000-8000-000000000002'$$,
  'deleting an organization with no leagues removes its staff');

-- Organization league rule.
SELECT throws_ok(
  $$UPDATE public.leagues SET organization_id = '72000000-0000-4000-8000-000000000001'
    WHERE id = '73000000-0000-4000-8000-000000000001'$$,
  'P0001', 'A league in an organization schedules its own games with real teams.',
  'a league that does not schedule its own games cannot join an organization');
SELECT lives_ok(
  $$UPDATE public.leagues SET organization_id = '72000000-0000-4000-8000-000000000001'
    WHERE id = '73000000-0000-4000-8000-000000000002'$$,
  'a league that schedules its own games joins an organization');
SELECT throws_ok(
  $$UPDATE public.leagues SET schedules_games = false WHERE id = '73000000-0000-4000-8000-000000000002'$$,
  'P0001', 'A league in an organization schedules its own games with real teams.',
  'a league in an organization cannot stop scheduling its own games');
SELECT throws_ok(
  $$INSERT INTO public.league_members (league_id, opponent_team_id)
    VALUES ('73000000-0000-4000-8000-000000000002', '74000000-0000-4000-8000-000000000001')$$,
  'P0001', 'A league in an organization schedules its own games with real teams.',
  'a league in an organization cannot take an opponent-team member');

-- RLS.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '71000000-0000-4000-8000-000000000001', true);
SELECT is((SELECT count(*)::int FROM public.organizations), 1, 'org admin sees their organization');
SELECT set_config('request.jwt.claim.sub', '71000000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*)::int FROM public.organizations), 0, 'an unrelated user sees none');

-- Only DiamondOS moves a league into or out of an organization: the coach is
-- league admin of league 2 (in the organization) and league 3 (not in one).
SELECT set_config('request.jwt.claim.sub', '71000000-0000-4000-8000-000000000002', true);
SELECT throws_ok(
  $$UPDATE public.leagues SET organization_id = '72000000-0000-4000-8000-000000000001'
    WHERE id = '73000000-0000-4000-8000-000000000003'$$,
  'P0001', 'Only DiamondOS can move a league into or out of an organization.',
  'a league admin cannot move their league into an organization');
SELECT throws_ok(
  $$UPDATE public.leagues SET organization_id = NULL
    WHERE id = '73000000-0000-4000-8000-000000000002'$$,
  'P0001', 'Only DiamondOS can move a league into or out of an organization.',
  'a league admin cannot take their league out of an organization');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
