BEGIN;
SELECT plan(9);

-- fn_transfer_player and fn_release_player (20261224000003) move only players
-- on one of the calling league's teams: a record registered in two leagues
-- (a returning player accepted into a second league) is left alone by the
-- league whose team he no longer plays on.

-- User 1: admin of league L1.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('ad100000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'own-league-moves-1@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('ad200000-0000-4000-8000-000000000001', 'Own League 10U', 'own-league-10u-test', 'ad100000-0000-4000-8000-000000000001'),
  ('ad200000-0000-4000-8000-000000000002', 'Own League 12U', 'own-league-12u-test', 'ad100000-0000-4000-8000-000000000001');

INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('ad200000-0000-4000-8000-000000000001', 'ad100000-0000-4000-8000-000000000001', 'league_admin');

-- T1 and T2 play in L1; T3 plays in L2.
INSERT INTO public.teams (id, name, created_by) VALUES
  ('ad300000-0000-4000-8000-000000000001', 'Own Ten Hawks', 'ad100000-0000-4000-8000-000000000001'),
  ('ad300000-0000-4000-8000-000000000002', 'Own Ten Owls', 'ad100000-0000-4000-8000-000000000001'),
  ('ad300000-0000-4000-8000-000000000003', 'Own Twelve Bears', 'ad100000-0000-4000-8000-000000000001');
INSERT INTO public.league_members (league_id, team_id) VALUES
  ('ad200000-0000-4000-8000-000000000001', 'ad300000-0000-4000-8000-000000000001'),
  ('ad200000-0000-4000-8000-000000000001', 'ad300000-0000-4000-8000-000000000002'),
  ('ad200000-0000-4000-8000-000000000002', 'ad300000-0000-4000-8000-000000000003');

-- M moved up: registered in L1 and L2, now on T3 (L2).
-- S stays: registered in L1, on T1.  F: a free agent of L1.
INSERT INTO public.players (id, team_id, first_name, last_name, is_active) VALUES
  ('ad400000-0000-4000-8000-000000000001', 'ad300000-0000-4000-8000-000000000003', 'Max', 'Moved', true),
  ('ad400000-0000-4000-8000-000000000002', 'ad300000-0000-4000-8000-000000000001', 'Sam', 'Stays', true),
  ('ad400000-0000-4000-8000-000000000003', NULL, 'Fay', 'Free', true);
INSERT INTO public.player_team_memberships (player_id, team_id, is_active) VALUES
  ('ad400000-0000-4000-8000-000000000001', 'ad300000-0000-4000-8000-000000000003', true),
  ('ad400000-0000-4000-8000-000000000002', 'ad300000-0000-4000-8000-000000000001', true);
INSERT INTO public.league_players (league_id, player_id) VALUES
  ('ad200000-0000-4000-8000-000000000001', 'ad400000-0000-4000-8000-000000000001'),
  ('ad200000-0000-4000-8000-000000000002', 'ad400000-0000-4000-8000-000000000001'),
  ('ad200000-0000-4000-8000-000000000001', 'ad400000-0000-4000-8000-000000000002'),
  ('ad200000-0000-4000-8000-000000000001', 'ad400000-0000-4000-8000-000000000003');

-- ── Another league's team ───────────────────────────────────────────────────
SELECT throws_ok(
  $$ SELECT public.fn_release_player('ad200000-0000-4000-8000-000000000001', 'ad400000-0000-4000-8000-000000000001',
       NULL, NULL, 'ad100000-0000-4000-8000-000000000001') $$,
  'P0001', 'PLAYS_IN_OTHER_LEAGUE', 'a league admin cannot release a player off another league''s team');
SELECT throws_ok(
  $$ SELECT public.fn_transfer_player('ad200000-0000-4000-8000-000000000001', 'ad400000-0000-4000-8000-000000000001',
       'ad300000-0000-4000-8000-000000000001', NULL, NULL, NULL, false, 'ad100000-0000-4000-8000-000000000001') $$,
  'P0001', 'PLAYS_IN_OTHER_LEAGUE', 'a league admin cannot trade a player off another league''s team');
SELECT is(
  (SELECT p.team_id::text
          || '/' || (SELECT count(*) FROM public.player_team_memberships m WHERE m.player_id = p.id AND m.is_active)
          || '/' || (SELECT count(*) FROM public.player_transfers t WHERE t.player_id = p.id)
     FROM public.players p WHERE p.id = 'ad400000-0000-4000-8000-000000000001'),
  'ad300000-0000-4000-8000-000000000003/1/0',
  'the refused player keeps his team spot and nothing is logged');

-- ── This league's own teams ─────────────────────────────────────────────────
SELECT results_eq(
  $$ SELECT from_team_id, to_team_id, transfer_type::text
       FROM public.fn_transfer_player('ad200000-0000-4000-8000-000000000001', 'ad400000-0000-4000-8000-000000000002',
         'ad300000-0000-4000-8000-000000000002', NULL, NULL, NULL, false, 'ad100000-0000-4000-8000-000000000001') $$,
  $$ VALUES ('ad300000-0000-4000-8000-000000000001'::uuid, 'ad300000-0000-4000-8000-000000000002'::uuid, 'trade'::text) $$,
  'a trade between the league''s own teams still works');
SELECT is(
  (SELECT team_id FROM public.players WHERE id = 'ad400000-0000-4000-8000-000000000002'),
  'ad300000-0000-4000-8000-000000000002'::uuid, 'the traded player is on the new team');
SELECT results_eq(
  $$ SELECT from_team_id, transfer_type::text
       FROM public.fn_release_player('ad200000-0000-4000-8000-000000000001', 'ad400000-0000-4000-8000-000000000002',
         NULL, NULL, 'ad100000-0000-4000-8000-000000000001') $$,
  $$ VALUES ('ad300000-0000-4000-8000-000000000002'::uuid, 'release'::text) $$,
  'releasing a player off the league''s own team still works');
SELECT is(
  (SELECT team_id FROM public.players WHERE id = 'ad400000-0000-4000-8000-000000000002'),
  NULL::uuid, 'the released player is a free agent');

-- ── A free agent ────────────────────────────────────────────────────────────
SELECT results_eq(
  $$ SELECT from_team_id, to_team_id, transfer_type::text
       FROM public.fn_transfer_player('ad200000-0000-4000-8000-000000000001', 'ad400000-0000-4000-8000-000000000003',
         'ad300000-0000-4000-8000-000000000001', NULL, NULL, NULL, false, 'ad100000-0000-4000-8000-000000000001') $$,
  $$ VALUES (NULL::uuid, 'ad300000-0000-4000-8000-000000000001'::uuid, 'initial_assignment'::text) $$,
  'assigning a free agent still works');
SELECT is(
  (SELECT team_id FROM public.players WHERE id = 'ad400000-0000-4000-8000-000000000003'),
  'ad300000-0000-4000-8000-000000000001'::uuid, 'the free agent is on the team');

SELECT * FROM finish();
ROLLBACK;
