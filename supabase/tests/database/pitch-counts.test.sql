-- From a pitch in game_events to a stored count, the rest it requires and
-- what the alert is decided from. The edge function's half (count to push) is
-- supabase/functions/pitch-count-calculator/handler.test.ts.
BEGIN;
SELECT plan(53);

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('d1c10000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'pitch-counts@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.teams (id, name, level, created_by) VALUES
  ('d1c20000-0000-4000-8000-000000000001', 'High School', 'high_school', 'd1c10000-0000-4000-8000-000000000001'),
  ('d1c20000-0000-4000-8000-000000000002', 'Youth', 'youth', 'd1c10000-0000-4000-8000-000000000001'),
  ('d1c20000-0000-4000-8000-000000000003', 'Middle School', 'middle_school', 'd1c10000-0000-4000-8000-000000000001'),
  ('d1c20000-0000-4000-8000-000000000004', 'College', 'college', 'd1c10000-0000-4000-8000-000000000001'),
  ('d1c20000-0000-4000-8000-000000000005', 'Adults', 'adult_recreation', 'd1c10000-0000-4000-8000-000000000001');
INSERT INTO public.team_members (team_id, user_id, role)
VALUES ('d1c20000-0000-4000-8000-000000000001', 'd1c10000-0000-4000-8000-000000000001', 'head_coach');
INSERT INTO public.seasons (id, team_id, name, start_date, end_date, is_active)
VALUES ('d1c30000-0000-4000-8000-000000000001', 'd1c20000-0000-4000-8000-000000000001', 'Spring 2026', '2026-03-01', '2026-05-31', true),
       ('d1c30000-0000-4000-8000-000000000002', 'd1c20000-0000-4000-8000-000000000001', 'Winter 2026', '2025-12-01', '2026-02-28', false);

-- 1 and 2 pitch for the high school. 3 is a 14-year-old on the youth team.
INSERT INTO public.players (id, team_id, first_name, last_name, date_of_birth) VALUES
  ('d1c40000-0000-4000-8000-000000000001', 'd1c20000-0000-4000-8000-000000000001', 'Sam', 'Ortiz', NULL),
  ('d1c40000-0000-4000-8000-000000000002', 'd1c20000-0000-4000-8000-000000000001', 'Lee', 'Park', NULL),
  ('d1c40000-0000-4000-8000-000000000003', 'd1c20000-0000-4000-8000-000000000002', 'Kit', 'Young', '2012-01-15');

-- 1 has no season: 01:00 UTC on April 11 is April 10 in Phoenix.
-- 2 is the second game that day, in the season. 3 is a GameChanger import the
-- same day. 4 is five days later. 5 (live, no season) and 6 (imported, in the
-- finished season) share a day of their own.
INSERT INTO public.games (id, team_id, season_id, opponent_name, scheduled_at, time_zone, created_by) VALUES
  ('d1c50000-0000-4000-8000-000000000001', 'd1c20000-0000-4000-8000-000000000001', NULL, 'Hawks', '2026-04-11 01:00:00+00', 'America/Phoenix', 'd1c10000-0000-4000-8000-000000000001'),
  ('d1c50000-0000-4000-8000-000000000002', 'd1c20000-0000-4000-8000-000000000001', 'd1c30000-0000-4000-8000-000000000001', 'Hawks', '2026-04-11 04:00:00+00', 'America/Phoenix', 'd1c10000-0000-4000-8000-000000000001'),
  ('d1c50000-0000-4000-8000-000000000003', 'd1c20000-0000-4000-8000-000000000001', 'd1c30000-0000-4000-8000-000000000001', 'Owls', '2026-04-10 16:00:00+00', 'America/Phoenix', 'd1c10000-0000-4000-8000-000000000001'),
  ('d1c50000-0000-4000-8000-000000000004', 'd1c20000-0000-4000-8000-000000000001', 'd1c30000-0000-4000-8000-000000000001', 'Bears', '2026-04-15 23:00:00+00', 'America/Phoenix', 'd1c10000-0000-4000-8000-000000000001'),
  ('d1c50000-0000-4000-8000-000000000005', 'd1c20000-0000-4000-8000-000000000001', NULL, 'Foxes', '2026-02-20 17:00:00+00', 'America/Phoenix', 'd1c10000-0000-4000-8000-000000000001'),
  ('d1c50000-0000-4000-8000-000000000006', 'd1c20000-0000-4000-8000-000000000001', 'd1c30000-0000-4000-8000-000000000002', 'Foxes', '2026-02-20 21:00:00+00', 'America/Phoenix', 'd1c10000-0000-4000-8000-000000000001');

CREATE FUNCTION pg_temp.game(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT ('d1c50000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.player(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT ('d1c40000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.team(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT ('d1c20000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- One statement of events, sequence numbers from p_from to p_to.
CREATE FUNCTION pg_temp.play(p_game int, p_from int, p_to int, p_type text, p_payload jsonb)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
  SELECT pg_temp.game(p_game), n, p_type, 1, true, p_payload, now(), 'd1c10000-0000-4000-8000-000000000001', 'pitch-counts-test'
  FROM generate_series(p_from, p_to) n;
$$;
CREATE FUNCTION pg_temp.pitches(p_game int, p_from int, p_to int, p_player int) RETURNS void LANGUAGE sql AS $$
  SELECT pg_temp.play(p_game, p_from, p_to, 'pitch_thrown', jsonb_build_object('pitcherId', pg_temp.player(p_player), 'outcome', 'ball'));
$$;
CREATE FUNCTION pg_temp.stored(p_game int, p_player int) RETURNS int LANGUAGE sql AS $$
  SELECT pitch_count::int FROM public.pitch_counts WHERE game_id = pg_temp.game(p_game) AND player_id = pg_temp.player(p_player);
$$;
CREATE FUNCTION pg_temp.rest(p_game int, p_player int) RETURNS int LANGUAGE sql AS $$
  SELECT required_rest_days::int FROM public.pitch_counts WHERE game_id = pg_temp.game(p_game) AND player_id = pg_temp.player(p_player);
$$;
CREATE FUNCTION pg_temp.calls() RETURNS bigint LANGUAGE sql AS
  $$ SELECT count(*) FROM public.job_runs WHERE job = 'pitch-count-calculator' $$;
CREATE FUNCTION pg_temp.last_call() RETURNS jsonb LANGUAGE sql AS $$
  SELECT convert_from(q.body, 'UTF8')::jsonb || jsonb_build_object('url', q.url)
  FROM net.http_request_queue q
  WHERE q.id = (SELECT max(request_id) FROM public.job_runs WHERE job = 'pitch-count-calculator');
$$;
-- Whether this transaction holds the lock every pitch_counts write takes.
CREATE FUNCTION pg_temp.holds_lock() RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (
    SELECT 1 FROM pg_locks
    WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND granted
      AND ((classid::bigint << 32) | objid::bigint) = hashtextextended('pitch_counts', 0));
$$;
-- Player 2 pitches in imported game 6, through the function the web calls.
CREATE FUNCTION pg_temp.import(p_pitches int) RETURNS void LANGUAGE sql AS $$
  SELECT public.import_game_box_score(
    pg_temp.game(6), 'd1c10000-0000-4000-8000-000000000001', 'pitch-counts-test',
    (SELECT updated_at FROM public.games WHERE id = pg_temp.game(6)),
    '[{"event_type":"game_start","inning":1,"is_top_of_inning":true,"payload":{}},
      {"event_type":"imported_game_summary","inning":1,"is_top_of_inning":true,"payload":{"ourSide":"home"}},
      {"event_type":"game_end","inning":7,"is_top_of_inning":false,"payload":{}}]'::jsonb,
    4, 2, jsonb_build_array(jsonb_build_object('player_id', pg_temp.player(2), 'pitch_count', p_pitches)), '[]'::jsonb);
$$;
CREATE FUNCTION pg_temp.team_rule(n int) RETURNS text LANGUAGE sql AS
  $$ SELECT rule_name FROM public.resolve_team_compliance_rule(pg_temp.team(n)) $$;

SELECT vault.create_secret('http://127.0.0.1:54321/functions/v1', 'job_functions_base_url');
SELECT vault.create_secret('test-internal-secret', 'job_internal_secret');

-- 1. The trigger: a play in, one call out -----------------------------------------
SELECT is(
  (SELECT tgenabled::text FROM pg_trigger
    WHERE tgrelid = 'public.game_events'::regclass AND tgname = 'game_events_notify_pitch_count'),
  'O', 'the pitch-count trigger is on');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd1c10000-0000-4000-8000-000000000001', true);
SELECT lives_ok(
  $$ INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
     VALUES ('d1c50000-0000-4000-8000-000000000001', 1, 'pitch_thrown', 1, true,
             '{"pitcherId":"d1c40000-0000-4000-8000-000000000001","outcome":"ball"}', now(), auth.uid(), 'pitch-counts-test') $$,
  'a coach records a pitch');
RESET ROLE;
SELECT is(pg_temp.calls(), 1::bigint, 'the pitch queues one call');
SELECT is(pg_temp.last_call() ->> 'url', 'http://127.0.0.1:54321/functions/v1/pitch-count-calculator', 'to the edge function');
SELECT is(
  jsonb_build_object('type', pg_temp.last_call() #>> '{record,event_type}', 'game', pg_temp.last_call() #>> '{record,game_id}',
                     'pitchers', (SELECT jsonb_agg(k) FROM jsonb_object_keys(pg_temp.last_call() -> 'pitchers') k)),
  '{"type":"pitch_thrown","game":"d1c50000-0000-4000-8000-000000000001","pitchers":["d1c40000-0000-4000-8000-000000000001"]}'::jsonb,
  'with the play, its game and its pitcher');

-- A phone syncing: 39 more pitches and a second pitcher's, in one statement.
INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
SELECT pg_temp.game(1), n, 'pitch_thrown', 1, true,
       jsonb_build_object('pitcherId', pg_temp.player(CASE WHEN n <= 40 THEN 1 ELSE 2 END), 'outcome', 'ball'),
       now(), 'd1c10000-0000-4000-8000-000000000001', 'pitch-counts-test'
FROM generate_series(2, 45) n;
SELECT is(pg_temp.calls(), 2::bigint, 'a synced batch of pitches queues one call, not one each');
SELECT is(
  (SELECT count(*) FROM jsonb_each_text(pg_temp.last_call() -> 'pitchers') p WHERE p.value::timestamptz = now()),
  2::bigint, 'with every pitcher in the batch and when their newest pitch was thrown');

SELECT pg_temp.play(1, 46, 50, 'pitch_thrown', '{"opponentPitcherId":"d1c40000-0000-4000-8000-0000000000ff","outcome":"ball"}');
SELECT pg_temp.play(1, 51, 51, 'hit', '{}');
SELECT is(pg_temp.calls(), 2::bigint, 'the other team''s pitches and other plays queue nothing');

SELECT is(pg_temp.holds_lock(), false, 'recording plays never takes the pitch count lock');

-- 2. The count --------------------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT results_eq(
  $$ SELECT player_id, pitch_count, pitches_on_day, pitches_7d, required_rest_days, max_pitches_per_day
     FROM public.recount_pitch_counts('d1c50000-0000-4000-8000-000000000001') ORDER BY player_id $$,
  $$ VALUES ('d1c40000-0000-4000-8000-000000000001'::uuid, 40, 40, 40, 1, 110),
            ('d1c40000-0000-4000-8000-000000000002'::uuid, 5, 5, 5, 0, 110) $$,
  'a recount answers each pitcher''s totals, rest and limit');
RESET ROLE;
SELECT is(pg_temp.holds_lock(), true, 'a recount holds the lock until it commits');
SELECT is(
  (SELECT to_jsonb(pc) - ARRAY['id', 'created_at', 'updated_at'] FROM public.pitch_counts pc
    WHERE pc.game_id = pg_temp.game(1) AND pc.player_id = pg_temp.player(1)),
  '{"game_id":"d1c50000-0000-4000-8000-000000000001","player_id":"d1c40000-0000-4000-8000-000000000001","season_id":null,
    "game_date":"2026-04-10","pitch_count":40,"required_rest_days":1,"can_pitch_next_day":false}'::jsonb,
  'a game with no season is stored, on its local day, with the rest owed');
SELECT is(
  (SELECT can_pitch_next_day FROM public.pitch_counts WHERE game_id = pg_temp.game(1) AND player_id = pg_temp.player(2)),
  true, 'five pitches need no rest');

-- 3. Plays taken back ---------------------------------------------------------------
-- Undo back to 38: pitches 39 and 40 go, and player 2's five.
SELECT pg_temp.play(1, 52, 52, 'pitch_reverted', '{"revertToSequenceNumber":38}');
SELECT is(pg_temp.calls(), 3::bigint, 'an undo queues a call');
SELECT is(pg_temp.last_call() -> 'pitchers', '{}'::jsonb, 'naming no pitcher to alert about');
DO $$ BEGIN PERFORM public.recount_pitch_counts(pg_temp.game(1)); END $$;
SELECT is(pg_temp.stored(1, 1), 38, 'an undone pitch leaves the count');
SELECT is(pg_temp.stored(1, 2), NULL, 'a pitcher with every pitch undone leaves the table');

-- A void removes its target by id; by sequence number when it names no known id.
SELECT pg_temp.play(1, 53, 53, 'event_voided',
  (SELECT jsonb_build_object('voidedEventId', id, 'voidedSequenceNumber', 999) FROM public.game_events
    WHERE game_id = pg_temp.game(1) AND sequence_number = 10));
SELECT pg_temp.play(1, 54, 54, 'event_voided', '{"voidedSequenceNumber":11}');
SELECT pg_temp.play(1, 55, 56, 'event_voided',
  (SELECT jsonb_build_object('voidedEventId', id) FROM public.game_events WHERE game_id = pg_temp.game(1) AND sequence_number = 51));
DO $$ BEGIN PERFORM public.recount_pitch_counts(pg_temp.game(1)); END $$;
SELECT is(pg_temp.stored(1, 1), 36, 'voided pitches leave the count, a voided hit does not');

SELECT pg_temp.play(1, 57, 57, 'game_reset', '{}');
DO $$ BEGIN PERFORM public.recount_pitch_counts(pg_temp.game(1)); END $$;
SELECT is((SELECT count(*) FROM public.pitch_counts WHERE game_id = pg_temp.game(1)), 0::bigint, 'a reset clears the game''s counts');
SELECT pg_temp.pitches(1, 58, 97, 1);
DO $$ BEGIN PERFORM public.recount_pitch_counts(pg_temp.game(1)); END $$;
SELECT is(pg_temp.stored(1, 1), 40, 'pitches after the reset count again');

-- 4. A doubleheader is one day --------------------------------------------------------
SELECT pg_temp.pitches(2, 1, 43, 1);
SELECT results_eq(
  $$ SELECT pitch_count, pitches_on_day, required_rest_days, max_pitches_per_day FROM public.recount_pitch_counts(pg_temp.game(2)) $$,
  $$ VALUES (43, 83, 3, 110) $$,
  'the second game answers the day''s total, past 75% of the limit');
SELECT is(pg_temp.rest(1, 1), 3, 'and the first game''s row owes the day''s rest too');
SELECT is(pg_temp.rest(2, 1), 3, 'as the second''s does');
SELECT pg_temp.play(2, 44, 44, 'game_reset', '{}');
DO $$ BEGIN PERFORM public.recount_pitch_counts(pg_temp.game(2)); END $$;
SELECT is(pg_temp.rest(1, 1), 1, 'resetting the second game gives the rest back');
SELECT pg_temp.pitches(2, 45, 87, 1);
DO $$ BEGIN PERFORM public.recount_pitch_counts(pg_temp.game(2)); END $$;

-- 5. An imported game is left alone -----------------------------------------------------
SELECT set_config('app.game_import', 'on', true);
SELECT pg_temp.play(3, 1, 1, 'imported_game_summary', '{}');
SELECT set_config('app.game_import', '', true);
INSERT INTO public.pitch_counts (game_id, player_id, season_id, game_date, pitch_count, required_rest_days, can_pitch_next_day)
VALUES (pg_temp.game(3), pg_temp.player(2), 'd1c30000-0000-4000-8000-000000000001', '2026-04-10', 60, 2, false);
SELECT is((SELECT count(*) FROM public.recount_pitch_counts(pg_temp.game(3))), 0::bigint, 'recounting an import does nothing');
SELECT is(pg_temp.stored(3, 2), 60, 'its pitch count stays as imported');

-- 6. Rolling seven days, across games with and without a season ---------------------------
SELECT pg_temp.pitches(4, 1, 20, 1);
SELECT is(
  (SELECT pitches_7d FROM public.recount_pitch_counts(pg_temp.game(4))),
  103, 'the week adds up every game in it');
SELECT is(
  (SELECT max(pitches_7d) FROM public.v_pitcher_rolling_7d WHERE player_id = pg_temp.player(1) AND game_date = '2026-04-15'),
  103, 'and so does the view the Stats page reads');

-- 7. The backfill -------------------------------------------------------------------------
SELECT is((SELECT count(*) FROM private.stale_pitch_counts()), 0::bigint, 'nothing is stale after a recount');
UPDATE public.pitch_counts SET pitch_count = 7 WHERE game_id = pg_temp.game(1);
DELETE FROM public.pitch_counts WHERE game_id = pg_temp.game(4);
SELECT is((SELECT count(*) FROM private.stale_pitch_counts()), 2::bigint, 'a wrong and a missing count are stale');
SET LOCAL ROLE service_role;
SELECT results_eq(
  $$ SELECT game_id, old_pitch_count, new_pitch_count, required_rest_days FROM public.backfill_pitch_counts() ORDER BY game_id $$,
  $$ VALUES ('d1c50000-0000-4000-8000-000000000001'::uuid, 7, 40, 3),
            ('d1c50000-0000-4000-8000-000000000002'::uuid, 43, 43, 3),
            ('d1c50000-0000-4000-8000-000000000004'::uuid, NULL, 20, 0) $$,
  'the backfill fixes both, with the rest of the other game that day, and says so');
SELECT is((SELECT count(*) FROM public.backfill_pitch_counts()), 0::bigint, 'a second run changes nothing');
RESET ROLE;
SELECT is(
  (SELECT jsonb_build_object('n', pitch_count, 'rest', required_rest_days) FROM public.pitch_counts WHERE game_id = pg_temp.game(3)),
  '{"n":60,"rest":2}'::jsonb, 'the import is untouched');
UPDATE public.pitch_counts SET required_rest_days = 0, can_pitch_next_day = true WHERE game_id = pg_temp.game(3);
SELECT results_eq(
  $$ SELECT game_id, old_pitch_count, new_pitch_count, required_rest_days FROM public.backfill_pitch_counts() $$,
  $$ VALUES ('d1c50000-0000-4000-8000-000000000003'::uuid, 60, 60, 2) $$,
  'an import saved with the wrong rest gets it corrected, and keeps its count');
SELECT is((SELECT count(*) FROM private.stale_pitch_counts()), 0::bigint, 'nothing is stale after the backfill');

-- 8. A corrected date moves the counts ------------------------------------------------------
UPDATE public.games SET scheduled_at = '2026-04-12 23:00:00+00', season_id = 'd1c30000-0000-4000-8000-000000000001'
WHERE id = pg_temp.game(1);
SELECT is(
  (SELECT jsonb_build_object('d', game_date, 's', season_id) FROM public.pitch_counts WHERE game_id = pg_temp.game(1)),
  '{"d":"2026-04-12","s":"d1c30000-0000-4000-8000-000000000001"}'::jsonb,
  'editing a game''s date and season moves its counts');
SELECT is(pg_temp.rest(1, 1), 1, 'its own 40 pitches are all it owes rest for now');
SELECT is(pg_temp.rest(2, 1), 1, 'and the game left behind no longer owes the day''s total');
UPDATE public.games SET scheduled_at = '2026-04-11 01:00:00+00' WHERE id = pg_temp.game(1);
SELECT is(pg_temp.rest(2, 1), 3, 'moving it back makes the day a doubleheader again');

-- 9. An import changes the day of a pitcher who also threw live -----------------------------
-- Game 6 plays under its own finished season's rule; game 5 under the team's.
INSERT INTO public.season_compliance_rules (season_id, compliance_rule_id)
SELECT 'd1c30000-0000-4000-8000-000000000002', id FROM public.pitch_compliance_rules WHERE rule_name = 'Little League (Ages 13-16)';
SELECT pg_temp.pitches(5, 1, 40, 2);
DO $$ BEGIN PERFORM public.recount_pitch_counts(pg_temp.game(5)); END $$;
SELECT is(pg_temp.rest(5, 2), 1, 'forty live pitches owe one day');
SELECT pg_temp.import(43);
SELECT is(ARRAY[pg_temp.rest(5, 2), pg_temp.rest(6, 2)], ARRAY[3, 3], 'an import that day makes both games owe for 83');
SELECT is(pg_temp.stored(6, 2), 43, 'with its pitch count as imported');
SELECT pg_temp.import(20);
SELECT is(ARRAY[pg_temp.rest(5, 2), pg_temp.rest(6, 2)], ARRAY[2, 1],
  'replacing it settles the day again, each game under the rule of its own season');
SELECT is((SELECT count(*) FROM public.backfill_pitch_counts()), 0::bigint, 'which the backfill agrees with');
DO $$ BEGIN
  PERFORM public.remove_game_import(pg_temp.game(6), 'd1c10000-0000-4000-8000-000000000001', 'pitch-counts-test',
    (SELECT updated_at FROM public.games WHERE id = pg_temp.game(6)));
END $$;
SELECT is(pg_temp.rest(5, 2), 1, 'and removing it gives the rest back');

-- 10. Which rule --------------------------------------------------------------------------------
SELECT results_eq(
  $$ SELECT pg_temp.team_rule(n) FROM generate_series(1, 5) n ORDER BY n $$,
  $$ VALUES ('NFHS (High School)'), ('Little League (Ages 11-12)'), ('Little League (Ages 13-16)'), ('NCAA'), (NULL) $$,
  'a team with nothing set plays under the preset for its level; adults have none');
SELECT is(
  (SELECT rule_name FROM public.pitch_compliance_rules
    WHERE id = private.pitch_rule_for(pg_temp.player(3), pg_temp.team(2), NULL, '2026-04-10')),
  'Little League (Ages 13-16)', 'a youth player''s birthdate picks the age group');

INSERT INTO public.leagues (id, name, slug, created_by, scoring_settings)
SELECT 'd1c60000-0000-4000-8000-000000000001', 'Rule League', 'pitch-counts-rule-league', 'd1c10000-0000-4000-8000-000000000001',
       jsonb_build_object('compliance', jsonb_build_object('defaultPitchRuleId', r.id))
FROM public.pitch_compliance_rules r WHERE r.rule_name = 'NCAA';
INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('d1c60000-0000-4000-8000-000000000001', pg_temp.team(1), true),
  ('d1c60000-0000-4000-8000-000000000001', pg_temp.team(5), true);
SELECT is(pg_temp.team_rule(1), 'NCAA', 'the league''s default beats the level');
SELECT is(pg_temp.team_rule(5), 'NCAA', 'and gives an adult team a rule');

INSERT INTO public.season_compliance_rules (season_id, compliance_rule_id)
SELECT 'd1c30000-0000-4000-8000-000000000001', id FROM public.pitch_compliance_rules WHERE rule_name = 'Little League (Ages 13-16)';
SELECT is(pg_temp.team_rule(1), 'Little League (Ages 13-16)', 'the season''s rule beats the league''s');

INSERT INTO public.pitch_compliance_rules (id, team_id, rule_name, max_pitches_per_day, max_pitches_per_week, rest_day_thresholds, age_min)
VALUES ('d1c70000-0000-4000-8000-000000000001', pg_temp.team(1), 'Club rule', 70, 90, '{"1":0,"15":1,"30":3}', NULL),
       ('d1c70000-0000-4000-8000-000000000002', pg_temp.team(1), 'Seniors', 120, NULL, '{"1":0}', 17);
SELECT is(pg_temp.team_rule(1), 'Club rule', 'the team''s own rule beats the season''s, and an age rule needs a birthdate');
INSERT INTO public.player_compliance_rule_overrides (player_id, compliance_rule_id)
VALUES (pg_temp.player(2), 'd1c70000-0000-4000-8000-000000000002');
SELECT is(
  private.pitch_rule_for(pg_temp.player(2), pg_temp.team(1), NULL, '2026-04-10'),
  'd1c70000-0000-4000-8000-000000000002'::uuid, 'a player''s override beats everything');

-- 11. Service role only -------------------------------------------------------------------------
SELECT is(
  (SELECT array_agg(f) FROM unnest(ARRAY['public.recount_pitch_counts(uuid)', 'public.backfill_pitch_counts()',
                                         'public.resolve_team_compliance_rule(uuid,date)']) f
    WHERE has_function_privilege('authenticated', f, 'execute') OR has_function_privilege('anon', f, 'execute')),
  NULL, 'signed-in and signed-out users can call none of it');

SELECT * FROM finish();
ROLLBACK;
