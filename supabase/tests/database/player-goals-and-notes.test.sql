BEGIN;
SELECT plan(32);

-- Users: 1 is the player's login, 2 is another login.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('f1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'goals-1@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now()),
       ('f1000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000',
        'goals-2@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.teams (id, name, created_by) VALUES
  ('f2000000-0000-4000-8000-000000000001', 'Goals Team One', 'f1000000-0000-4000-8000-000000000001'),
  ('f2000000-0000-4000-8000-000000000002', 'Goals Team Two', 'f1000000-0000-4000-8000-000000000001');

INSERT INTO public.seasons (id, team_id, name, start_date) VALUES
  ('f3000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001', 'Spring 2027', '2027-02-01'),
  ('f3000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000002', 'Spring 2027', '2027-02-01');

-- Player 1 has the login user 1; player 2 is on the same team with no login.
INSERT INTO public.players (id, team_id, user_id, first_name, last_name) VALUES
  ('f4000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001',
   'f1000000-0000-4000-8000-000000000001', 'Dana', 'Reyes'),
  ('f4000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000001', NULL, 'Eli', 'Park');

-- Rows inserted as the test owner, with updated_at in the past so the touch trigger shows.
INSERT INTO public.player_season_goals
  (id, team_id, player_id, season_id, title, category, created_by_role, updated_at) VALUES
  ('f5000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001',
   'f4000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000001',
   'Hit .350', 'hitting', 'coach', now() - interval '1 day'),
  ('f5000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000001',
   'f4000000-0000-4000-8000-000000000002', 'f3000000-0000-4000-8000-000000000001',
   'Other player goal', 'attitude', 'coach', now());

INSERT INTO public.player_personal_goals (id, user_id, title, updated_at) VALUES
  ('f6000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001',
   'Play in college', now() - interval '1 day'),
  ('f6000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000002',
   'Someone else''s goal', now());

INSERT INTO public.player_notes
  (id, team_id, player_id, section, body, season_goal_id, author_role, author_name, updated_at) VALUES
  ('f7000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001',
   'f4000000-0000-4000-8000-000000000001', 'shared', 'Nice work',
   'f5000000-0000-4000-8000-000000000001', 'coach', 'Coach', now() - interval '1 day');

-- 1-5: the tables and the column exist.
SELECT has_table('public', 'player_season_goals', 'player_season_goals exists');
SELECT has_table('public', 'player_personal_goals', 'player_personal_goals exists');
SELECT has_table('public', 'player_personal_goal_hidden_teams', 'player_personal_goal_hidden_teams exists');
SELECT has_table('public', 'player_notes', 'player_notes exists');
SELECT has_column('public', 'player_profiles', 'updated_by', 'player_profiles.updated_by exists');

-- 6-13: service role only; a signed-in user can neither read nor write.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"f1000000-0000-4000-8000-000000000001"}';

SELECT throws_ok($$SELECT count(*) FROM public.player_season_goals$$, '42501', NULL,
  'authenticated cannot read season goals');
SELECT throws_ok($$INSERT INTO public.player_season_goals
  (team_id, player_id, season_id, title, category, created_by_role)
  VALUES ('f2000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001',
          'f3000000-0000-4000-8000-000000000001', 'x', 'hitting', 'player')$$, '42501', NULL,
  'authenticated cannot write season goals');

SELECT throws_ok($$SELECT count(*) FROM public.player_personal_goals$$, '42501', NULL,
  'authenticated cannot read personal goals');
SELECT throws_ok($$INSERT INTO public.player_personal_goals (user_id, title)
  VALUES ('f1000000-0000-4000-8000-000000000001', 'x')$$, '42501', NULL,
  'authenticated cannot write personal goals');

SELECT throws_ok($$SELECT count(*) FROM public.player_personal_goal_hidden_teams$$, '42501', NULL,
  'authenticated cannot read hidden teams');
SELECT throws_ok($$INSERT INTO public.player_personal_goal_hidden_teams (user_id, team_id)
  VALUES ('f1000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001')$$, '42501', NULL,
  'authenticated cannot write hidden teams');

SELECT throws_ok($$SELECT count(*) FROM public.player_notes$$, '42501', NULL,
  'authenticated cannot read notes');
SELECT throws_ok($$INSERT INTO public.player_notes
  (team_id, player_id, section, body, author_role, author_name)
  VALUES ('f2000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001',
          'shared', 'x', 'player', 'Dana')$$, '42501', NULL,
  'authenticated cannot write notes');
RESET ROLE;

-- 14: a season goal's season must be on its team.
SELECT throws_ok($$INSERT INTO public.player_season_goals
  (team_id, player_id, season_id, title, category, created_by_role)
  VALUES ('f2000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001',
          'f3000000-0000-4000-8000-000000000002', 'x', 'hitting', 'coach')$$,
  'P0001', 'The season does not belong to the team.', 'a season of another team is refused');

-- 15: a metric needs a target.
SELECT throws_ok($$INSERT INTO public.player_season_goals
  (team_id, player_id, season_id, title, category, metric, created_by_role)
  VALUES ('f2000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001',
          'f3000000-0000-4000-8000-000000000001', 'x', 'hitting', 'avg', 'coach')$$,
  '23514', NULL, 'a metric without a target is refused');

-- 16-17: note shape checks.
SELECT throws_ok($$INSERT INTO public.player_notes
  (team_id, player_id, section, body, season_goal_id, personal_goal_id, author_role, author_name)
  VALUES ('f2000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001',
          'shared', 'x', 'f5000000-0000-4000-8000-000000000001',
          'f6000000-0000-4000-8000-000000000001', 'coach', 'Coach')$$,
  '23514', NULL, 'a note on two goals is refused');
SELECT throws_ok($$INSERT INTO public.player_notes
  (team_id, player_id, section, body, author_role, author_name)
  VALUES ('f2000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001',
          'coach', 'x', 'player', 'Dana')$$,
  '23514', NULL, 'a player cannot write in the coach section');

-- 18-19: a note's goal must belong to the note's player.
SELECT throws_ok($$INSERT INTO public.player_notes
  (team_id, player_id, section, body, season_goal_id, author_role, author_name)
  VALUES ('f2000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001',
          'shared', 'x', 'f5000000-0000-4000-8000-000000000002', 'coach', 'Coach')$$,
  'P0001', 'The goal does not belong to this player.', 'another player''s season goal is refused');
SELECT throws_ok($$INSERT INTO public.player_notes
  (team_id, player_id, section, body, personal_goal_id, author_role, author_name)
  VALUES ('f2000000-0000-4000-8000-000000000001', 'f4000000-0000-4000-8000-000000000001',
          'shared', 'x', 'f6000000-0000-4000-8000-000000000002', 'coach', 'Coach')$$,
  'P0001', 'The goal does not belong to this player.', 'another login''s personal goal is refused');

-- 20-22: updated_at moves on update for goals and notes.
UPDATE public.player_season_goals SET status = 'achieved' WHERE id = 'f5000000-0000-4000-8000-000000000001';
UPDATE public.player_personal_goals SET status = 'achieved' WHERE id = 'f6000000-0000-4000-8000-000000000001';
UPDATE public.player_notes SET body = 'Edited' WHERE id = 'f7000000-0000-4000-8000-000000000001';
SELECT ok((SELECT updated_at > now() - interval '1 hour' FROM public.player_season_goals
           WHERE id = 'f5000000-0000-4000-8000-000000000001'), 'season goal updated_at moves');
SELECT ok((SELECT updated_at > now() - interval '1 hour' FROM public.player_personal_goals
           WHERE id = 'f6000000-0000-4000-8000-000000000001'), 'personal goal updated_at moves');
SELECT ok((SELECT updated_at > now() - interval '1 hour' FROM public.player_notes
           WHERE id = 'f7000000-0000-4000-8000-000000000001'), 'note updated_at moves');

-- 23-25: goals are soft-deleted; a soft-deleted goal keeps its notes linked, so Undo restores it whole.
SELECT has_column('public', 'player_season_goals', 'deleted_at', 'player_season_goals.deleted_at exists');
SELECT has_column('public', 'player_personal_goals', 'deleted_at', 'player_personal_goals.deleted_at exists');
UPDATE public.player_season_goals SET deleted_at = now() WHERE id = 'f5000000-0000-4000-8000-000000000001';
SELECT is((SELECT season_goal_id FROM public.player_notes WHERE id = 'f7000000-0000-4000-8000-000000000001'),
  'f5000000-0000-4000-8000-000000000001'::uuid, 'a soft-deleted goal keeps its note''s season_goal_id');

-- 26-28: purging a goal (the hard delete after the undo window) keeps its note, detached,
-- and doesn't mark the note edited.
-- Put the note's updated_at back in the past first; an update that leaves body alone keeps it.
UPDATE public.player_notes SET updated_at = now() - interval '1 day'
  WHERE id = 'f7000000-0000-4000-8000-000000000001';
DELETE FROM public.player_season_goals WHERE id = 'f5000000-0000-4000-8000-000000000001';
SELECT is((SELECT season_goal_id FROM public.player_notes WHERE id = 'f7000000-0000-4000-8000-000000000001'),
  NULL, 'the note''s season_goal_id is null after the goal is deleted');
SELECT is((SELECT count(*)::integer FROM public.player_notes WHERE id = 'f7000000-0000-4000-8000-000000000001'),
  1, 'the note still exists');
SELECT ok((SELECT updated_at < now() - interval '1 hour' FROM public.player_notes
           WHERE id = 'f7000000-0000-4000-8000-000000000001'),
  'clearing the note''s goal leaves updated_at alone');

-- 29-32: "Last edited by" can't be forged. A signed-in writer (through RLS) is always recorded as
-- themselves; the service role (no auth.uid()) keeps the editor it passes.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001"}', true);
INSERT INTO public.player_profiles (user_id, handle, updated_by)
VALUES ('f1000000-0000-4000-8000-000000000001', 'goals-one', 'f1000000-0000-4000-8000-000000000002');
RESET ROLE;
SELECT is((SELECT updated_by FROM public.player_profiles WHERE user_id = 'f1000000-0000-4000-8000-000000000001'),
  'f1000000-0000-4000-8000-000000000001'::uuid, 'the owner inserting with another updated_by is recorded as the owner');

-- Service-role calls carry no user: clear the signed-in user set above.
SELECT set_config('request.jwt.claims', '', true);
SELECT set_config('request.jwt.claim.sub', '', true);
SET LOCAL ROLE service_role;
UPDATE public.player_profiles SET updated_by = 'f1000000-0000-4000-8000-000000000002'
  WHERE user_id = 'f1000000-0000-4000-8000-000000000001';
INSERT INTO public.player_profiles (user_id, handle, updated_by)
VALUES ('f1000000-0000-4000-8000-000000000002', 'goals-two', 'f1000000-0000-4000-8000-000000000001');
RESET ROLE;
SELECT is((SELECT updated_by FROM public.player_profiles WHERE user_id = 'f1000000-0000-4000-8000-000000000001'),
  'f1000000-0000-4000-8000-000000000002'::uuid, 'a service-role update keeps the updated_by it sets');
SELECT is((SELECT updated_by FROM public.player_profiles WHERE user_id = 'f1000000-0000-4000-8000-000000000002'),
  'f1000000-0000-4000-8000-000000000001'::uuid, 'a service-role insert keeps the updated_by it sets');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"f1000000-0000-4000-8000-000000000001"}', true);
UPDATE public.player_profiles SET headline = 'SS', updated_by = 'f1000000-0000-4000-8000-000000000002'
  WHERE user_id = 'f1000000-0000-4000-8000-000000000001';
RESET ROLE;
SELECT is((SELECT updated_by FROM public.player_profiles WHERE user_id = 'f1000000-0000-4000-8000-000000000001'),
  'f1000000-0000-4000-8000-000000000001'::uuid, 'the owner updating with another updated_by is recorded as the owner');

SELECT * FROM finish();
ROLLBACK;
