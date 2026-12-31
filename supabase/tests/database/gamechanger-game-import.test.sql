BEGIN;
SELECT plan(75);

-- One coach (the actor) of team 1. Team 2 is a league opponent.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('c7a10000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'gamechanger-import-1@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.teams (id, name, created_by) VALUES
  ('c7a20000-0000-4000-8000-000000000001', 'Import Team', 'c7a10000-0000-4000-8000-000000000001'),
  ('c7a20000-0000-4000-8000-000000000002', 'Import Opponent', 'c7a10000-0000-4000-8000-000000000001');
INSERT INTO public.team_members (team_id, user_id, role, is_active) VALUES
  ('c7a20000-0000-4000-8000-000000000001', 'c7a10000-0000-4000-8000-000000000001', 'head_coach', true);

-- The importing team schedules more games in 2026 than the Free plan's limit.
INSERT INTO public.feature_overrides (entity_type, entity_id, feature, enabled)
VALUES ('team', 'c7a20000-0000-4000-8000-000000000001', 'unlimited_games', true);

-- Season 1 is the team's season, season 2 its tournament's.
INSERT INTO public.seasons (id, team_id, name, start_date, end_date, is_active) VALUES
  ('c7a30000-0000-4000-8000-000000000001', 'c7a20000-0000-4000-8000-000000000001', 'Summer 2026', '2026-05-01', '2026-08-31', true),
  ('c7a30000-0000-4000-8000-000000000002', 'c7a20000-0000-4000-8000-000000000001', 'Import Cup', '2026-07-10', '2026-07-12', false);

-- Player 1 pitches, player 2 catches. Player 3 left team 1 (an ended
-- membership, no team now); player 4 plays for team 2.
INSERT INTO public.players (id, team_id, first_name, last_name, is_active) VALUES
  ('c7a40000-0000-4000-8000-000000000001', 'c7a20000-0000-4000-8000-000000000001', 'Pat', 'Pitcher', true),
  ('c7a40000-0000-4000-8000-000000000002', 'c7a20000-0000-4000-8000-000000000001', 'Cal', 'Catcher', true),
  ('c7a40000-0000-4000-8000-000000000003', NULL, 'Fran', 'Former', false),
  ('c7a40000-0000-4000-8000-000000000004', 'c7a20000-0000-4000-8000-000000000002', 'Otto', 'Other', true);
INSERT INTO public.player_team_memberships (player_id, team_id, is_active, left_at) VALUES
  ('c7a40000-0000-4000-8000-000000000003', 'c7a20000-0000-4000-8000-000000000001', false, now());

INSERT INTO public.tournaments (id, name, created_by, start_date, end_date, scoring_settings, request_id, request_payload)
VALUES ('c7a80000-0000-4000-8000-000000000001', 'Import Cup', 'c7a10000-0000-4000-8000-000000000001',
        '2026-07-10', '2026-07-12',
        '{"lineup":{"allowExpanded":false,"maxBatters":9,"allowMidGameExtension":false,"allowMidGameContraction":false}}',
        'c7a90000-0000-4000-8000-000000000001', '{}');
INSERT INTO public.tournament_teams (tournament_id, team_id, season_id)
VALUES ('c7a80000-0000-4000-8000-000000000001', 'c7a20000-0000-4000-8000-000000000001', 'c7a30000-0000-4000-8000-000000000002');

INSERT INTO public.leagues (id, name, slug, created_by)
VALUES ('c7a60000-0000-4000-8000-000000000001', 'Import League', 'gamechanger-import-league-test',
        'c7a10000-0000-4000-8000-000000000001');
INSERT INTO public.league_games (id, league_id, season, home_team_id, away_team_id, scheduled_at)
VALUES ('c7a70000-0000-4000-8000-000000000001', 'c7a60000-0000-4000-8000-000000000001', 'Summer 2026',
        'c7a20000-0000-4000-8000-000000000001', 'c7a20000-0000-4000-8000-000000000002', '2026-06-10 23:00:00+00');

-- Games:
--   1 scheduled, 02:00 UTC on June 2 is 21:00 on June 1 in Chicago
--   2 in progress
--   3 a tournament game
--   4 scheduled with a play scored in InningLink
--   5 a league game with a hand-entered result
--   6 scheduled with no season
--   7 scheduled: a play, then a game_reset
--   8 scheduled: a play, a game_reset, then another play
--   9 cancelled
--   10 postponed
INSERT INTO public.games (id, team_id, season_id, tournament_id, league_game_id, opponent_name, scheduled_at, time_zone, status, created_by) VALUES
  ('c7a50000-0000-4000-8000-000000000001', 'c7a20000-0000-4000-8000-000000000001', 'c7a30000-0000-4000-8000-000000000001',
   NULL, NULL, 'Trash Pandas', '2026-06-02 02:00:00+00', 'America/Chicago', 'scheduled', 'c7a10000-0000-4000-8000-000000000001'),
  ('c7a50000-0000-4000-8000-000000000002', 'c7a20000-0000-4000-8000-000000000001', 'c7a30000-0000-4000-8000-000000000001',
   NULL, NULL, 'Live Opponent', '2026-06-03 23:00:00+00', 'UTC', 'in_progress', 'c7a10000-0000-4000-8000-000000000001'),
  ('c7a50000-0000-4000-8000-000000000003', 'c7a20000-0000-4000-8000-000000000001', 'c7a30000-0000-4000-8000-000000000002',
   'c7a80000-0000-4000-8000-000000000001', NULL, 'Cup Opponent', '2026-07-10 16:00:00+00', 'UTC', 'scheduled', 'c7a10000-0000-4000-8000-000000000001'),
  ('c7a50000-0000-4000-8000-000000000004', 'c7a20000-0000-4000-8000-000000000001', 'c7a30000-0000-4000-8000-000000000001',
   NULL, NULL, 'Scored Opponent', '2026-06-05 23:00:00+00', 'UTC', 'scheduled', 'c7a10000-0000-4000-8000-000000000001'),
  ('c7a50000-0000-4000-8000-000000000005', 'c7a20000-0000-4000-8000-000000000001', 'c7a30000-0000-4000-8000-000000000001',
   NULL, 'c7a70000-0000-4000-8000-000000000001', 'Import Opponent', '2026-06-10 23:00:00+00', 'UTC', 'scheduled', 'c7a10000-0000-4000-8000-000000000001'),
  ('c7a50000-0000-4000-8000-000000000006', 'c7a20000-0000-4000-8000-000000000001', NULL,
   NULL, NULL, 'Seasonless Opponent', '2026-06-12 23:00:00+00', NULL, 'scheduled', 'c7a10000-0000-4000-8000-000000000001'),
  ('c7a50000-0000-4000-8000-000000000007', 'c7a20000-0000-4000-8000-000000000001', 'c7a30000-0000-4000-8000-000000000001',
   NULL, NULL, 'Reset Opponent', '2026-06-14 23:00:00+00', 'UTC', 'scheduled', 'c7a10000-0000-4000-8000-000000000001'),
  ('c7a50000-0000-4000-8000-000000000008', 'c7a20000-0000-4000-8000-000000000001', 'c7a30000-0000-4000-8000-000000000001',
   NULL, NULL, 'Rescored Opponent', '2026-06-16 23:00:00+00', 'UTC', 'scheduled', 'c7a10000-0000-4000-8000-000000000001'),
  ('c7a50000-0000-4000-8000-000000000009', 'c7a20000-0000-4000-8000-000000000001', 'c7a30000-0000-4000-8000-000000000001',
   NULL, NULL, 'Cancelled Opponent', '2026-06-18 23:00:00+00', 'UTC', 'cancelled', 'c7a10000-0000-4000-8000-000000000001'),
  ('c7a50000-0000-4000-8000-000000000010', 'c7a20000-0000-4000-8000-000000000001', 'c7a30000-0000-4000-8000-000000000001',
   NULL, NULL, 'Postponed Opponent', '2026-06-20 23:00:00+00', 'UTC', 'postponed', 'c7a10000-0000-4000-8000-000000000001');

INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id) VALUES
  ('c7ae0000-0000-4000-8000-000000000001', 'c7a50000-0000-4000-8000-000000000004', 1, 'pitch_thrown', 1, true, '{}',
   now(), 'c7a10000-0000-4000-8000-000000000001', 'phone'),
  ('c7ae0000-0000-4000-8000-000000000071', 'c7a50000-0000-4000-8000-000000000007', 1, 'pitch_thrown', 1, true, '{}',
   now(), 'c7a10000-0000-4000-8000-000000000001', 'phone'),
  ('c7ae0000-0000-4000-8000-000000000072', 'c7a50000-0000-4000-8000-000000000007', 2, 'game_reset', 1, true, '{}',
   now(), 'c7a10000-0000-4000-8000-000000000001', 'phone'),
  ('c7ae0000-0000-4000-8000-000000000081', 'c7a50000-0000-4000-8000-000000000008', 1, 'pitch_thrown', 1, true, '{}',
   now(), 'c7a10000-0000-4000-8000-000000000001', 'phone'),
  ('c7ae0000-0000-4000-8000-000000000082', 'c7a50000-0000-4000-8000-000000000008', 2, 'game_reset', 1, true, '{}',
   now(), 'c7a10000-0000-4000-8000-000000000001', 'phone'),
  ('c7ae0000-0000-4000-8000-000000000083', 'c7a50000-0000-4000-8000-000000000008', 3, 'pitch_thrown', 1, true, '{}',
   now(), 'c7a10000-0000-4000-8000-000000000001', 'phone');

INSERT INTO public.league_game_manual_results (league_game_id, kind, home_runs, away_runs, entered_by)
VALUES ('c7a70000-0000-4000-8000-000000000001', 'final', 3, 2, 'c7a10000-0000-4000-8000-000000000001');

-- The import's events: game start, summary (optional), one player line, game end.
CREATE FUNCTION pg_temp.events(p_with_summary boolean DEFAULT true)
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT jsonb_build_array(
           jsonb_build_object('event_type', 'game_start', 'inning', 1, 'is_top_of_inning', true, 'payload', '{}'::jsonb))
      || CASE WHEN p_with_summary THEN jsonb_build_array(
           jsonb_build_object('event_type', 'imported_game_summary', 'inning', 1, 'is_top_of_inning', true,
                              'payload', '{"ourSide":"home"}'::jsonb))
         ELSE '[]'::jsonb END
      || jsonb_build_array(
           jsonb_build_object('event_type', 'imported_player_line', 'inning', 1, 'is_top_of_inning', true,
                              'payload', jsonb_build_object('playerId', 'c7a40000-0000-4000-8000-000000000001')),
           jsonb_build_object('event_type', 'game_end', 'inning', 7, 'is_top_of_inning', false, 'payload', '{}'::jsonb));
$$;

-- Import an 8-9 game: player 1 threw p_pitches (plus p_rest's fields),
-- player 2 caught 18 outs.
CREATE FUNCTION pg_temp.import(p_game uuid, p_expected timestamptz, p_pitches int DEFAULT 72,
                               p_events jsonb DEFAULT NULL, p_rest jsonb DEFAULT NULL)
RETURNS timestamptz
LANGUAGE sql
AS $$
  SELECT public.import_game_box_score(
    p_game, 'c7a10000-0000-4000-8000-000000000001', 'test-device', p_expected,
    coalesce(p_events, pg_temp.events()), 8, 9,
    jsonb_build_array(jsonb_build_object('player_id', 'c7a40000-0000-4000-8000-000000000001', 'pitch_count', p_pitches)
                      || coalesce(p_rest, '{}'::jsonb)),
    jsonb_build_array(jsonb_build_object('player_id', 'c7a40000-0000-4000-8000-000000000002', 'outs', 18)));
$$;

CREATE FUNCTION pg_temp.remove(p_game uuid, p_expected timestamptz)
RETURNS timestamptz
LANGUAGE sql
AS $$
  SELECT public.remove_game_import(p_game, 'c7a10000-0000-4000-8000-000000000001', 'test-device', p_expected);
$$;

CREATE FUNCTION pg_temp.stamp(p_game uuid)
RETURNS timestamptz
LANGUAGE sql
AS $$ SELECT updated_at FROM public.games WHERE id = p_game $$;

-- A game's event types in log order.
CREATE FUNCTION pg_temp.log(p_game uuid)
RETURNS text
LANGUAGE sql
AS $$ SELECT string_agg(event_type, ',' ORDER BY sequence_number) FROM public.game_events WHERE game_id = p_game $$;

-- "HINT: message" of the error a statement raises, NULL when it succeeds.
CREATE FUNCTION pg_temp.error_of(p_sql text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_hint    text;
  v_message text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT, v_message = MESSAGE_TEXT;
  RETURN v_hint || ': ' || v_message;
END;
$$;

-- A plain play on game n with sequence number seq.
CREATE FUNCTION pg_temp.pitch_sql(p_game int, p_seq int, p_event int)
RETURNS text
LANGUAGE sql
AS $$
  SELECT format(
    'INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
     VALUES (%L, %L, %s, ''pitch_thrown'', 1, true, ''{}'', now(), ''c7a10000-0000-4000-8000-000000000001'', ''phone'')',
    'c7ae0000-0000-4000-8000-' || lpad(p_event::text, 12, '0'),
    'c7a50000-0000-4000-8000-' || lpad(p_game::text, 12, '0'),
    p_seq);
$$;

-- Import into a game at its current updated_at with the given workload lists.
CREATE FUNCTION pg_temp.import_workload(p_game uuid, p_pitch_counts jsonb, p_catcher_innings jsonb)
RETURNS timestamptz
LANGUAGE sql
AS $$
  SELECT public.import_game_box_score(
    p_game, 'c7a10000-0000-4000-8000-000000000001', 'test-device', pg_temp.stamp(p_game),
    pg_temp.events(), 8, 9, p_pitch_counts, p_catcher_innings);
$$;

-- error_of for an import_workload call.
CREATE FUNCTION pg_temp.workload_error(p_game int, p_pitch_counts text, p_catcher_innings text)
RETURNS text
LANGUAGE sql
AS $$
  SELECT pg_temp.error_of(format('SELECT pg_temp.import_workload(%L, %L::jsonb, %L::jsonb)',
    'c7a50000-0000-4000-8000-' || lpad(p_game::text, 12, '0'), p_pitch_counts, p_catcher_innings));
$$;

CREATE TEMP TABLE stamps (n int, at timestamptz);

-- ── A. Importing into a scheduled game ───────────────────────────────────────

INSERT INTO stamps SELECT 1, pg_temp.import('c7a50000-0000-4000-8000-000000000001', pg_temp.stamp('c7a50000-0000-4000-8000-000000000001'),
  72, NULL, '{"required_rest_days":3,"can_pitch_next_day":false}'::jsonb);

SELECT is(pg_temp.log('c7a50000-0000-4000-8000-000000000001'),
  'game_start,imported_game_summary,imported_player_line,game_end',
  'an import writes its events in order');
SELECT is(
  (SELECT array_agg(sequence_number ORDER BY sequence_number) FROM public.game_events
   WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'),
  ARRAY[1, 2, 3, 4], 'the events get consecutive sequence numbers');
SELECT ok(
  (SELECT bool_and(created_by = 'c7a10000-0000-4000-8000-000000000001' AND device_id = 'test-device'
                   AND occurred_at = now() AND payload IS NOT NULL)
   FROM public.game_events WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'),
  'the events carry the actor, the device and the time of the import');
SELECT is(
  (SELECT payload ->> 'ourSide' FROM public.game_events
   WHERE game_id = 'c7a50000-0000-4000-8000-000000000001' AND event_type = 'imported_game_summary'),
  'home', 'each event keeps its payload');
SELECT ok(
  (SELECT status = 'completed' AND home_score = 8 AND away_score = 9 AND completed_at = now()
          AND started_at = now() AND result_source IS NULL
   FROM public.games WHERE id = 'c7a50000-0000-4000-8000-000000000001'),
  'the game is completed with the imported score');
SELECT is((SELECT at FROM stamps WHERE n = 1), pg_temp.stamp('c7a50000-0000-4000-8000-000000000001'),
  'the import returns the game''s new updated_at');
SELECT ok(
  (SELECT count(*) = 1 AND bool_and(player_id = 'c7a40000-0000-4000-8000-000000000001'
          AND season_id = 'c7a30000-0000-4000-8000-000000000001' AND pitch_count = 72)
   FROM public.pitch_counts WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'),
  'the pitcher gets a pitch count row in the game''s season');
SELECT is(
  (SELECT game_date FROM public.pitch_counts WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'),
  '2026-06-01'::date, 'the pitch count is dated on the game''s local day, not the UTC day');
SELECT ok(
  (SELECT required_rest_days = 2 AND can_pitch_next_day = false
   FROM public.pitch_counts WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'),
  'the rest comes from the game''s rule (NFHS: 72 owes 2 days), not from what the import sent');
SELECT ok(
  (SELECT count(*) = 1 AND bool_and(player_id = 'c7a40000-0000-4000-8000-000000000002'
          AND innings_caught = 6 AND game_date = '2026-06-01')
   FROM public.catcher_innings WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'),
  'the catcher gets 18 outs as six innings caught');
SELECT ok(private.game_log_is_import('c7a50000-0000-4000-8000-000000000001'),
  'the game''s log is an import');
SELECT ok(current_setting('app.game_import', true) IS DISTINCT FROM 'on',
  'the import puts the bypass setting back');

-- ── B. The guard ─────────────────────────────────────────────────────────────

SELECT is(pg_temp.error_of(pg_temp.pitch_sql(1, 5, 11)),
  'game_imported: This game was imported from GameChanger.',
  'a plain play on an imported game is refused');
SELECT is(pg_temp.error_of(pg_temp.pitch_sql(1, 2, 12)),
  'game_imported: This game was imported from GameChanger.',
  'a play reusing a taken sequence number gets the same refusal, not a duplicate key');
SELECT lives_ok(
  $$INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
    SELECT id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id
    FROM public.game_events WHERE game_id = 'c7a50000-0000-4000-8000-000000000001' AND event_type = 'game_start'
    ON CONFLICT (id) DO NOTHING$$,
  'a phone re-sending an event already in the log is let through to its conflict handling');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c7a10000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
    VALUES ('c7ae0000-0000-4000-8000-000000000013', 'c7a50000-0000-4000-8000-000000000001', 6, 'pitch_thrown', 1, true,
            '{}', now(), 'c7a10000-0000-4000-8000-000000000001', 'phone')$$,
  'P0001', 'This game was imported from GameChanger.',
  'a coach''s phone is refused too');
-- Game 4 is not imported: an imported event is refused there too, so no one
-- can make a log read as an import, or credit a line, by writing one.
SELECT throws_ok(
  $$INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
    VALUES ('c7ae0000-0000-4000-8000-000000000015', 'c7a50000-0000-4000-8000-000000000004', 2, 'imported_game_summary', 1, true,
            '{"ourSide":"home"}', now(), 'c7a10000-0000-4000-8000-000000000001', 'phone')$$,
  'P0001', 'Only a GameChanger import can write these events.',
  'a coach cannot write an imported game summary');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);

SET LOCAL ROLE service_role;
SELECT throws_ok(
  $$INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
    VALUES ('c7ae0000-0000-4000-8000-000000000016', 'c7a50000-0000-4000-8000-000000000004', 2, 'imported_player_line', 1, true,
            '{"playerId":"c7a40000-0000-4000-8000-000000000001"}', now(), 'c7a10000-0000-4000-8000-000000000001', 'phone')$$,
  'P0001', 'Only a GameChanger import can write these events.',
  'the service role cannot write an imported player line outside the import either');
RESET ROLE;

SELECT is((SELECT count(*)::int FROM public.game_events WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'), 4,
  'no refused play reached the log');

-- ── C. Importing again replaces the import ───────────────────────────────────

SELECT is(pg_temp.error_of('SELECT pg_temp.import(''c7a50000-0000-4000-8000-000000000001'', now() - interval ''1 minute'')'),
  'game_changed: This changed since you opened it. Reload and try again.',
  'an import against a stale updated_at is refused');

INSERT INTO stamps SELECT 2, pg_temp.import('c7a50000-0000-4000-8000-000000000001', pg_temp.stamp('c7a50000-0000-4000-8000-000000000001'), 80);

SELECT is(pg_temp.log('c7a50000-0000-4000-8000-000000000001'),
  'game_start,imported_game_summary,imported_player_line,game_end,game_reset,'
  || 'game_start,imported_game_summary,imported_player_line,game_end',
  'a second import appends one game_reset, then its events');
SELECT is(
  (SELECT array_agg(sequence_number ORDER BY sequence_number) FROM public.game_events
   WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'),
  ARRAY[1, 2, 3, 4, 5, 6, 7, 8, 9], 'the second import numbers on from the log');
SELECT ok(
  (SELECT payload ->> 'resetBy' = 'c7a10000-0000-4000-8000-000000000001' AND payload ->> 'previousStatus' = 'completed'
          AND inning = 1 AND is_top_of_inning
   FROM public.game_events WHERE game_id = 'c7a50000-0000-4000-8000-000000000001' AND event_type = 'game_reset'),
  'the replacing reset records who and the status it left');
SELECT ok(
  (SELECT count(*) = 1 AND bool_and(pitch_count = 80)
   FROM public.pitch_counts WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'),
  'the pitch count is replaced, not added to');
SELECT ok(
  (SELECT required_rest_days = 3 AND can_pitch_next_day = false
   FROM public.pitch_counts WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'),
  'and follows the replacing import''s count (80 owes 3)');
SELECT is((SELECT count(*)::int FROM public.catcher_innings WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'), 1,
  'the catcher innings are replaced, not added to');

-- ── D. Removing the import ───────────────────────────────────────────────────

SELECT is(pg_temp.error_of('SELECT pg_temp.remove(''c7a50000-0000-4000-8000-000000000001'', now() - interval ''1 minute'')'),
  'game_changed: This changed since you opened it. Reload and try again.',
  'a removal against a stale updated_at is refused');

INSERT INTO stamps SELECT 3, pg_temp.remove('c7a50000-0000-4000-8000-000000000001', pg_temp.stamp('c7a50000-0000-4000-8000-000000000001'));

SELECT ok(
  (SELECT event_type = 'game_reset' AND sequence_number = 10 AND (payload ->> 'removedImport')::boolean
          AND payload ->> 'previousStatus' = 'completed'
          AND payload ->> 'resetBy' = 'c7a10000-0000-4000-8000-000000000001'
          AND created_by = 'c7a10000-0000-4000-8000-000000000001' AND device_id = 'test-device'
   FROM public.game_events WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'
   ORDER BY sequence_number DESC LIMIT 1),
  'removing appends a game_reset marked as a removed import');
SELECT ok(
  (SELECT status = 'scheduled' AND home_score = 0 AND away_score = 0 AND current_inning = 1 AND is_top_of_inning
          AND outs = 0 AND started_at IS NULL AND completed_at IS NULL
   FROM public.games WHERE id = 'c7a50000-0000-4000-8000-000000000001'),
  'removing puts the game back to scheduled as a reset does');
SELECT is((SELECT at FROM stamps WHERE n = 3), pg_temp.stamp('c7a50000-0000-4000-8000-000000000001'),
  'the removal returns the game''s new updated_at');
SELECT ok(
  NOT EXISTS (SELECT 1 FROM public.pitch_counts WHERE game_id = 'c7a50000-0000-4000-8000-000000000001')
  AND NOT EXISTS (SELECT 1 FROM public.catcher_innings WHERE game_id = 'c7a50000-0000-4000-8000-000000000001'),
  'removing deletes the game''s pitch counts and catcher innings');
SELECT ok(NOT private.game_log_is_import('c7a50000-0000-4000-8000-000000000001'),
  'after the removal the log is no longer an import');
-- Play 11 was refused at sequence 5 while the game was imported (B). Its
-- retry now passes the guard but finds 5 taken by the import's events; the
-- phone then renumbers it past the removal's reset (10) and it uploads.
SELECT throws_ok(pg_temp.pitch_sql(1, 5, 11), '23505', NULL::text,
  'after the removal a held play''s old sequence number hits the unique key, not the guard');
SELECT lives_ok(pg_temp.pitch_sql(1, 11, 11), 'a held play uploads once renumbered past the removal''s reset');
SELECT is(pg_temp.error_of('SELECT pg_temp.remove(''c7a50000-0000-4000-8000-000000000001'', pg_temp.stamp(''c7a50000-0000-4000-8000-000000000001''))'),
  'game_not_imported: This game has no GameChanger import.',
  'removing from a game with no import is refused');

-- ── E. Games that can't take an import ───────────────────────────────────────

SELECT is(pg_temp.error_of('SELECT pg_temp.import(''c7a50000-0000-4000-8000-000000000002'', pg_temp.stamp(''c7a50000-0000-4000-8000-000000000002''))'),
  'game_not_importable: This game is in progress. Finish or reset it before importing.',
  'a game in progress is refused');
SELECT is(pg_temp.error_of('SELECT pg_temp.import(''c7a50000-0000-4000-8000-000000000009'', pg_temp.stamp(''c7a50000-0000-4000-8000-000000000009''))'),
  'game_not_importable: This game was cancelled, so it can''t be imported.',
  'a cancelled game is refused');
SELECT is(pg_temp.error_of('SELECT pg_temp.import(''c7a50000-0000-4000-8000-000000000010'', pg_temp.stamp(''c7a50000-0000-4000-8000-000000000010''))'),
  'game_not_importable: This game was postponed. Move it to its new date before importing.',
  'a postponed game is refused');
SELECT is(pg_temp.error_of('SELECT pg_temp.import(''c7a50000-0000-4000-8000-000000000003'', pg_temp.stamp(''c7a50000-0000-4000-8000-000000000003''))'),
  'game_not_importable: Tournament games can''t be imported from GameChanger yet.',
  'a tournament game is refused');
SELECT is(pg_temp.error_of('SELECT pg_temp.import(''c7a50000-0000-4000-8000-000000000004'', pg_temp.stamp(''c7a50000-0000-4000-8000-000000000004''))'),
  'game_not_importable: This game has plays scored in InningLink, so it can''t be imported.',
  'a game scored in InningLink is refused');
SELECT is(pg_temp.error_of('SELECT pg_temp.import(''c7a50000-0000-4000-8000-000000000005'', pg_temp.stamp(''c7a50000-0000-4000-8000-000000000005''))'),
  'game_not_importable: This league game has a hand-entered result. Remove it first.',
  'a league game with a hand-entered result is refused');
SELECT ok(
  (SELECT count(*) = 1 FROM public.game_events
   WHERE game_id IN ('c7a50000-0000-4000-8000-000000000002', 'c7a50000-0000-4000-8000-000000000003',
                     'c7a50000-0000-4000-8000-000000000004', 'c7a50000-0000-4000-8000-000000000005'))
  AND (SELECT bool_and(status <> 'completed') FROM public.games
       WHERE id IN ('c7a50000-0000-4000-8000-000000000002', 'c7a50000-0000-4000-8000-000000000003',
                    'c7a50000-0000-4000-8000-000000000004', 'c7a50000-0000-4000-8000-000000000005')),
  'a refused import writes nothing');

-- ── F. A game with no season, bad input, a later reset ───────────────────────

SELECT is(pg_temp.error_of(format('SELECT pg_temp.import(%L, pg_temp.stamp(%L), 72, pg_temp.events(false))',
                                  'c7a50000-0000-4000-8000-000000000006', 'c7a50000-0000-4000-8000-000000000006')),
  'invalid_import_input: An import needs exactly one game summary.',
  'an import without a game summary is refused');
SELECT is(pg_temp.error_of(format('SELECT pg_temp.import(%L, pg_temp.stamp(%L), 72, pg_temp.events() || %L::jsonb)',
                                  'c7a50000-0000-4000-8000-000000000006', 'c7a50000-0000-4000-8000-000000000006',
                                  '[{"event_type":"pitch_thrown","inning":1,"is_top_of_inning":true,"payload":{}}]')),
  'invalid_import_input: An import can only write game start, summary, player line and game end events.',
  'an import carrying a play is refused');

SELECT is(pg_temp.workload_error(6,
    '[{"player_id":"c7a40000-0000-4000-8000-000000000001","pitch_count":50},{"player_id":"C7A40000-0000-4000-8000-000000000001","pitch_count":20}]',
    '[]'),
  'invalid_import_input: A player appears twice in the pitch counts.',
  'a pitcher listed twice is refused');
SELECT is(pg_temp.workload_error(6, '[]',
    '[{"player_id":"c7a40000-0000-4000-8000-000000000002","outs":9},{"player_id":"c7a40000-0000-4000-8000-000000000002","outs":12}]'),
  'invalid_import_input: A player appears twice in the catcher innings.',
  'a catcher listed twice is refused');
SELECT is(pg_temp.workload_error(6, '[{"player_id":"not-a-player","pitch_count":50}]', '[]'),
  'invalid_import_input: Each pitch count and catcher line needs a player id.',
  'a player id that isn''t a uuid is refused');
SELECT is(pg_temp.workload_error(6, '[]', '[{"player_id":"c7a40000-0000-4000-8000-000000000004","outs":9}]'),
  'invalid_import_input: Every pitcher and catcher must be a player of this game''s team.',
  'a player of another team is refused');

SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$SELECT public.import_game_box_score(
      'c7a50000-0000-4000-8000-000000000006', 'c7a10000-0000-4000-8000-000000000001', 'test-device',
      (SELECT updated_at FROM public.games WHERE id = 'c7a50000-0000-4000-8000-000000000006'),
      '[{"event_type":"game_start","inning":1,"is_top_of_inning":true,"payload":{}},
        {"event_type":"imported_game_summary","inning":1,"is_top_of_inning":true,"payload":{"ourSide":"away"}},
        {"event_type":"game_end","inning":7,"is_top_of_inning":false,"payload":{}}]'::jsonb,
      4, 2,
      '[{"player_id":"c7a40000-0000-4000-8000-000000000001","pitch_count":50}]'::jsonb,
      '[{"player_id":"c7a40000-0000-4000-8000-000000000002","outs":21}]'::jsonb)$$,
  'the service role imports a game with no season');
RESET ROLE;

SELECT ok(
  (SELECT status = 'completed' AND home_score = 4 AND away_score = 2 FROM public.games
   WHERE id = 'c7a50000-0000-4000-8000-000000000006'),
  'a game with no season completes');
SELECT results_eq(
  $$SELECT player_id, season_id, game_date, pitch_count::int, required_rest_days::int, can_pitch_next_day
    FROM public.pitch_counts WHERE game_id = 'c7a50000-0000-4000-8000-000000000006'$$,
  $$VALUES ('c7a40000-0000-4000-8000-000000000001'::uuid, NULL::uuid, '2026-06-12'::date, 50, 1, false)$$,
  'and saves its pitch count, with the rest it owes');
SELECT results_eq(
  $$SELECT player_id, season_id, game_date, innings_caught
    FROM public.catcher_innings WHERE game_id = 'c7a50000-0000-4000-8000-000000000006'$$,
  $$VALUES ('c7a40000-0000-4000-8000-000000000002'::uuid, NULL::uuid, '2026-06-12'::date, 7::numeric)$$,
  'and its catcher innings');

UPDATE public.games SET season_id = 'c7a30000-0000-4000-8000-000000000001', scheduled_at = '2026-06-13 23:00:00+00'
WHERE id = 'c7a50000-0000-4000-8000-000000000006';
SELECT results_eq(
  $$SELECT season_id, game_date FROM public.pitch_counts WHERE game_id = 'c7a50000-0000-4000-8000-000000000006'
    UNION ALL
    SELECT season_id, game_date FROM public.catcher_innings WHERE game_id = 'c7a50000-0000-4000-8000-000000000006'$$,
  $$VALUES ('c7a30000-0000-4000-8000-000000000001'::uuid, '2026-06-13'::date),
           ('c7a30000-0000-4000-8000-000000000001'::uuid, '2026-06-13'::date)$$,
  'both follow the game when it is given a season and a new date');
SELECT lives_ok(
  $$INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
    VALUES ('c7ae0000-0000-4000-8000-000000000021', 'c7a50000-0000-4000-8000-000000000006', 4, 'game_reset', 1, true,
            '{}', now(), 'c7a10000-0000-4000-8000-000000000001', 'phone')$$,
  'a game_reset is always allowed into an imported game');
SELECT ok(NOT private.game_log_is_import('c7a50000-0000-4000-8000-000000000006'),
  'a game_reset ends the import');

-- ── G. The effective log ─────────────────────────────────────────────────────

SELECT lives_ok(
  $$SELECT pg_temp.import_workload('c7a50000-0000-4000-8000-000000000007',
      '[{"player_id":"c7a40000-0000-4000-8000-000000000001","pitch_count":60}]'::jsonb,
      '[{"player_id":"c7a40000-0000-4000-8000-000000000003","outs":12}]'::jsonb)$$,
  'a game whose plays were all reset can be imported');
SELECT ok(
  pg_temp.log('c7a50000-0000-4000-8000-000000000007')
    = 'pitch_thrown,game_reset,game_start,imported_game_summary,imported_player_line,game_end'
  AND private.game_log_is_import('c7a50000-0000-4000-8000-000000000007')
  AND EXISTS (SELECT 1 FROM public.catcher_innings
              WHERE game_id = 'c7a50000-0000-4000-8000-000000000007'
                AND player_id = 'c7a40000-0000-4000-8000-000000000003' AND innings_caught = 4),
  'the import follows the reset, and a former player of the team is credited');
SELECT is(pg_temp.error_of('SELECT pg_temp.import(''c7a50000-0000-4000-8000-000000000008'', pg_temp.stamp(''c7a50000-0000-4000-8000-000000000008''))'),
  'game_not_importable: This game has plays scored in InningLink, so it can''t be imported.',
  'a play recorded after the last reset makes the game refuse an import');

-- ── H. Access ────────────────────────────────────────────────────────────────

SELECT ok(
  NOT has_function_privilege('authenticated', 'public.import_game_box_score(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.remove_game_import(uuid, uuid, text, timestamptz)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.import_game_box_score(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.remove_game_import(uuid, uuid, text, timestamptz)', 'EXECUTE'),
  'signed-in and anonymous users cannot import or remove');
SELECT ok(
  has_function_privilege('service_role', 'public.import_game_box_score(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.remove_game_import(uuid, uuid, text, timestamptz)', 'EXECUTE'),
  'the service role can import and remove');
SELECT ok(
  NOT has_function_privilege('authenticated', 'private.game_log_is_import(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.guard_imported_game_events()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.game_import_lock_key(uuid)', 'EXECUTE'),
  'signed-in users cannot call the guard''s functions');

-- ── I. New players with the import, both or neither ─────────────────────────

INSERT INTO public.games (id, team_id, season_id, opponent_name, scheduled_at, time_zone, status, created_by)
VALUES ('c7a50000-0000-4000-8000-000000000011', 'c7a20000-0000-4000-8000-000000000001', 'c7a30000-0000-4000-8000-000000000001',
        'New Player Opponent', '2026-06-22 23:00:00+00', 'UTC', 'scheduled', 'c7a10000-0000-4000-8000-000000000001');

-- Import game 11 with new players; new player 21 threw 40 pitches.
CREATE FUNCTION pg_temp.import_new(p_expected timestamptz, p_new_players jsonb)
RETURNS timestamptz
LANGUAGE sql
AS $$
  SELECT public.import_game_box_score_with_players(
    'c7a50000-0000-4000-8000-000000000011', 'c7a10000-0000-4000-8000-000000000001', 'test-device', p_expected,
    pg_temp.events(), 8, 9,
    '[{"player_id":"c7a40000-0000-4000-8000-000000000021","pitch_count":40}]'::jsonb, '[]'::jsonb, p_new_players);
$$;

SELECT is(pg_temp.error_of(
    'SELECT pg_temp.import_new(now() - interval ''1 minute'', ''[{"id":"c7a40000-0000-4000-8000-000000000021","first_name":"Nia","last_name":"New","jersey_number":21}]'')'),
  'game_changed: This changed since you opened it. Reload and try again.',
  'an import with a new player against a stale game is refused');
SELECT ok(
  NOT EXISTS (SELECT 1 FROM public.players WHERE id = 'c7a40000-0000-4000-8000-000000000021')
  AND NOT EXISTS (SELECT 1 FROM public.player_team_memberships WHERE player_id = 'c7a40000-0000-4000-8000-000000000021'),
  'the refused import leaves no new player on the roster');
SELECT is(pg_temp.error_of(
    'SELECT pg_temp.import_new(pg_temp.stamp(''c7a50000-0000-4000-8000-000000000011''), ''[{"id":"c7a40000-0000-4000-8000-000000000021","first_name":"Nia","last_name":"New","jersey_number":21},{"id":"c7a40000-0000-4000-8000-000000000022","first_name":"Ned","last_name":"New","jersey_number":21}]'')'),
  'jersey_taken: jersey number already taken on this team',
  'a new player whose number is taken refuses the import');
SELECT ok(
  (SELECT status = 'scheduled' FROM public.games WHERE id = 'c7a50000-0000-4000-8000-000000000011')
  AND pg_temp.log('c7a50000-0000-4000-8000-000000000011') IS NULL,
  'the import refused for its players writes nothing to the game');
SELECT is(pg_temp.error_of('SELECT pg_temp.import_new(pg_temp.stamp(''c7a50000-0000-4000-8000-000000000011''), ''{}'')'),
  'invalid_import_input: New players must be a list.',
  'new players that are not a list are refused');

SELECT lives_ok(
  'SELECT pg_temp.import_new(pg_temp.stamp(''c7a50000-0000-4000-8000-000000000011''), ''[{"id":"c7a40000-0000-4000-8000-000000000021","first_name":"Nia","last_name":"New","jersey_number":21}]'')',
  'an import with a new player goes through');
SELECT ok(
  (SELECT team_id = 'c7a20000-0000-4000-8000-000000000001' FROM public.players WHERE id = 'c7a40000-0000-4000-8000-000000000021')
  AND (SELECT is_active AND jersey_number = 21 FROM public.player_team_memberships WHERE player_id = 'c7a40000-0000-4000-8000-000000000021'),
  'the new player joins the game''s team');
SELECT ok(
  (SELECT status = 'completed' FROM public.games WHERE id = 'c7a50000-0000-4000-8000-000000000011')
  AND (SELECT pitch_count = 40 FROM public.pitch_counts
       WHERE game_id = 'c7a50000-0000-4000-8000-000000000011' AND player_id = 'c7a40000-0000-4000-8000-000000000021'),
  'the game is imported, with the new player''s pitch count');
SELECT lives_ok('SELECT pg_temp.import_new(pg_temp.stamp(''c7a50000-0000-4000-8000-000000000011''), NULL)',
  'importing again with no new players goes through');
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.import_game_box_score_with_players(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb, jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.import_game_box_score_with_players(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb, jsonb)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.import_game_box_score_with_players(uuid, uuid, text, timestamptz, jsonb, integer, integer, jsonb, jsonb, jsonb)', 'EXECUTE'),
  'only the service role can import with new players');

-- ── J. Imports from before games with no season kept their counts ───────────

-- 12 imported twice, 13 imported then removed (both with no season), 14 in
-- the season with a pitch count of its own that differs from its events.
INSERT INTO public.games (id, team_id, season_id, opponent_name, scheduled_at, time_zone, status, created_by)
SELECT ('c7a50000-0000-4000-8000-0000000000' || n)::uuid, 'c7a20000-0000-4000-8000-000000000001',
       CASE WHEN n = 14 THEN 'c7a30000-0000-4000-8000-000000000001'::uuid END,
       'Past Opponent', '2026-06-20 02:00:00+00'::timestamptz + (n - 12) * interval '7 days', 'America/Chicago',
       'scheduled', 'c7a10000-0000-4000-8000-000000000001'
FROM generate_series(12, 14) n;

-- Import game n as the web did for a game with no season: player 1's pitches
-- and player 2's outs caught are in the events, and no workload is sent.
CREATE FUNCTION pg_temp.import_without_workload(n int, p_pitches int, p_outs int)
RETURNS timestamptz
LANGUAGE sql
AS $$
  SELECT public.import_game_box_score(
    ('c7a50000-0000-4000-8000-0000000000' || n)::uuid, 'c7a10000-0000-4000-8000-000000000001', 'test-device',
    pg_temp.stamp(('c7a50000-0000-4000-8000-0000000000' || n)::uuid),
    jsonb_build_array(
      '{"event_type":"imported_game_summary","inning":1,"is_top_of_inning":true,"payload":{"ourSide":"home"}}'::jsonb,
      jsonb_build_object('event_type', 'imported_player_line', 'inning', 1, 'is_top_of_inning', true, 'payload',
        jsonb_build_object('playerId', 'c7a40000-0000-4000-8000-000000000001', 'pitching', jsonb_build_object('pitches', p_pitches),
                           'fielding', '{"outsByPosition":{"P":9}}'::jsonb)),
      jsonb_build_object('event_type', 'imported_player_line', 'inning', 1, 'is_top_of_inning', true, 'payload',
        jsonb_build_object('playerId', 'c7a40000-0000-4000-8000-000000000002', 'pitching', NULL,
                           'fielding', jsonb_build_object('outsByPosition', jsonb_build_object('C', p_outs))))),
    8, 9, '[]'::jsonb, '[]'::jsonb);
$$;

DO $$ BEGIN
  PERFORM pg_temp.import_without_workload(12, 90, 9);
  PERFORM pg_temp.import_without_workload(12, 45, 14);
  PERFORM pg_temp.import_without_workload(13, 60, 9);
  PERFORM pg_temp.remove('c7a50000-0000-4000-8000-000000000013', pg_temp.stamp('c7a50000-0000-4000-8000-000000000013'));
  PERFORM pg_temp.import_without_workload(14, 60, 12);
END $$;
INSERT INTO public.pitch_counts (game_id, player_id, season_id, game_date, pitch_count)
VALUES ('c7a50000-0000-4000-8000-000000000014', 'c7a40000-0000-4000-8000-000000000001',
        'c7a30000-0000-4000-8000-000000000001', '2026-07-03', 30);

SET LOCAL ROLE service_role;
SELECT results_eq(
  $$SELECT game_id, player_id, pitch_count, innings_caught FROM public.backfill_imported_workload()
    ORDER BY game_id, player_id$$,
  $$VALUES ('c7a50000-0000-4000-8000-000000000012'::uuid, 'c7a40000-0000-4000-8000-000000000001'::uuid, 45, NULL::numeric),
           ('c7a50000-0000-4000-8000-000000000012'::uuid, 'c7a40000-0000-4000-8000-000000000002'::uuid, NULL, 4.67),
           ('c7a50000-0000-4000-8000-000000000014'::uuid, 'c7a40000-0000-4000-8000-000000000002'::uuid, NULL, 4)$$,
  'the backfill adds what the current import''s events hold and nothing stores, and says so');
SELECT is((SELECT count(*) FROM public.backfill_imported_workload()), 0::bigint, 'a second run changes nothing');
RESET ROLE;
SELECT results_eq(
  $$SELECT game_id, season_id, game_date, pitch_count::int, required_rest_days::int FROM public.pitch_counts
    WHERE game_id::text ~ '1[234]$' ORDER BY game_id$$,
  $$VALUES ('c7a50000-0000-4000-8000-000000000012'::uuid, NULL::uuid, '2026-06-19'::date, 45, 1),
           ('c7a50000-0000-4000-8000-000000000014'::uuid, 'c7a30000-0000-4000-8000-000000000001'::uuid, '2026-07-03'::date, 30, 1)$$,
  'on the game''s local day with its rest, leaving a removed import out and a stored count as it was');
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.backfill_imported_workload()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.backfill_imported_workload()', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.backfill_imported_workload()', 'EXECUTE'),
  'only the service role can run it');

SELECT * FROM finish();
ROLLBACK;
