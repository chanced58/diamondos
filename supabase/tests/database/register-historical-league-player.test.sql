BEGIN;
SELECT plan(21);

-- Users: 1 league admin, 2 league manager.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('e1000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'register-history-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 2) AS n
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.leagues (id, name, slug, created_by, setup_completed_at) VALUES
  ('e2000000-0000-4000-8000-000000000001', 'Register League', 'register-history-league-test', 'e1000000-0000-4000-8000-000000000001', now()),
  ('e2000000-0000-4000-8000-000000000002', 'Elsewhere League', 'register-history-other-test', 'e1000000-0000-4000-8000-000000000001', now());

INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'league_admin'),
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002', 'league_manager');

INSERT INTO public.teams (id, name, created_by) VALUES
  ('e3000000-0000-4000-8000-000000000001', 'Register Hawks', 'e1000000-0000-4000-8000-000000000001'),
  ('e3000000-0000-4000-8000-000000000002', 'Elsewhere Eagles', 'e1000000-0000-4000-8000-000000000001');

INSERT INTO public.league_members (league_id, team_id) VALUES
  ('e2000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001'),
  ('e2000000-0000-4000-8000-000000000002', 'e3000000-0000-4000-8000-000000000002');

-- P and S: imported former players (inactive, no team). G: guest-only with a stat row.
-- Q: no stat row. R: imported but on an active roster. M: combined into R.
-- T: imported here and registered as a free agent in another league.
INSERT INTO public.players (id, team_id, first_name, last_name, jersey_number, primary_position, is_active, is_guest_only) VALUES
  ('e4000000-0000-4000-8000-000000000001', NULL, 'Pat', 'Imported', 4, NULL, false, false),
  ('e4000000-0000-4000-8000-000000000002', NULL, 'Gus', 'Guest', NULL, NULL, true, true),
  ('e4000000-0000-4000-8000-000000000003', NULL, 'Quinn', 'Nobody', NULL, NULL, true, false),
  ('e4000000-0000-4000-8000-000000000004', 'e3000000-0000-4000-8000-000000000001', 'Rosa', 'Roster', 8, NULL, true, false),
  ('e4000000-0000-4000-8000-000000000005', NULL, 'Sam', 'Spare', 21, 'catcher', false, false),
  ('e4000000-0000-4000-8000-000000000006', NULL, 'Mo', 'Merged', NULL, NULL, false, false),
  ('e4000000-0000-4000-8000-000000000007', NULL, 'Tia', 'Traveler', 5, NULL, true, false);
INSERT INTO public.player_team_memberships (player_id, team_id, jersey_number, is_active) VALUES
  ('e4000000-0000-4000-8000-000000000004', 'e3000000-0000-4000-8000-000000000001', 8, true);

INSERT INTO public.opponent_teams (id, team_id, league_id, name, is_historical)
VALUES ('e5000000-0000-4000-8000-000000000001', NULL, 'e2000000-0000-4000-8000-000000000001', 'Old Comets', true);

INSERT INTO public.import_batches (id, league_id, source_platform, file_name, status, created_by)
VALUES ('e6000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001', 'home_team',
        'history.csv', 'completed', 'e1000000-0000-4000-8000-000000000001');

INSERT INTO public.historical_player_game_stats
  (batch_id, league_id, opponent_team_id, player_id, player_name, season_year, is_season_summary, games_played)
SELECT 'e6000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001',
       'e5000000-0000-4000-8000-000000000001', id, first_name || ' ' || last_name, 2025, true, 10
FROM public.players
WHERE id IN ('e4000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000002',
             'e4000000-0000-4000-8000-000000000004', 'e4000000-0000-4000-8000-000000000005',
             'e4000000-0000-4000-8000-000000000006', 'e4000000-0000-4000-8000-000000000007');

INSERT INTO public.league_players (league_id, player_id)
VALUES ('e2000000-0000-4000-8000-000000000002', 'e4000000-0000-4000-8000-000000000007');

-- M was combined into R for every season.
INSERT INTO public.league_player_merges (league_id, source_player_id, target_player_id, seasons, created_by)
VALUES ('e2000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000006',
        'e4000000-0000-4000-8000-000000000004', NULL, 'e1000000-0000-4000-8000-000000000001');

-- ── Refusals ────────────────────────────────────────────────────────────────
SELECT throws_ok(
  $$ SELECT public.fn_register_historical_league_player('e2000000-0000-4000-8000-000000000001',
       'e4000000-0000-4000-8000-000000000001', NULL, NULL, NULL, NULL, 'e1000000-0000-4000-8000-000000000002') $$,
  '42501', 'FORBIDDEN', 'a league manager cannot register players');

SELECT throws_ok(
  $$ SELECT public.fn_register_historical_league_player('e2000000-0000-4000-8000-000000000001',
       'e4000000-0000-4000-8000-000000000003', NULL, NULL, NULL, NULL, 'e1000000-0000-4000-8000-000000000001') $$,
  'P0002', 'NOT_IN_LEAGUE_HISTORY', 'a player with no imported line in the league is refused');

SELECT throws_ok(
  $$ SELECT public.fn_register_historical_league_player('e2000000-0000-4000-8000-000000000001',
       'e4000000-0000-4000-8000-000000000002', NULL, NULL, NULL, NULL, 'e1000000-0000-4000-8000-000000000001') $$,
  'P0002', 'NOT_IN_LEAGUE_HISTORY', 'a guest-only identity is refused');

SELECT throws_ok(
  $$ SELECT public.fn_register_historical_league_player('e2000000-0000-4000-8000-000000000001',
       'e4000000-0000-4000-8000-000000000001', NULL, NULL, NULL, 'e3000000-0000-4000-8000-000000000002',
       'e1000000-0000-4000-8000-000000000001') $$,
  'P0002', 'TEAM_NOT_IN_LEAGUE', 'a team of another league is refused');

SELECT throws_ok(
  $$ SELECT public.fn_register_historical_league_player('e2000000-0000-4000-8000-000000000001',
       'e4000000-0000-4000-8000-000000000004', NULL, NULL, NULL, NULL, 'e1000000-0000-4000-8000-000000000001') $$,
  'P0001', 'ALREADY_ON_TEAM', 'a player on an active roster is refused');

SELECT throws_ok(
  $$ SELECT public.fn_register_historical_league_player('e2000000-0000-4000-8000-000000000001',
       'e4000000-0000-4000-8000-000000000006', NULL, NULL, NULL, NULL, 'e1000000-0000-4000-8000-000000000001') $$,
  'P0001', 'MERGED_INTO_PLAYER', 'a record combined into another player for all seasons is refused');

SELECT throws_ok(
  $$ SELECT public.fn_register_historical_league_player('e2000000-0000-4000-8000-000000000001',
       'e4000000-0000-4000-8000-000000000007', '2009-01-01', 30::smallint, NULL, NULL,
       'e1000000-0000-4000-8000-000000000001') $$,
  'P0001', 'REGISTERED_IN_OTHER_LEAGUE', 'a player registered in another league is refused');

SELECT results_eq(
  $$ SELECT jersey_number::int, date_of_birth FROM public.players WHERE id = 'e4000000-0000-4000-8000-000000000007' $$,
  $$ VALUES (5, NULL::date) $$,
  'the other league''s player record is left as it was');

-- ── Registering on a team ───────────────────────────────────────────────────
SELECT results_eq(
  $$ SELECT is_active, team_id, jersey_number::int
       FROM public.fn_register_historical_league_player('e2000000-0000-4000-8000-000000000001',
         'e4000000-0000-4000-8000-000000000001', '2010-05-01', 12::smallint, 'shortstop',
         'e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001') $$,
  $$ VALUES (true, 'e3000000-0000-4000-8000-000000000001'::uuid, 12) $$,
  'the imported record is activated on the team with the given jersey');

SELECT results_eq(
  $$ SELECT date_of_birth, primary_position::text, first_name FROM public.players
      WHERE id = 'e4000000-0000-4000-8000-000000000001' $$,
  $$ VALUES ('2010-05-01'::date, 'shortstop'::text, 'Pat'::text) $$,
  'the given details are saved and the name is kept');

SELECT is(
  (SELECT registered_by FROM public.league_players
    WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND player_id = 'e4000000-0000-4000-8000-000000000001'),
  'e1000000-0000-4000-8000-000000000001'::uuid,
  'the player is registered in the league by the admin');

SELECT is(
  (SELECT jersey_number::int FROM public.player_team_memberships
    WHERE player_id = 'e4000000-0000-4000-8000-000000000001' AND team_id = 'e3000000-0000-4000-8000-000000000001' AND is_active),
  12,
  'an active membership is written with the jersey');

SELECT is(
  (SELECT count(*)::int FROM public.player_transfers
    WHERE player_id = 'e4000000-0000-4000-8000-000000000001' AND transfer_type = 'initial_assignment'
      AND league_id = 'e2000000-0000-4000-8000-000000000001' AND to_team_id = 'e3000000-0000-4000-8000-000000000001'),
  1,
  'an initial assignment is logged');

SELECT throws_ok(
  $$ SELECT public.fn_register_historical_league_player('e2000000-0000-4000-8000-000000000001',
       'e4000000-0000-4000-8000-000000000001', NULL, NULL, NULL, NULL, 'e1000000-0000-4000-8000-000000000001') $$,
  'P0001', 'ALREADY_IN_LEAGUE', 'registering the same player twice is refused');

-- ── Registering as a free agent ─────────────────────────────────────────────
SELECT results_eq(
  $$ SELECT is_active, team_id, jersey_number::int, primary_position::text
       FROM public.fn_register_historical_league_player('e2000000-0000-4000-8000-000000000001',
         'e4000000-0000-4000-8000-000000000005', NULL, NULL, NULL, NULL, 'e1000000-0000-4000-8000-000000000001') $$,
  $$ VALUES (true, NULL::uuid, NULL::int, 'catcher'::text) $$,
  'a blank jersey means none (the form shows the record''s), and a blank position keeps the record''s');

SELECT is(
  (SELECT count(*)::int FROM public.player_team_memberships WHERE player_id = 'e4000000-0000-4000-8000-000000000005'),
  0,
  'a free agent gets no membership');

SELECT is(
  (SELECT count(*)::int FROM public.player_transfers WHERE player_id = 'e4000000-0000-4000-8000-000000000005'),
  0,
  'a free agent gets no transfer');

SELECT ok(
  EXISTS (SELECT 1 FROM public.league_players
           WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND player_id = 'e4000000-0000-4000-8000-000000000005'),
  'the free agent is registered in the league');

UPDATE public.league_player_merges SET undone_at = now()
 WHERE source_player_id = 'e4000000-0000-4000-8000-000000000006';
SELECT lives_ok(
  $$ SELECT public.fn_register_historical_league_player('e2000000-0000-4000-8000-000000000001',
       'e4000000-0000-4000-8000-000000000006', NULL, NULL, NULL, NULL, 'e1000000-0000-4000-8000-000000000001') $$,
  'an undone combine no longer blocks registering');

-- ── Privileges ──────────────────────────────────────────────────────────────
SELECT ok(
  NOT has_function_privilege('authenticated',
    'public.fn_register_historical_league_player(uuid, uuid, date, smallint, public.player_position, uuid, uuid)', 'execute'),
  'signed-in clients cannot call it');

SELECT ok(
  has_function_privilege('service_role',
    'public.fn_register_historical_league_player(uuid, uuid, date, smallint, public.player_position, uuid, uuid)', 'execute'),
  'the service role can call it');

SELECT * FROM finish();
ROLLBACK;
