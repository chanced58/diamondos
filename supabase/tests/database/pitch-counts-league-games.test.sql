-- A league game both teams could score but maybe only one does: the other
-- team's pitchers are counted from the book that has them, on their own team's
-- row. Counting one team's own book is pitch-counts.test.sql.
BEGIN;
SELECT plan(44);

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('d2c10000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'pitch-counts-league@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

-- Team 1 is home, team 2 away. Joining a league that schedules its own games
-- gives each a roster record, linked to its players.
INSERT INTO public.leagues (id, name, slug, created_by, schedules_games)
VALUES ('d2c60000-0000-4000-8000-000000000001', 'Pitch Count League', 'pitch-counts-league-test',
        'd2c10000-0000-4000-8000-000000000001', true);
INSERT INTO public.teams (id, name, level, created_by) VALUES
  ('d2c20000-0000-4000-8000-000000000001', 'Home High', 'high_school', 'd2c10000-0000-4000-8000-000000000001'),
  ('d2c20000-0000-4000-8000-000000000002', 'Away High', 'high_school', 'd2c10000-0000-4000-8000-000000000001');
INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('d2c60000-0000-4000-8000-000000000001', 'd2c20000-0000-4000-8000-000000000001', true),
  ('d2c60000-0000-4000-8000-000000000001', 'd2c20000-0000-4000-8000-000000000002', true);
INSERT INTO public.seasons (id, team_id, name, start_date, end_date, is_active) VALUES
  ('d2c30000-0000-4000-8000-000000000001', 'd2c20000-0000-4000-8000-000000000001', 'Spring 2026', '2026-03-01', '2026-05-31', true),
  ('d2c30000-0000-4000-8000-000000000002', 'd2c20000-0000-4000-8000-000000000002', 'Spring 2026', '2026-03-01', '2026-05-31', true);

-- 1 pitches for the home team, 2 and 3 for the away team.
INSERT INTO public.players (id, team_id, first_name, last_name) VALUES
  ('d2c40000-0000-4000-8000-000000000001', 'd2c20000-0000-4000-8000-000000000001', 'Hal', 'Home'),
  ('d2c40000-0000-4000-8000-000000000002', 'd2c20000-0000-4000-8000-000000000002', 'Abe', 'Away'),
  ('d2c40000-0000-4000-8000-000000000003', 'd2c20000-0000-4000-8000-000000000002', 'Ari', 'Away');

CREATE FUNCTION pg_temp.game(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT ('d2c50000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.player(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT ('d2c40000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
-- A team's league roster record, and a player's entry on it.
CREATE FUNCTION pg_temp.record(p_team int) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT id FROM public.opponent_teams
  WHERE league_id = 'd2c60000-0000-4000-8000-000000000001'
    AND linked_team_id = ('d2c20000-0000-4000-8000-' || lpad(p_team::text, 12, '0'))::uuid
$$;
CREATE FUNCTION pg_temp.entry(p_player int) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT op.id FROM public.opponent_players op
  JOIN public.opponent_teams ot ON ot.id = op.opponent_team_id AND ot.league_id IS NOT NULL
  WHERE op.linked_player_id = pg_temp.player(p_player) AND op.placeholder_game_id IS NULL
$$;

-- 1 is the home team's row of the league game, 2 the away team's. 3 is another
-- game the away team plays the same day.
INSERT INTO public.league_games (id, league_id, season, home_team_id, away_team_id, scheduled_at, time_zone, created_by)
VALUES ('d2c70000-0000-4000-8000-000000000001', 'd2c60000-0000-4000-8000-000000000001', 'Spring 2026',
        'd2c20000-0000-4000-8000-000000000001', 'd2c20000-0000-4000-8000-000000000002',
        '2026-04-11 01:00:00+00', 'America/Phoenix', 'd2c10000-0000-4000-8000-000000000001');
INSERT INTO public.games (id, team_id, season_id, opponent_name, opponent_team_id, league_game_id, scheduled_at, time_zone, status, created_by) VALUES
  (pg_temp.game(1), 'd2c20000-0000-4000-8000-000000000001', 'd2c30000-0000-4000-8000-000000000001', 'Away High', pg_temp.record(2),
   'd2c70000-0000-4000-8000-000000000001', '2026-04-11 01:00:00+00', 'America/Phoenix', 'in_progress', 'd2c10000-0000-4000-8000-000000000001'),
  (pg_temp.game(2), 'd2c20000-0000-4000-8000-000000000002', 'd2c30000-0000-4000-8000-000000000002', 'Home High', pg_temp.record(1),
   'd2c70000-0000-4000-8000-000000000001', '2026-04-11 01:00:00+00', 'America/Phoenix', 'scheduled', 'd2c10000-0000-4000-8000-000000000001'),
  (pg_temp.game(3), 'd2c20000-0000-4000-8000-000000000002', 'd2c30000-0000-4000-8000-000000000002', 'Owls', NULL,
   NULL, '2026-04-10 16:00:00+00', 'America/Phoenix', 'in_progress', 'd2c10000-0000-4000-8000-000000000001');
UPDATE public.league_games SET home_game_id = pg_temp.game(1), away_game_id = pg_temp.game(2)
WHERE id = 'd2c70000-0000-4000-8000-000000000001';

-- One statement of events, sequence numbers from p_from to p_to.
CREATE FUNCTION pg_temp.play(p_game int, p_from int, p_to int, p_type text, p_payload jsonb)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
  SELECT pg_temp.game(p_game), n, p_type, 1, true, p_payload, now(), 'd2c10000-0000-4000-8000-000000000001', 'pitch-counts-test'
  FROM generate_series(p_from, p_to) n;
$$;
-- Pitches by the scoring team's own pitcher, and by one of the other team's.
CREATE FUNCTION pg_temp.ours(p_player int) RETURNS jsonb LANGUAGE sql STABLE AS
  $$ SELECT jsonb_build_object('pitcherId', pg_temp.player(p_player), 'outcome', 'ball') $$;
CREATE FUNCTION pg_temp.theirs(p_entry uuid) RETURNS jsonb LANGUAGE sql STABLE AS
  $$ SELECT jsonb_build_object('opponentPitcherId', p_entry, 'outcome', 'ball') $$;
CREATE FUNCTION pg_temp.recount(p_game int) RETURNS void LANGUAGE plpgsql AS
  $$ BEGIN PERFORM public.recount_pitch_counts(pg_temp.game(p_game)); END $$;
CREATE FUNCTION pg_temp.stored(p_game int, p_player int) RETURNS int LANGUAGE sql AS $$
  SELECT pitch_count::int FROM public.pitch_counts WHERE game_id = pg_temp.game(p_game) AND player_id = pg_temp.player(p_player);
$$;
CREATE FUNCTION pg_temp.rest(p_game int, p_player int) RETURNS int LANGUAGE sql AS $$
  SELECT required_rest_days::int FROM public.pitch_counts WHERE game_id = pg_temp.game(p_game) AND player_id = pg_temp.player(p_player);
$$;
CREATE FUNCTION pg_temp.calls() RETURNS bigint LANGUAGE sql AS
  $$ SELECT count(*) FROM public.job_runs WHERE job = 'pitch-count-calculator' $$;
-- The queued calls after the first p_seen: which game each is about, the play and its pitchers.
CREATE FUNCTION pg_temp.calls_after(p_seen bigint) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_agg(jsonb_build_object(
           'game', right(c.body #>> '{record,game_id}', 1)::int,
           'type', c.body #>> '{record,event_type}',
           'pitchers', (SELECT coalesce(jsonb_agg(right(k, 1)::int ORDER BY k), '[]'::jsonb)
                        FROM jsonb_object_keys(c.body -> 'pitchers') k))
         ORDER BY c.body #>> '{record,game_id}')
  FROM (
    SELECT convert_from(q.body, 'UTF8')::jsonb AS body
    FROM public.job_runs r JOIN net.http_request_queue q ON q.id = r.request_id
    WHERE r.job = 'pitch-count-calculator'
    ORDER BY r.request_id
    OFFSET p_seen
  ) c;
$$;

SELECT vault.create_secret('http://127.0.0.1:54321/functions/v1', 'job_functions_base_url');
SELECT vault.create_secret('test-internal-secret', 'job_internal_secret');

-- 1. Who is told ----------------------------------------------------------------------
-- The edge function recounts and alerts for the game it is given, so a pitch by
-- the other team's pitcher must name their row, and them.
SELECT pg_temp.play(1, 1, 1, 'game_start', '{}');
SELECT pg_temp.play(1, 2, 2, 'pitch_thrown', pg_temp.theirs(pg_temp.entry(2)));
SELECT is(pg_temp.calls_after(0), '[{"game":2,"type":"pitch_thrown","pitchers":[2]}]'::jsonb,
  'a pitch by the other team''s pitcher is about their game and their player');

INSERT INTO public.game_events (game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
SELECT pg_temp.game(1), n, 'pitch_thrown', 1, true,
       CASE WHEN n <= 5 THEN pg_temp.ours(1) ELSE pg_temp.theirs(pg_temp.entry(2)) END,
       now(), 'd2c10000-0000-4000-8000-000000000001', 'pitch-counts-test'
FROM generate_series(3, 45) n;
SELECT is(pg_temp.calls_after(1),
  '[{"game":1,"type":"pitch_thrown","pitchers":[1]},{"game":2,"type":"pitch_thrown","pitchers":[2]}]'::jsonb,
  'a synced batch queues one call for each team');

SELECT pg_temp.play(1, 46, 46, 'pitch_reverted', '{"revertToSequenceNumber":44}');
SELECT is(pg_temp.calls_after(3), '[{"game":1,"type":"pitch_reverted","pitchers":[]}]'::jsonb,
  'an undo queues one call, which recounts both teams');

-- 2. Only the home team scores ----------------------------------------------------------
SET LOCAL ROLE service_role;
SELECT results_eq(
  $$ SELECT player_id, pitch_count, pitches_on_day, pitches_7d, required_rest_days, max_pitches_per_day
     FROM public.recount_pitch_counts('d2c50000-0000-4000-8000-000000000002') $$,
  $$ VALUES ('d2c40000-0000-4000-8000-000000000002'::uuid, 40, 40, 40, 1, 110) $$,
  'the away team''s pitcher is counted from the home book, less the undone pitch');
SELECT results_eq(
  $$ SELECT player_id, pitch_count FROM public.recount_pitch_counts('d2c50000-0000-4000-8000-000000000001') $$,
  $$ VALUES ('d2c40000-0000-4000-8000-000000000001'::uuid, 3) $$,
  'the home row answers only its own pitcher');
RESET ROLE;
SELECT is(
  (SELECT jsonb_agg(to_jsonb(pc) - ARRAY['id', 'created_at', 'updated_at']) FROM public.pitch_counts pc
    WHERE pc.player_id = pg_temp.player(2)),
  '[{"game_id":"d2c50000-0000-4000-8000-000000000002","player_id":"d2c40000-0000-4000-8000-000000000002",
     "season_id":"d2c30000-0000-4000-8000-000000000002","game_date":"2026-04-10","pitch_count":40,
     "required_rest_days":1,"can_pitch_next_day":false}]'::jsonb,
  'it is stored once, on the away team''s row and season, with the rest owed');

DELETE FROM public.pitch_counts WHERE game_id = pg_temp.game(2);
SELECT pg_temp.recount(1);
SELECT is(pg_temp.stored(2, 2), 40, 'recounting the scoring row counts the other team too');

SELECT pg_temp.play(3, 1, 43, 'pitch_thrown', pg_temp.ours(2));
SELECT is(
  (SELECT pitches_on_day FROM public.recount_pitch_counts(pg_temp.game(3))), 83,
  'a second game that day adds to the pitches the other team recorded');
SELECT is(pg_temp.rest(2, 2), 3, 'and the league game''s row owes the day''s rest');

-- 3. The away team scores too ---------------------------------------------------------------
SELECT pg_temp.play(2, 1, 1, 'game_start', '{}');
UPDATE public.games SET status = 'in_progress' WHERE id = pg_temp.game(2);
SELECT pg_temp.recount(2);
SELECT is(pg_temp.stored(2, 2), 40, 'starting a book of their own takes no pitches away');

SELECT pg_temp.play(2, 2, 13, 'pitch_thrown', pg_temp.ours(2));
SELECT pg_temp.play(2, 14, 20, 'pitch_thrown', pg_temp.theirs(pg_temp.entry(1)));
SELECT pg_temp.recount(2);
SELECT is(pg_temp.stored(2, 2), 40, 'nor does one far behind: given up on, or not synced yet');
SELECT is(pg_temp.stored(1, 1), 3, 'the home pitcher still counts from the home book');
SELECT is((SELECT count(*) FROM public.pitch_counts WHERE game_id IN (pg_temp.game(1), pg_temp.game(2))), 2::bigint,
  'one row for each pitcher');

UPDATE public.games SET status = 'completed', result_source = 'paired' WHERE id = pg_temp.game(2);
SELECT pg_temp.recount(2);
SELECT is(pg_temp.stored(2, 2), 40, 'a result copied from the home book doesn''t finish the away one');
UPDATE public.games SET result_source = NULL WHERE id = pg_temp.game(2);
SELECT pg_temp.recount(2);
SELECT is(pg_temp.stored(2, 2), 12, 'finishing their own book makes it the one that counts, however short');

UPDATE public.games SET status = 'in_progress' WHERE id = pg_temp.game(2);
SELECT pg_temp.play(2, 21, 38, 'pitch_thrown', pg_temp.ours(2));
SELECT pg_temp.recount(2);
SELECT is(pg_temp.stored(2, 2), 30, 'while both score, their own book alone counts, never both');
UPDATE public.games SET status = 'completed' WHERE id = pg_temp.game(1);
SELECT pg_temp.recount(1);
SELECT is(pg_temp.stored(2, 2), 30, 'whether or not the home team finishes first');

SELECT pg_temp.play(2, 39, 39, 'game_reset', '{}');
UPDATE public.games SET status = 'scheduled' WHERE id = pg_temp.game(2);
SELECT pg_temp.recount(2);
SELECT is(pg_temp.stored(2, 2), 40, 'resetting it goes back to the home book');

-- 4. A placeholder, matched later -------------------------------------------------------------
INSERT INTO public.opponent_players (id, opponent_team_id, first_name, last_name, placeholder_game_id)
VALUES ('d2c80000-0000-4000-8000-000000000001', pg_temp.record(2), 'Unknown', 'Player', 'd2c70000-0000-4000-8000-000000000001');
CREATE TEMP TABLE seen AS SELECT pg_temp.calls() AS n;
SELECT pg_temp.play(1, 47, 51, 'pitch_thrown', pg_temp.theirs('d2c80000-0000-4000-8000-000000000001'));
SELECT is(pg_temp.calls(), (SELECT n FROM seen), 'an unknown player''s pitches queue nothing');
SELECT pg_temp.recount(1);
SELECT is(
  (SELECT jsonb_object_agg(right(player_id::text, 1), pitch_count) FROM public.pitch_counts WHERE game_id = pg_temp.game(2)),
  '{"2":40}'::jsonb, 'and count for nobody');

UPDATE public.opponent_players SET linked_player_id = pg_temp.player(3) WHERE id = 'd2c80000-0000-4000-8000-000000000001';
SELECT is(pg_temp.calls(), (SELECT n FROM seen), 'a match after the game alerts nobody');
SELECT results_eq(
  $$ SELECT game_id, player_id, stored, counted FROM private.stale_pitch_counts() $$,
  $$ VALUES (pg_temp.game(2), pg_temp.player(3), NULL::int, 5) $$,
  'matching the unknown player leaves a count to catch up');
SELECT pg_temp.recount(1);
SELECT is(pg_temp.stored(2, 3), 5, 'which the recount after the match writes');
UPDATE public.opponent_players SET linked_player_id = pg_temp.player(2) WHERE id = 'd2c80000-0000-4000-8000-000000000001';
SELECT pg_temp.recount(1);
SELECT is(pg_temp.stored(2, 2), 45, 'matched to a pitcher already in the game, the pitches add up');
SELECT is(pg_temp.stored(2, 3), NULL, 'and leave the player they were first matched to');

-- 5. Only through the other team's league roster record --------------------------------------------
-- A coach edits their own opponent lists, so an entry there may claim any player.
INSERT INTO public.opponent_teams (id, team_id, name)
VALUES ('d2c90000-0000-4000-8000-000000000001', 'd2c20000-0000-4000-8000-000000000001', 'Our own notes');
INSERT INTO public.opponent_players (id, opponent_team_id, first_name, last_name, linked_player_id)
VALUES ('d2c80000-0000-4000-8000-000000000002', 'd2c90000-0000-4000-8000-000000000001', 'Ari', 'Away', pg_temp.player(3));
TRUNCATE seen;
INSERT INTO seen SELECT pg_temp.calls();
SELECT pg_temp.play(1, 52, 54, 'pitch_thrown', pg_temp.theirs('d2c80000-0000-4000-8000-000000000002'));
SELECT pg_temp.recount(1);
SELECT is(pg_temp.stored(2, 3), NULL, 'an entry on another list counts for nobody');
UPDATE public.games SET opponent_team_id = 'd2c90000-0000-4000-8000-000000000001' WHERE id = pg_temp.game(1);
SELECT pg_temp.play(1, 55, 55, 'pitch_thrown', pg_temp.theirs('d2c80000-0000-4000-8000-000000000002'));
SELECT pg_temp.recount(1);
SELECT is(pg_temp.stored(2, 3), NULL, 'even when the game points at that list');
SELECT is(pg_temp.calls(), (SELECT n FROM seen), 'and queues nothing');
UPDATE public.games SET opponent_team_id = pg_temp.record(2) WHERE id = pg_temp.game(1);
SELECT pg_temp.recount(1);

-- 6. The backfill -----------------------------------------------------------------------------------
SELECT is((SELECT count(*) FROM private.stale_pitch_counts()), 0::bigint, 'nothing is stale after a recount');
DELETE FROM public.pitch_counts WHERE game_id = pg_temp.game(2);
SELECT is((SELECT count(*) FROM private.stale_pitch_counts()), 1::bigint, 'a pitcher missing from the row with no book is stale');
SET LOCAL ROLE service_role;
SELECT results_eq(
  $$ SELECT game_id, old_pitch_count, new_pitch_count, required_rest_days FROM public.backfill_pitch_counts() ORDER BY game_id $$,
  $$ VALUES ('d2c50000-0000-4000-8000-000000000002'::uuid, NULL::int, 45, 3),
            ('d2c50000-0000-4000-8000-000000000003'::uuid, 43, 43, 3) $$,
  'the backfill counts them, and their other game that day owes the rest again');
SELECT is((SELECT count(*) FROM public.backfill_pitch_counts()), 0::bigint, 'a second run changes nothing');
RESET ROLE;

-- 7. A GameChanger import on the away row -------------------------------------------------------------
SELECT set_config('app.game_import', 'on', true);
SELECT pg_temp.play(2, 40, 40, 'imported_game_summary', '{}');
SELECT set_config('app.game_import', '', true);
UPDATE public.pitch_counts SET pitch_count = 60 WHERE game_id = pg_temp.game(2);
SELECT pg_temp.recount(1);
SELECT is(pg_temp.stored(2, 2), 60, 'recounting the home book leaves the import''s count alone');
SELECT is((SELECT count(*) FROM public.recount_pitch_counts(pg_temp.game(2))), 0::bigint, 'and so does recounting the import');
SELECT is(pg_temp.stored(1, 1), 3, 'the home pitcher is still counted');
SELECT is((SELECT count(*) FROM private.stale_pitch_counts()), 0::bigint, 'an import is never stale');
SELECT pg_temp.play(2, 41, 41, 'game_reset', '{"removedImport":true}');
DELETE FROM public.pitch_counts WHERE game_id = pg_temp.game(2);
SELECT pg_temp.recount(2);
SELECT is(pg_temp.stored(2, 2), 45, 'removing the import counts from the home book again');

-- 8. The home book is reset, and the away team scores instead -------------------------------------------
SELECT pg_temp.play(1, 56, 56, 'game_reset', '{}');
SELECT pg_temp.recount(1);
SELECT is((SELECT count(*) FROM public.pitch_counts WHERE game_id IN (pg_temp.game(1), pg_temp.game(2))), 0::bigint,
  'resetting the only book clears both teams'' counts');
SELECT pg_temp.play(2, 42, 48, 'pitch_thrown', pg_temp.theirs(pg_temp.entry(1)));
SELECT pg_temp.recount(2);
SELECT is(pg_temp.stored(1, 1), 7, 'the home pitcher counts from the away book the same way');

-- 9. Alerts for a pitcher who isn't throwing when the count jumps ----------------------------------------
-- The away starter threw 90 by the home book, 80 by their own, and is relieved.
SELECT pg_temp.play(1, 57, 146, 'pitch_thrown', pg_temp.theirs(pg_temp.entry(2)));
SELECT pg_temp.play(2, 49, 128, 'pitch_thrown', pg_temp.ours(2));
SELECT pg_temp.recount(2);
SELECT is(pg_temp.stored(2, 2), 80, 'ten behind, their own book counts');
TRUNCATE seen;
INSERT INTO seen SELECT pg_temp.calls();
SELECT pg_temp.play(1, 147, 147, 'pitch_thrown', pg_temp.theirs(pg_temp.entry(3)));
SELECT is(pg_temp.calls_after((SELECT n FROM seen)), '[{"game":2,"type":"pitch_thrown","pitchers":[2,3]}]'::jsonb,
  'the reliever''s pitch, which moves the count to the home book, names the starter too');
SELECT pg_temp.recount(2);
SELECT is(pg_temp.stored(2, 2), 90, 'whose count it raises');

-- An unknown pitcher, matched while the home team is still scoring.
UPDATE public.games SET status = 'in_progress' WHERE id = pg_temp.game(1);
INSERT INTO public.opponent_players (id, opponent_team_id, first_name, last_name, placeholder_game_id)
VALUES ('d2c80000-0000-4000-8000-000000000003', pg_temp.record(2), 'Unknown', 'Reliever', 'd2c70000-0000-4000-8000-000000000001');
SELECT pg_temp.play(1, 148, 150, 'pitch_thrown', pg_temp.theirs('d2c80000-0000-4000-8000-000000000003'));
TRUNCATE seen;
INSERT INTO seen SELECT pg_temp.calls();
UPDATE public.opponent_players SET linked_player_id = pg_temp.player(3) WHERE id = 'd2c80000-0000-4000-8000-000000000003';
SELECT is(pg_temp.calls_after((SELECT n FROM seen)), '[{"game":2,"type":"pitch_thrown","pitchers":[2,3]}]'::jsonb,
  'a match during the game queues the call their pitches would have');

-- 10. Service role only --------------------------------------------------------------------------------------
SELECT is(
  (SELECT array_agg(f) FROM unnest(ARRAY['private.other_league_game_row(uuid)', 'private.effective_pitches(uuid)',
                                         'private.live_pitch_totals(uuid)', 'public.recount_pitch_counts(uuid)']) f
    WHERE has_function_privilege('authenticated', f, 'execute') OR has_function_privilege('anon', f, 'execute')),
  NULL, 'signed-in and signed-out users can call none of it');

SELECT * FROM finish();
ROLLBACK;
