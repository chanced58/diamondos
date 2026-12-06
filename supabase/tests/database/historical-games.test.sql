BEGIN;
SELECT plan(17);

-- Users: 1 league admin of L, 2 league manager of L.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('e7100000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'history-games-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 2) AS n
ON CONFLICT (id) DO NOTHING;

-- League L (set up) with teams T1 and T2 and historical team H; league L2 with team T3.
INSERT INTO public.leagues (id, name, slug, created_by, setup_completed_at) VALUES
  ('e7200000-0000-4000-8000-000000000001', 'Games League', 'history-games-league-test', 'e7100000-0000-4000-8000-000000000001', now()),
  ('e7200000-0000-4000-8000-000000000002', 'Other Games League', 'history-games-other-test', 'e7100000-0000-4000-8000-000000000001', now());

INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('e7200000-0000-4000-8000-000000000001', 'e7100000-0000-4000-8000-000000000001', 'league_admin'),
  ('e7200000-0000-4000-8000-000000000001', 'e7100000-0000-4000-8000-000000000002', 'league_manager');

INSERT INTO public.teams (id, name, created_by) VALUES
  ('e7300000-0000-4000-8000-000000000001', 'Isotopes', 'e7100000-0000-4000-8000-000000000001'),
  ('e7300000-0000-4000-8000-000000000002', 'Athletics', 'e7100000-0000-4000-8000-000000000001'),
  ('e7300000-0000-4000-8000-000000000003', 'Elsewhere', 'e7100000-0000-4000-8000-000000000001');

INSERT INTO public.league_members (league_id, team_id) VALUES
  ('e7200000-0000-4000-8000-000000000001', 'e7300000-0000-4000-8000-000000000001'),
  ('e7200000-0000-4000-8000-000000000001', 'e7300000-0000-4000-8000-000000000002'),
  ('e7200000-0000-4000-8000-000000000002', 'e7300000-0000-4000-8000-000000000003');

INSERT INTO public.opponent_teams (id, team_id, league_id, name, is_historical)
VALUES ('e7400000-0000-4000-8000-000000000001', NULL, 'e7200000-0000-4000-8000-000000000001', 'Old Brewers', true);

-- One file name per batch: (league, platform, file name, created_at) is unique,
-- and created_at is the same for every row of this transaction.
INSERT INTO public.import_batches (id, league_id, source_platform, file_name, status, created_by)
SELECT ('e7600000-0000-4000-8000-00000000000' || n)::uuid, 'e7200000-0000-4000-8000-000000000001', 'home_team',
       'scores-' || n || '.csv', 'previewed', 'e7100000-0000-4000-8000-000000000001'
FROM generate_series(1, 8) AS n;

-- One game row: home and away as jsonb objects of the commit keys.
CREATE FUNCTION pg_temp.game(p_id text, p_home jsonb, p_away jsonb, p_extra jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object(
    'externalGameId', 'scores.csv#' || p_id, 'seasonYear', 2009, 'seasonLabel', 'Summer 2009',
    'gameDate', '2009-08-12', 'gameTime', '19:00', 'location', 'Storey Park', 'round', 'Playoffs',
    'isPlayoff', true, 'isForfeit', false, 'outcome', 'home',
    'homeSourceLabel', 'Isotopes', 'homeRuns', 10, 'homeHits', 12, 'homeErrors', 1,
    'awaySourceLabel', 'Athletics', 'awayRuns', 9, 'awayHits', 14, 'awayErrors', 7
  ) || p_home || p_away || p_extra
$$;

CREATE FUNCTION pg_temp.commit_games(p_batch text, p_games jsonb, p_actor uuid DEFAULT 'e7100000-0000-4000-8000-000000000001')
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.fn_commit_historical_import(('e7600000-0000-4000-8000-00000000000' || p_batch)::uuid, p_actor,
    '[]'::jsonb, '[]'::jsonb, '{"categories": ["game_scores"]}'::jsonb, p_games)
$$;

-- ── A clean commit ───────────────────────────────────────────────────────────
SELECT is(
  pg_temp.commit_games('1', jsonb_build_array(
    pg_temp.game('1', '{"homeTeamId": "e7300000-0000-4000-8000-000000000001"}', '{"awayTeamId": "e7300000-0000-4000-8000-000000000002"}'),
    pg_temp.game('2', '{"homeTeamId": "e7300000-0000-4000-8000-000000000002"}', '{"awayOpponentTeamId": "e7400000-0000-4000-8000-000000000001"}',
      '{"outcome": "away", "homeRuns": null, "awayRuns": null, "isForfeit": true}'))) -> 'games',
  '2'::jsonb,
  'commit writes one row per game');

SELECT is((SELECT count(*)::int FROM public.historical_games WHERE batch_id = 'e7600000-0000-4000-8000-000000000001'), 2,
  'both games are stored');

SELECT results_eq(
  $$ SELECT status::text, 'game_scores' = ANY(confirmed_categories::text[]), counts->>'games'
       FROM public.import_batches WHERE id = 'e7600000-0000-4000-8000-000000000001' $$,
  $$ VALUES ('completed'::text, true, '2'::text) $$,
  'the batch is completed with game_scores and its game count');

SELECT results_eq(
  $$ SELECT game_time, home_runs::int, away_runs::int, home_source_label, is_playoff
       FROM public.historical_games WHERE external_game_id = 'scores.csv#1' $$,
  $$ VALUES ('19:00'::time, 10, 9, 'Isotopes'::text, true) $$,
  'the game keeps its time, runs and source names');

-- ── Refusals ─────────────────────────────────────────────────────────────────
SELECT throws_ok(
  $$ SELECT pg_temp.commit_games('2', jsonb_build_array(
       pg_temp.game('1', '{"homeTeamId": "e7300000-0000-4000-8000-000000000001"}', '{"awayTeamId": "e7300000-0000-4000-8000-000000000001"}'))) $$,
  '23514', NULL, 'a game against the same team on both sides is refused');

SELECT throws_ok(
  $$ SELECT pg_temp.commit_games('2', jsonb_build_array(
       pg_temp.game('1', '{"homeTeamId": "e7300000-0000-4000-8000-000000000001"}', '{"awayTeamId": "e7300000-0000-4000-8000-000000000002"}',
         '{"isForfeit": true}'))) $$,
  '23514', NULL, 'a forfeit with runs is refused');

SELECT throws_ok(
  $$ SELECT pg_temp.commit_games('2', jsonb_build_array(
       pg_temp.game('1', '{"homeTeamId": "e7300000-0000-4000-8000-000000000001"}', '{"awayTeamId": "e7300000-0000-4000-8000-000000000002"}',
         '{"isForfeit": true, "outcome": "tie", "homeRuns": null, "awayRuns": null}'))) $$,
  '23514', NULL, 'a forfeit tie is refused');

SELECT throws_ok(
  $$ SELECT pg_temp.commit_games('2', jsonb_build_array(
       pg_temp.game('1', '{"homeTeamId": "e7300000-0000-4000-8000-000000000001"}', '{"awayTeamId": "e7300000-0000-4000-8000-000000000002"}'),
       pg_temp.game('1', '{"homeTeamId": "e7300000-0000-4000-8000-000000000002"}', '{"awayTeamId": "e7300000-0000-4000-8000-000000000001"}'))) $$,
  '23505', NULL, 'a duplicate game id fails the whole commit');

SELECT results_eq(
  $$ SELECT (SELECT count(*)::int FROM public.historical_games WHERE batch_id = 'e7600000-0000-4000-8000-000000000002'),
            (SELECT status::text FROM public.import_batches WHERE id = 'e7600000-0000-4000-8000-000000000002') $$,
  $$ VALUES (0, 'previewed'::text) $$,
  'a refused commit leaves no games and the batch as it was');

SELECT throws_ok(
  $$ SELECT pg_temp.commit_games('2', jsonb_build_array(
       pg_temp.game('1', '{"homeTeamId": "e7300000-0000-4000-8000-000000000001"}', '{"awayTeamId": "e7300000-0000-4000-8000-000000000003"}'))) $$,
  '22023', NULL, 'a team outside the league is refused');

SELECT throws_ok(
  $$ SELECT pg_temp.commit_games('2', jsonb_build_array(
       pg_temp.game('1', '{"homeTeamId": "e7300000-0000-4000-8000-000000000001"}', '{}'))) $$,
  '22023', 'TEAM_NOT_MAPPED', 'a game with an unmapped side is refused');

SELECT throws_ok(
  $$ SELECT pg_temp.commit_games('2', jsonb_build_array(
       pg_temp.game('1', '{"homeTeamId": "e7300000-0000-4000-8000-000000000001"}', '{"awayTeamId": "e7300000-0000-4000-8000-000000000002"}')),
       'e7100000-0000-4000-8000-000000000002') $$,
  '42501', 'FORBIDDEN', 'a league manager may not commit');

SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_games('e7600000-0000-4000-8000-000000000002',
       'e7100000-0000-4000-8000-000000000002', '[]'::jsonb) $$,
  '42501', 'FORBIDDEN', 'a league manager may not write games directly either');

-- ── Undo ─────────────────────────────────────────────────────────────────────
SELECT lives_ok(
  $$ SELECT public.fn_rollback_import_batch('e7600000-0000-4000-8000-000000000001', 'e7100000-0000-4000-8000-000000000001') $$,
  'the league admin undoes the import');

SELECT results_eq(
  $$ SELECT (SELECT count(*)::int FROM public.historical_games WHERE batch_id = 'e7600000-0000-4000-8000-000000000001'),
            (SELECT status::text FROM public.import_batches WHERE id = 'e7600000-0000-4000-8000-000000000001') $$,
  $$ VALUES (0, 'rolled_back'::text) $$,
  'undo removes the games');

-- ── Older callers ────────────────────────────────────────────────────────────
SELECT is(
  public.fn_commit_historical_import('e7600000-0000-4000-8000-000000000003', 'e7100000-0000-4000-8000-000000000001',
    '[]'::jsonb, '[]'::jsonb, '{}'::jsonb) -> 'games',
  '0'::jsonb,
  'the old five-argument call still works');

SELECT ok(
  NOT has_function_privilege('authenticated',
    'public.fn_commit_historical_games(uuid, uuid, jsonb)', 'execute'),
  'signed-in users cannot call the games writer');

SELECT * FROM finish();
ROLLBACK;
