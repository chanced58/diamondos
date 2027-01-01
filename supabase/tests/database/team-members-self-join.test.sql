BEGIN;
SELECT plan(15);

-- Users: 1 coach and 2 player on the team, 3 on no team. Email-provider
-- signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('d1000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'team-self-join-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 3) AS n
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.teams (id, name, created_by) VALUES
  ('d2000000-0000-4000-8000-000000000001', 'Self Join Otters', 'd1000000-0000-4000-8000-000000000001');

SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$ INSERT INTO public.team_members (team_id, user_id, role) VALUES
       ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'head_coach'),
       ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002', 'player') $$,
  'the service role adds team members');
RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'team_members' AND cmd <> 'SELECT'),
  0, 'no policy lets a user write team members');
SELECT ok(NOT has_any_column_privilege('authenticated', 'public.team_members', 'INSERT'),
  'signed-in users hold no insert grant');
SELECT ok(NOT has_any_column_privilege('authenticated', 'public.team_members', 'UPDATE'),
  'signed-in users hold no update grant');
SELECT ok(NOT has_table_privilege('authenticated', 'public.team_members', 'DELETE'),
  'signed-in users hold no delete grant');
SELECT ok(NOT has_any_column_privilege('anon', 'public.team_members', 'INSERT, UPDATE'),
  'anonymous users hold no insert or update grant');
SELECT ok(NOT has_table_privilege('anon', 'public.team_members', 'DELETE'),
  'anonymous users hold no delete grant');

-- Put back the policy production carried, so what follows holds even with it.
CREATE POLICY "users_insert_own_membership" ON public.team_members
  FOR INSERT WITH CHECK (user_id = auth.uid());

-- Someone outside the team who knows its id.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000003', true);
SELECT throws_ok(
  $$ INSERT INTO public.team_members (team_id, user_id, role)
     VALUES ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000003', 'head_coach') $$,
  '42501', NULL, 'an outsider cannot make themselves head coach');
SELECT throws_ok(
  $$ INSERT INTO public.team_members (team_id, user_id, role)
     VALUES ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000003', 'parent') $$,
  '42501', NULL, 'nor join in any other role');
SELECT is((SELECT count(*)::int FROM public.team_members WHERE team_id = 'd2000000-0000-4000-8000-000000000001'), 0,
  'an outsider sees none of the team''s members');

-- A player on the team.
SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000002', true);
SELECT throws_ok(
  $$ UPDATE public.team_members SET role = 'head_coach'
     WHERE user_id = 'd1000000-0000-4000-8000-000000000002' $$,
  '42501', NULL, 'a player cannot promote themselves');
SELECT throws_ok(
  $$ DELETE FROM public.team_members WHERE user_id = 'd1000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'a player cannot remove the coach');
SELECT is((SELECT count(*)::int FROM public.team_members WHERE team_id = 'd2000000-0000-4000-8000-000000000001'), 2,
  'a member still sees who is on the team');
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$ INSERT INTO public.team_members (team_id, user_id, role, is_active)
     VALUES ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002', 'scorekeeper', true)
     ON CONFLICT (team_id, user_id) DO UPDATE SET role = excluded.role, is_active = excluded.is_active $$,
  'the service role still changes a role by upsert, as accepting an invitation does');
RESET ROLE;
SELECT is(
  (SELECT role::text FROM public.team_members WHERE user_id = 'd1000000-0000-4000-8000-000000000002'),
  'scorekeeper', 'and the change is saved');

SELECT * FROM finish();
ROLLBACK;
