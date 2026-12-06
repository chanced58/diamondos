BEGIN;
SELECT plan(47);

-- Users: 1 league admin of L, 2 platform admin (no league seat), 3 outsider,
-- 4 league manager of L.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('d1000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'history-import-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 4) AS n
ON CONFLICT (id) DO NOTHING;

UPDATE public.user_profiles SET is_platform_admin = true
WHERE id = 'd1000000-0000-4000-8000-000000000002';

-- League L with team T; league L2 with team T2 and a player P2 in L2 only.
-- L and L2 have finished setup; L3 has not.
INSERT INTO public.leagues (id, name, slug, created_by, setup_completed_at) VALUES
  ('d2000000-0000-4000-8000-000000000001', 'History League', 'history-league-test', 'd1000000-0000-4000-8000-000000000001', now()),
  ('d2000000-0000-4000-8000-000000000002', 'Other League', 'history-other-league-test', 'd1000000-0000-4000-8000-000000000001', now()),
  ('d2000000-0000-4000-8000-000000000003', 'Unready League', 'history-unready-league-test', 'd1000000-0000-4000-8000-000000000001', NULL);

INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'league_admin'),
  ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000004', 'league_manager');

INSERT INTO public.teams (id, name, created_by) VALUES
  ('d3000000-0000-4000-8000-000000000001', 'History Team', 'd1000000-0000-4000-8000-000000000001'),
  ('d3000000-0000-4000-8000-000000000002', 'Other Team', 'd1000000-0000-4000-8000-000000000001');

INSERT INTO public.league_members (league_id, team_id) VALUES
  ('d2000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001'),
  ('d2000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-000000000002');

INSERT INTO public.players (id, team_id, first_name, last_name) VALUES
  ('d4000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', 'Ada', 'Lovelace'),
  ('d4000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-000000000002', 'Alan', 'Turing');

INSERT INTO public.league_players (league_id, player_id) VALUES
  ('d2000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001'),
  ('d2000000-0000-4000-8000-000000000002', 'd4000000-0000-4000-8000-000000000002');

-- A historical team of L2 (not usable by L).
INSERT INTO public.opponent_teams (id, team_id, league_id, name, is_historical)
VALUES ('d5000000-0000-4000-8000-000000000002', NULL, 'd2000000-0000-4000-8000-000000000002', 'Old Other', true);

INSERT INTO public.import_batches (id, league_id, source_platform, file_name, status, created_by)
VALUES ('d6000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'home_team',
        'batting.csv, pitching.csv', 'previewed', 'd1000000-0000-4000-8000-000000000002');

-- ── can_manage_league_import ────────────────────────────────────────────────
SELECT ok(public.can_manage_league_import('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001'),
          'a league admin may import for the league');
SELECT ok(public.can_manage_league_import('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002'),
          'a platform admin with no league seat may import');
SELECT ok(NOT public.can_manage_league_import('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000003'),
          'an outsider may not import');
SELECT ok(NOT public.can_manage_league_import('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000004'),
          'a league manager may not import');
SELECT ok(NOT public.can_manage_league_import('d2000000-0000-4000-8000-000000000001', NULL),
          'no user may not import');

-- ── Historical team created by a platform admin ──────────────────────────────
SELECT lives_ok(
  $$ SELECT public.fn_create_historical_opponent_team('d2000000-0000-4000-8000-000000000001', 'Comets', NULL,
       'd1000000-0000-4000-8000-000000000002') $$,
  'a platform admin creates a historical team');
SELECT throws_ok(
  $$ SELECT public.fn_create_historical_opponent_team('d2000000-0000-4000-8000-000000000001', 'Rockets', NULL,
       'd1000000-0000-4000-8000-000000000003') $$,
  '42501', 'FORBIDDEN', 'an outsider cannot create a historical team');

-- ── Player stats ─────────────────────────────────────────────────────────────
CREATE FUNCTION pg_temp.stat_rows(p_team jsonb, p_player uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array(
    p_team || jsonb_build_object(
      'externalPlayerId', 'syn:ada lovelace@comets', 'playerId', p_player,
      'playerName', 'Ada Lovelace', 'jerseyNumber', 5, 'sourceTeam', 'Comets',
      'seasonYear', 2009, 'seasonLabel', 'Summer 2009', 'isSeasonSummary', true, 'gamesPlayed', 17,
      'batting', jsonb_build_object('pa', 74, 'ab', 45, 'h', 20, 'sb', 2, 'cs', 1),
      'pitching', jsonb_build_object('g', 3, 'gs', 3, 'w', 1, 'l', 2, 'ipOuts', 19, 'bf', 33,
                                     'h', 6, 'hr', 1, 'ibb', 0, 'sv', 0, 'svo', 0, 'cg', 0)),
    p_team || jsonb_build_object(
      'externalPlayerId', 'syn:zed@comets', 'playerName', 'Zed', 'sourceTeam', 'Comets',
      'seasonYear', 2009, 'isSeasonSummary', true, 'gamesPlayed', 2,
      'batting', jsonb_build_object('ab', 9, 'h', 2)));
$$;

SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000001',
       'd1000000-0000-4000-8000-000000000003',
       pg_temp.stat_rows(jsonb_build_object('teamId', 'd3000000-0000-4000-8000-000000000001'))) $$,
  '42501', 'FORBIDDEN', 'an outsider cannot commit stats');

SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000001',
       'd1000000-0000-4000-8000-000000000002',
       pg_temp.stat_rows(jsonb_build_object('teamId', 'd3000000-0000-4000-8000-000000000002'))) $$,
  '22023', 'TEAM_NOT_IN_LEAGUE:d3000000-0000-4000-8000-000000000002',
  'stats cannot land on another league''s team');

SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000001',
       'd1000000-0000-4000-8000-000000000002',
       pg_temp.stat_rows(jsonb_build_object('opponentTeamId', 'd5000000-0000-4000-8000-000000000002'))) $$,
  '22023', 'TEAM_NOT_IN_LEAGUE:d5000000-0000-4000-8000-000000000002',
  'stats cannot land on another league''s historical team');

SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000001',
       'd1000000-0000-4000-8000-000000000002', pg_temp.stat_rows('{}'::jsonb)) $$,
  '22023', 'TEAM_NOT_MAPPED', 'every row needs a team');

SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000001',
       'd1000000-0000-4000-8000-000000000002',
       pg_temp.stat_rows(jsonb_build_object('teamId', 'd3000000-0000-4000-8000-000000000001'),
                         'd4000000-0000-4000-8000-000000000002')) $$,
  '22023', 'PLAYER_NOT_IN_LEAGUE:d4000000-0000-4000-8000-000000000002',
  'stats cannot be matched to another league''s player');

SELECT is(
  public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000001',
    'd1000000-0000-4000-8000-000000000002',
    pg_temp.stat_rows(jsonb_build_object('opponentTeamId',
      (SELECT id FROM public.opponent_teams WHERE league_id = 'd2000000-0000-4000-8000-000000000001' AND name = 'Comets')),
      'd4000000-0000-4000-8000-000000000001')),
  '{"inserted": 2, "skipped": 0, "total": 2, "linked": 1, "created": 0}'::jsonb,
  'a platform admin commits a merged batting and pitching season line');

SELECT results_eq(
  $$ SELECT player_id, source_team_label, games_played, bat_sb, bat_cs, pit_g, pit_gs, pit_w, pit_l,
            pit_ip_outs, pit_bf, pit_hr
       FROM public.historical_player_game_stats
      WHERE batch_id = 'd6000000-0000-4000-8000-000000000001' AND external_player_id = 'syn:ada lovelace@comets' $$,
  $$ VALUES ('d4000000-0000-4000-8000-000000000001'::uuid, 'Comets'::text, 17::smallint, 2::smallint, 1::smallint,
             3::smallint, 3::smallint, 1::smallint, 2::smallint, 19::smallint, 33::smallint, 1::smallint) $$,
  'the new batting and pitching columns are stored with the matched player');

SELECT results_eq(
  $$ SELECT player_id, player_name FROM public.historical_player_game_stats
      WHERE batch_id = 'd6000000-0000-4000-8000-000000000001' AND external_player_id = 'syn:zed@comets' $$,
  $$ VALUES (NULL::uuid, 'Zed'::text) $$,
  'a history-only player is stored under the source name with no player record');

SELECT is(
  (SELECT player_id FROM public.player_external_ids
    WHERE service = 'home_team:d2000000-0000-4000-8000-000000000001' AND external_id = 'syn:ada lovelace@comets'),
  'd4000000-0000-4000-8000-000000000001'::uuid,
  'the match is remembered for the next import');

-- Re-committing as history only replaces the rows and leaves the earlier link alone.
SELECT is(
  public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000001',
    'd1000000-0000-4000-8000-000000000001',
    pg_temp.stat_rows(jsonb_build_object('teamId', 'd3000000-0000-4000-8000-000000000001'))),
  '{"inserted": 2, "skipped": 0, "total": 2, "linked": 0, "created": 0}'::jsonb,
  'a league admin re-commits the batch');

SELECT is(
  (SELECT count(*)::int FROM public.historical_player_game_stats
    WHERE batch_id = 'd6000000-0000-4000-8000-000000000001' AND player_id IS NULL),
  2,
  're-committing replaces the batch''s rows, now with no matched player');

-- ── One-transaction commit ──────────────────────────────────────────────────
INSERT INTO public.import_batches (id, league_id, source_platform, file_name, status, created_by) VALUES
  ('d6000000-0000-4000-8000-000000000002', 'd2000000-0000-4000-8000-000000000001', 'home_team',
   'season.csv', 'previewed', 'd1000000-0000-4000-8000-000000000002'),
  ('d6000000-0000-4000-8000-000000000003', 'd2000000-0000-4000-8000-000000000001', 'home_team',
   'broken.csv', 'previewed', 'd1000000-0000-4000-8000-000000000002');

SELECT is(
  public.fn_commit_historical_import('d6000000-0000-4000-8000-000000000002',
    'd1000000-0000-4000-8000-000000000002',
    pg_temp.stat_rows(jsonb_build_object('teamId', 'd3000000-0000-4000-8000-000000000001')),
    jsonb_build_array(jsonb_build_object('teamId', 'd3000000-0000-4000-8000-000000000001', 'teamName', 'Comets',
      'seasonYear', 2009, 'isSeasonSummary', true, 'gamesPlayed', 18, 'wins', 12, 'losses', 6)),
    jsonb_build_object('categories', jsonb_build_array('player_stats', 'team_stats'),
                       'counts', jsonb_build_object('players_matched', 0))),
  '{"playerLines": 2, "linkedLines": 0, "teamLines": 1, "playersCreated": 0, "games": 0}'::jsonb,
  'one call writes player and team stats');

SELECT results_eq(
  $$ SELECT status::text, confirmed_categories::text[], counts FROM public.import_batches
      WHERE id = 'd6000000-0000-4000-8000-000000000002' $$,
  $$ VALUES ('completed'::text, ARRAY['player_stats', 'team_stats']::text[],
             '{"players_matched": 0, "player_lines": 2, "team_lines": 1, "players_created": 0, "games": 0}'::jsonb) $$,
  'and marks the batch completed with its counts in the same transaction');

SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_import('d6000000-0000-4000-8000-000000000002',
       'd1000000-0000-4000-8000-000000000002', '[]'::jsonb, '[]'::jsonb, '{}'::jsonb) $$,
  '55000', 'BATCH_NOT_COMMITTABLE:completed', 'a completed batch cannot be committed again');

SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_import('d6000000-0000-4000-8000-000000000003',
       'd1000000-0000-4000-8000-000000000002',
       jsonb_build_array(jsonb_build_object(
         'externalPlayerId', 'syn:ada king@comets', 'playerId', 'd4000000-0000-4000-8000-000000000001',
         'playerName', 'Ada King', 'sourceTeam', 'Comets', 'teamId', 'd3000000-0000-4000-8000-000000000001',
         'seasonYear', 2009, 'isSeasonSummary', true, 'gamesPlayed', 4,
         'batting', jsonb_build_object('ab', 12, 'h', 4))),
       jsonb_build_array(jsonb_build_object('teamId', 'd3000000-0000-4000-8000-000000000002', 'teamName', 'Other',
         'seasonYear', 2009, 'isSeasonSummary', true)),
       '{}'::jsonb) $$,
  '22023', 'TEAM_NOT_IN_LEAGUE:d3000000-0000-4000-8000-000000000002',
  'a bad team row fails the whole commit');

SELECT is(
  (SELECT count(*)::int FROM public.historical_player_game_stats WHERE batch_id = 'd6000000-0000-4000-8000-000000000003'),
  0,
  'a failed commit leaves none of its player rows');

SELECT is(
  (SELECT status::text FROM public.import_batches WHERE id = 'd6000000-0000-4000-8000-000000000003'),
  'previewed',
  'and leaves the batch committable');

SELECT is(
  (SELECT count(*)::int FROM public.player_external_ids
    WHERE service = 'home_team:d2000000-0000-4000-8000-000000000001' AND external_id = 'syn:ada king@comets'),
  0,
  'and remembers none of its matches');

-- ── Players marked new ──────────────────────────────────────────────────────
INSERT INTO public.import_batches (id, league_id, source_platform, file_name, status, created_by) VALUES
  ('d6000000-0000-4000-8000-000000000005', 'd2000000-0000-4000-8000-000000000001', 'home_team',
   'new-players.csv', 'previewed', 'd1000000-0000-4000-8000-000000000002'),
  ('d6000000-0000-4000-8000-000000000006', 'd2000000-0000-4000-8000-000000000001', 'home_team',
   'new-players-again.csv', 'previewed', 'd1000000-0000-4000-8000-000000000002');

-- A player on no team and in no league, and one on team T's roster (added
-- singly, so not registered in the league).
INSERT INTO public.players (id, team_id, first_name, last_name) VALUES
  ('d4000000-0000-4000-8000-000000000003', NULL, 'Nobody', 'Known'),
  ('d4000000-0000-4000-8000-000000000004', 'd3000000-0000-4000-8000-000000000001', 'Rosa', 'Roster');
INSERT INTO public.player_team_memberships (player_id, team_id, is_active) VALUES
  ('d4000000-0000-4000-8000-000000000004', 'd3000000-0000-4000-8000-000000000001', true);

-- Two game lines for one new source player on team T.
CREATE FUNCTION pg_temp.new_rows(p_extra jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array(
    jsonb_build_object(
      'externalPlayerId', 'syn:grace hopper@comets', 'newPlayer', true, 'firstName', 'Grace', 'lastName', 'Hopper',
      'playerName', 'Grace Hopper', 'jerseyNumber', 9, 'sourceTeam', 'Comets',
      'teamId', 'd3000000-0000-4000-8000-000000000001', 'seasonYear', 2010, 'externalGameId', 'g1',
      'batting', jsonb_build_object('ab', 4, 'h', 2)) || p_extra,
    jsonb_build_object(
      'externalPlayerId', 'syn:grace hopper@comets', 'newPlayer', true, 'firstName', 'Grace', 'lastName', 'Hopper',
      'playerName', 'Grace Hopper', 'jerseyNumber', 9, 'sourceTeam', 'Comets',
      'teamId', 'd3000000-0000-4000-8000-000000000001', 'seasonYear', 2010, 'externalGameId', 'g2',
      'batting', jsonb_build_object('ab', 3, 'h', 1)) || p_extra);
$$;

SELECT is(
  (public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000005',
     'd1000000-0000-4000-8000-000000000002', pg_temp.new_rows()))->'created',
  '1'::jsonb,
  'a source player marked new on two lines gets one player');

SELECT results_eq(
  $$ SELECT team_id, is_active, jersey_number FROM public.players WHERE first_name = 'Grace' AND last_name = 'Hopper' $$,
  $$ VALUES (NULL::uuid, false, 9::smallint) $$,
  'the new player is inactive and on no team');

SELECT is(
  (SELECT count(*)::int FROM public.players p
    WHERE p.first_name = 'Grace' AND p.last_name = 'Hopper'
      AND (EXISTS (SELECT 1 FROM public.league_players lp WHERE lp.player_id = p.id)
        OR EXISTS (SELECT 1 FROM public.player_team_memberships m WHERE m.player_id = p.id))),
  0,
  'and is neither registered in the league nor a member of a team');

SELECT is(
  (SELECT player_id FROM public.player_external_ids
    WHERE service = 'home_team:d2000000-0000-4000-8000-000000000001' AND external_id = 'syn:grace hopper@comets'),
  (SELECT id FROM public.players WHERE first_name = 'Grace' AND last_name = 'Hopper'),
  'the new player is linked for the next import');

SELECT is(
  (SELECT count(*)::int FROM public.historical_player_game_stats
    WHERE batch_id = 'd6000000-0000-4000-8000-000000000005'
      AND player_id = (SELECT id FROM public.players WHERE first_name = 'Grace' AND last_name = 'Hopper')),
  2,
  'both stat lines carry the new player');

SELECT is(
  (public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000006',
     'd1000000-0000-4000-8000-000000000002', pg_temp.new_rows()))->'created',
  '1'::jsonb,
  'choosing (new) again for a linked source player makes a new player, as the admin asked');

SELECT results_eq(
  $$ SELECT (SELECT count(*)::int FROM public.players WHERE first_name = 'Grace' AND last_name = 'Hopper'),
            (SELECT player_id FROM public.player_external_ids
              WHERE service = 'home_team:d2000000-0000-4000-8000-000000000001'
                AND external_id = 'syn:grace hopper@comets')
              = (SELECT DISTINCT player_id FROM public.historical_player_game_stats
                  WHERE batch_id = 'd6000000-0000-4000-8000-000000000006'),
            (SELECT DISTINCT player_id FROM public.historical_player_game_stats
              WHERE batch_id = 'd6000000-0000-4000-8000-000000000005')
              <> (SELECT DISTINCT player_id FROM public.historical_player_game_stats
                  WHERE batch_id = 'd6000000-0000-4000-8000-000000000006') $$,
  $$ VALUES (2, true, true) $$,
  'the earlier import keeps its player, and the link now names the new one');

SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000006',
       'd1000000-0000-4000-8000-000000000002',
       pg_temp.stat_rows(jsonb_build_object('teamId', 'd3000000-0000-4000-8000-000000000001'),
                         'd4000000-0000-4000-8000-000000000003')) $$,
  '22023', 'PLAYER_NOT_IN_LEAGUE:d4000000-0000-4000-8000-000000000003',
  'a player neither in the league nor known to its imports is refused');

SELECT lives_ok(
  format($f$ SELECT public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000006',
       'd1000000-0000-4000-8000-000000000002',
       pg_temp.stat_rows(jsonb_build_object('teamId', 'd3000000-0000-4000-8000-000000000001'), %L::uuid)) $f$,
    (SELECT player_id FROM public.player_external_ids
      WHERE service = 'home_team:d2000000-0000-4000-8000-000000000001' AND external_id = 'syn:grace hopper@comets')),
  'a player known only to the league''s imports can be matched');

SELECT lives_ok(
  $$ SELECT public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000006',
       'd1000000-0000-4000-8000-000000000002',
       pg_temp.stat_rows(jsonb_build_object('teamId', 'd3000000-0000-4000-8000-000000000001'),
                         'd4000000-0000-4000-8000-000000000004')) $$,
  'a player on the roster of a team in the league can be matched, registered in it or not');

SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_player_stats('d6000000-0000-4000-8000-000000000006',
       'd1000000-0000-4000-8000-000000000002',
       pg_temp.new_rows(jsonb_build_object('externalPlayerId', ''))) $$,
  '22023', 'NEW_PLAYER_NEEDS_ID', 'a new player needs a source id');

-- New players through the combined commit: counts on success, nothing left on failure.
INSERT INTO public.import_batches (id, league_id, source_platform, file_name, status, created_by) VALUES
  ('d6000000-0000-4000-8000-000000000007', 'd2000000-0000-4000-8000-000000000001', 'home_team',
   'combined-new.csv', 'previewed', 'd1000000-0000-4000-8000-000000000002'),
  ('d6000000-0000-4000-8000-000000000008', 'd2000000-0000-4000-8000-000000000001', 'home_team',
   'combined-broken.csv', 'previewed', 'd1000000-0000-4000-8000-000000000002');

SELECT is(
  public.fn_commit_historical_import('d6000000-0000-4000-8000-000000000007',
    'd1000000-0000-4000-8000-000000000002',
    pg_temp.new_rows(jsonb_build_object('externalPlayerId', 'syn:hedy lamarr@comets',
      'firstName', 'Hedy', 'lastName', 'Lamarr', 'playerName', 'Hedy Lamarr')),
    '[]'::jsonb, '{}'::jsonb)->'playersCreated',
  '1'::jsonb,
  'the combined commit reports the players it created');

SELECT is(
  (SELECT counts->'players_created' FROM public.import_batches WHERE id = 'd6000000-0000-4000-8000-000000000007'),
  '1'::jsonb,
  'and records them in the batch counts');

SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_import('d6000000-0000-4000-8000-000000000008',
       'd1000000-0000-4000-8000-000000000002',
       pg_temp.new_rows(jsonb_build_object('externalPlayerId', 'syn:ida wells@comets',
         'firstName', 'Ida', 'lastName', 'Wells', 'playerName', 'Ida Wells')),
       jsonb_build_array(jsonb_build_object('teamId', 'd3000000-0000-4000-8000-000000000002', 'teamName', 'Other',
         'seasonYear', 2009, 'isSeasonSummary', true)),
       '{}'::jsonb) $$,
  '22023', 'TEAM_NOT_IN_LEAGUE:d3000000-0000-4000-8000-000000000002',
  'a bad team row after a new player fails the whole commit');

SELECT results_eq(
  $$ SELECT (SELECT count(*)::int FROM public.players WHERE first_name = 'Ida' AND last_name = 'Wells'),
            (SELECT count(*)::int FROM public.player_external_ids WHERE external_id = 'syn:ida wells@comets'),
            (SELECT count(*)::int FROM public.historical_player_game_stats
              WHERE batch_id = 'd6000000-0000-4000-8000-000000000008'),
            (SELECT status::text FROM public.import_batches WHERE id = 'd6000000-0000-4000-8000-000000000008') $$,
  $$ VALUES (0, 0, 0, 'previewed'::text) $$,
  'and leaves no new player, link or stat row, with the batch still committable');

-- ── Only a league that has finished setup takes history ─────────────────────
SELECT throws_ok(
  $$ INSERT INTO public.import_batches (league_id, source_platform, file_name, created_by)
     VALUES ('d2000000-0000-4000-8000-000000000003', 'home_team', 'early.csv', 'd1000000-0000-4000-8000-000000000002') $$,
  '55000', 'LEAGUE_NOT_SET_UP', 'no import batch for a league that has not finished setup');

INSERT INTO public.import_batches (id, league_id, source_platform, file_name, status, created_by)
VALUES ('d6000000-0000-4000-8000-000000000004', 'd2000000-0000-4000-8000-000000000002', 'home_team',
        'other.csv', 'previewed', 'd1000000-0000-4000-8000-000000000002');
-- The league's setup is undone after the batch was made.
UPDATE public.leagues SET setup_completed_at = NULL WHERE id = 'd2000000-0000-4000-8000-000000000002';

SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_import('d6000000-0000-4000-8000-000000000004',
       'd1000000-0000-4000-8000-000000000002',
       pg_temp.stat_rows(jsonb_build_object('teamId', 'd3000000-0000-4000-8000-000000000002')),
       '[]'::jsonb, '{}'::jsonb) $$,
  '55000', 'LEAGUE_NOT_SET_UP', 'a commit into a league that is not set up is refused');

SELECT throws_ok(
  $$ SELECT public.fn_create_historical_opponent_team('d2000000-0000-4000-8000-000000000002', 'Old Expos', NULL,
       'd1000000-0000-4000-8000-000000000002') $$,
  '55000', 'LEAGUE_NOT_SET_UP', 'no historical team is created in a league that is not set up');

SELECT is(
  (SELECT count(*)::int FROM public.historical_player_game_stats WHERE batch_id = 'd6000000-0000-4000-8000-000000000004'),
  0,
  'and nothing is written for it');

SELECT lives_ok(
  $$ SELECT public.fn_rollback_import_batch('d6000000-0000-4000-8000-000000000004',
       'd1000000-0000-4000-8000-000000000002') $$,
  'undo still works on a league that is not set up');

-- The check locks the league row until the import's transaction ends, so a
-- setup reset can't slip in between the check and the commit.
SELECT is(
  (SELECT provolatile::text FROM pg_proc WHERE oid = 'public.historical_import_check_league_ready(uuid)'::regprocedure),
  'v',
  'the readiness check is volatile, so it can hold the league row (FOR SHARE)');

-- ── Rollback ────────────────────────────────────────────────────────────────
SELECT lives_ok(
  $$ SELECT public.fn_rollback_import_batch('d6000000-0000-4000-8000-000000000001',
       'd1000000-0000-4000-8000-000000000002') $$,
  'a platform admin undoes the import');

SELECT * FROM finish();
ROLLBACK;
