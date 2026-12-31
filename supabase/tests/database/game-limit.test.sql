BEGIN;
SELECT plan(38);

-- The Free game limit in the database (20270104000002, 20270104000005): a write that puts one
-- more game in a team's calendar year is refused once that year holds 10 and
-- the team lacks unlimited_games (HINT game_limit_reached, DETAIL the year).

-- HINT of the error a statement raises, NULL when it succeeds.
CREATE FUNCTION pg_temp.error_hint(p_sql text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_hint text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  -- An error with no hint is still a failure, not a success.
  RETURN coalesce(nullif(v_hint, ''), SQLSTATE || ' ' || SQLERRM);
END;
$$;

-- DETAIL of the error a statement raises, NULL when it succeeds.
CREATE FUNCTION pg_temp.error_detail(p_sql text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_detail text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RETURN v_detail;
END;
$$;

CREATE FUNCTION pg_temp.team(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT ('fe200000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.game(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT ('fe500000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
-- Adds game n to a team; an ordinary scheduled game unless told otherwise.
CREATE FUNCTION pg_temp.add_game(
  p_team int, n int, p_at timestamptz, p_zone text DEFAULT NULL,
  p_league_game uuid DEFAULT NULL, p_paired uuid DEFAULT NULL
) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.games (id, team_id, opponent_name, scheduled_at, time_zone, league_game_id, paired_game_id, created_by)
  VALUES (pg_temp.game(n), pg_temp.team(p_team), 'Opponent ' || n, p_at, p_zone, p_league_game, p_paired,
          'fe100000-0000-4000-8000-000000000001');
$$;

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('fe100000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'game-limit@example.test',
        'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

-- Team 1 is on Free, team 2 on Starter, team 3 was made for a tournament.
INSERT INTO public.teams (id, name, created_by) VALUES
  (pg_temp.team(1), 'Game Limit Free', 'fe100000-0000-4000-8000-000000000001'),
  (pg_temp.team(2), 'Game Limit Starter', 'fe100000-0000-4000-8000-000000000001'),
  (pg_temp.team(3), 'Game Limit Cup Team', 'fe100000-0000-4000-8000-000000000001');
INSERT INTO public.subscriptions (entity_type, team_id, tier, status)
VALUES ('team', pg_temp.team(2), 'starter', 'active');
INSERT INTO public.seasons (id, team_id, name, start_date, end_date, is_active)
VALUES ('fe300000-0000-4000-8000-000000000001', pg_temp.team(3), 'Cup', '2027-06-01', '2027-08-31', true);
INSERT INTO public.tournaments (id, name, created_by, start_date, end_date, scoring_settings, request_id, request_payload)
VALUES ('fe400000-0000-4000-8000-000000000001', 'Limit Cup', 'fe100000-0000-4000-8000-000000000001', '2027-06-10', '2027-06-12',
        '{"lineup":{"allowExpanded":false,"maxBatters":9,"allowMidGameExtension":false,"allowMidGameContraction":false}}'::jsonb,
        'fe400000-0000-4000-8000-000000000001', '{}'::jsonb);
INSERT INTO public.tournament_teams (tournament_id, team_id, season_id, is_tournament_only)
VALUES ('fe400000-0000-4000-8000-000000000001', pg_temp.team(3), 'fe300000-0000-4000-8000-000000000001', true);

-- A league game between teams 1 and 2.
INSERT INTO public.leagues (id, name, slug, created_by, schedules_games)
VALUES ('fe600000-0000-4000-8000-000000000001', 'Game Limit League', 'game-limit-league-test', 'fe100000-0000-4000-8000-000000000001', true);
INSERT INTO public.league_games (id, league_id, season, home_team_id, away_team_id, scheduled_at)
VALUES ('fe700000-0000-4000-8000-000000000001', 'fe600000-0000-4000-8000-000000000001', 'Spring 2027',
        pg_temp.team(1), pg_temp.team(2), '2027-05-20 18:00:00+00');

-- Games 1 to 9 are team 1's in 2027.
SELECT pg_temp.add_game(1, n, '2027-04-01 18:00:00+00'::timestamptz + n * interval '1 day') FROM generate_series(1, 9) n;

-- 1. Adding games.
SELECT is(public.team_game_usage(pg_temp.team(1), 2027), 9, 'the usage counts the year''s games');
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_game(1, 10, '2027-04-11 18:00:00+00') $$), NULL,
  'a Free team adds its tenth game of a year');
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_game(1, 11, '2027-04-12 18:00:00+00') $$), 'game_limit_reached',
  'an eleventh game is refused');
SELECT is(pg_temp.error_detail($$ SELECT pg_temp.add_game(1, 11, '2027-04-12 18:00:00+00') $$), '2027',
  'the refusal names the year');
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_game(1, 20, '2028-04-12 18:00:00+00') $$), NULL,
  'another year has its own ten');
SELECT is(pg_temp.error_hint($$ UPDATE public.games SET scheduled_at = '2027-04-12 18:00:00+00' WHERE id = pg_temp.game(20) $$),
  'game_limit_reached', 'moving a game into a full year is refused');
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_game(1, 21, '2028-01-01 04:00:00+00', 'America/New_York') $$),
  'game_limit_reached', 'the year is the one where the game is played');

-- 2. Editing a game already counted.
SELECT is(pg_temp.error_hint($$ UPDATE public.games SET notes = 'Bring the tarp' WHERE id = pg_temp.game(1) $$), NULL,
  'a full year''s game can change its notes');
SELECT is(pg_temp.error_hint($$ UPDATE public.games SET scheduled_at = '2027-09-01 18:00:00+00' WHERE id = pg_temp.game(1) $$), NULL,
  'a full year''s game can move within the year');

-- 3. Cancelling.
SELECT is(pg_temp.error_hint($$ UPDATE public.games SET status = 'cancelled' WHERE id = pg_temp.game(2) $$), NULL,
  'a game can be cancelled');
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_game(1, 11, '2027-04-12 18:00:00+00') $$), NULL,
  'an unplayed cancelled game frees its place');
SELECT is(pg_temp.error_hint($$ UPDATE public.games SET status = 'scheduled' WHERE id = pg_temp.game(2) $$), 'game_limit_reached',
  'un-cancelling it takes a place again');
INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
VALUES (gen_random_uuid(), pg_temp.game(3), 1, 'game_start', 1, true, '{}'::jsonb, now(), 'fe100000-0000-4000-8000-000000000001', 'game-limit-test');
SELECT is(pg_temp.error_hint($$ UPDATE public.games SET status = 'cancelled' WHERE id = pg_temp.game(3) $$), NULL,
  'a game with plays can be cancelled');
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_game(1, 12, '2027-04-13 18:00:00+00') $$), 'game_limit_reached',
  'a cancelled game with plays keeps its place');
SELECT is(pg_temp.error_hint($$ UPDATE public.games SET status = 'scheduled' WHERE id = pg_temp.game(3) $$), NULL,
  'so un-cancelling it takes no new one');

-- Reset appends its event, then puts the game back to scheduled (reset-game.ts).
-- Game 2 is cancelled and unplayed, and the year is full.
CREATE FUNCTION pg_temp.add_reset(n int) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
  SELECT gen_random_uuid(), pg_temp.game(n), coalesce(max(ge.sequence_number), 0) + 1, 'game_reset', 1, true, '{}'::jsonb, now(),
         'fe100000-0000-4000-8000-000000000001', 'game-limit-test'
  FROM public.game_events ge WHERE ge.game_id = pg_temp.game(n);
$$;
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_reset(2) $$), NULL, 'a reset is recorded in a cancelled game');
SELECT is(private.team_games_in_year(pg_temp.team(1), 2027), 10, 'a cancelled game with only a reset takes no place');
SELECT is(pg_temp.error_hint($$ UPDATE public.games SET status = 'scheduled' WHERE id = pg_temp.game(2) $$), 'game_limit_reached',
  'so resetting it takes one, and is refused in a full year');
SELECT is(private.team_games_in_year(pg_temp.team(1), 2027), 10, 'a refused reset leaves the usage at ten');
SELECT is(pg_temp.error_hint($$ UPDATE public.games SET status = 'cancelled' WHERE id = pg_temp.game(3) $$), NULL,
  'a game with plays is cancelled again');
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_reset(3) $$), NULL, 'and reset');
SELECT is(pg_temp.error_hint($$ UPDATE public.games SET status = 'scheduled' WHERE id = pg_temp.game(3) $$), NULL,
  'which it may be in a full year, as it kept its place');

-- 4. League games.
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_game(1, 13, '2027-05-20 18:00:00+00', NULL, 'fe700000-0000-4000-8000-000000000001') $$), NULL,
  'a league game is never refused');
SELECT is(private.team_games_in_year(pg_temp.team(1), 2027), 10, 'and takes no place');
SELECT is(pg_temp.error_hint($$ DELETE FROM public.league_games WHERE id = 'fe700000-0000-4000-8000-000000000001' $$), NULL,
  'a league game can be deleted while its team''s year is full');
SELECT is(private.team_games_in_year(pg_temp.team(1), 2027), 11, 'the game it leaves behind counts from then on');

-- 5. Mirror games: the service role adds them for the other team. Game 30 is
-- team 2's, for team 1's mirror to point at; game 31 only helps bring team 2
-- to ten games in section 7.
SELECT pg_temp.add_game(2, n, '2027-04-14 18:00:00+00') FROM generate_series(30, 31) n;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_game(1, 14, '2027-04-14 18:00:00+00', NULL, NULL, pg_temp.game(30)) $$), 'game_limit_reached',
  'a coach can''t pass the limit by pairing a game');
SELECT set_config('request.jwt.claim.role', 'service_role', true);
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_game(1, 14, '2027-04-14 18:00:00+00', NULL, NULL, pg_temp.game(30)) $$), NULL,
  'a mirror game is never refused');
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_game(1, 15, '2027-04-15 18:00:00+00') $$), 'game_limit_reached',
  'the service role is held to the limit for every other game');
SELECT set_config('request.jwt.claim.role', '', true);
SELECT is(private.team_games_in_year(pg_temp.team(1), 2027), 12, 'a mirror game counts');

-- 6. Scoring while over the limit.
SELECT is(pg_temp.error_hint($$ UPDATE public.games SET status = 'in_progress', started_at = now() WHERE id = pg_temp.game(4) $$), NULL,
  'a team over the limit starts a game');
SELECT is(pg_temp.error_hint($$ UPDATE public.games SET status = 'completed', completed_at = now() WHERE id = pg_temp.game(4) $$), NULL,
  'and finishes it');

-- 7. Teams with unlimited games.
SELECT pg_temp.add_game(2, n, '2027-04-01 18:00:00+00'::timestamptz + n * interval '1 day') FROM generate_series(101, 108) n;
SELECT pg_temp.add_game(3, n, '2027-04-01 18:00:00+00'::timestamptz + n * interval '1 day') FROM generate_series(201, 210) n;
SELECT is(private.team_games_in_year(pg_temp.team(2), 2027), 10, 'the Starter team has ten games');
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_game(2, 111, '2027-10-01 18:00:00+00') $$), NULL,
  'a Starter team adds an eleventh');
SELECT is(private.team_games_in_year(pg_temp.team(3), 2027), 10, 'the tournament team has ten games');
SELECT is(pg_temp.error_hint($$ SELECT pg_temp.add_game(3, 211, '2027-10-01 18:00:00+00') $$), NULL,
  'so does a team made for a tournament');
SELECT is(public.team_game_usage(pg_temp.team(2), 2027), NULL, 'an unlimited team has no usage to show');

-- 8. The usage is the service role's to read.
SELECT ok(
  has_function_privilege('service_role', 'public.team_game_usage(uuid, integer)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.team_game_usage(uuid, integer)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.team_game_usage(uuid, integer)', 'EXECUTE'),
  'only the service role reads the usage');

SELECT * FROM finish();
ROLLBACK;
