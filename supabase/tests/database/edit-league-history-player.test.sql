BEGIN;
SELECT plan(29);

-- Users: 1 the league admin who edits and combines, 2 owns Ace's app account.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('e8000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'edit-history-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 2) AS n
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.leagues (id, name, slug, created_by, setup_completed_at) VALUES
  ('e8000000-0000-4000-8000-0000000000a1', 'Edit League', 'edit-history-league-test', 'e8000000-0000-4000-8000-000000000001', now()),
  ('e8000000-0000-4000-8000-0000000000a2', 'Elsewhere League', 'edit-history-other-test', 'e8000000-0000-4000-8000-000000000001', now());

INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('e8000000-0000-4000-8000-0000000000a1', 'e8000000-0000-4000-8000-000000000001', 'league_admin');

INSERT INTO public.teams (id, name, created_by) VALUES
  ('e8000000-0000-4000-8000-0000000000c1', 'Edit Hawks', 'e8000000-0000-4000-8000-000000000001');

INSERT INTO public.league_members (league_id, team_id) VALUES
  ('e8000000-0000-4000-8000-0000000000a1', 'e8000000-0000-4000-8000-0000000000c1');

-- History players (imported here, nothing else): b1 Pat, b8 Sam, b9 Hal, bc Cy,
-- be Ace (with an app account). b2 guest-only with a stat row. b3 no stat row.
-- b4 combined into b5 for all seasons. b5 and ba registered here only (no
-- stats). b6 imported here and registered in another league. b7 imported but
-- on an active roster. bb registered here and in another league. bd tied to
-- no league. bf imported here and registered here. c2 a history player with
-- bb's name.
INSERT INTO public.players
  (id, team_id, first_name, last_name, jersey_number, bats, date_of_birth, is_active, is_guest_only, user_id) VALUES
  ('e8000000-0000-4000-8000-0000000000b1', NULL, 'Pat', 'Imported', 4, 'right', '2010-01-01', false, false, NULL),
  ('e8000000-0000-4000-8000-0000000000b2', NULL, 'Gus', 'Guest', NULL, NULL, NULL, true, true, NULL),
  ('e8000000-0000-4000-8000-0000000000b3', NULL, 'Quinn', 'Nobody', NULL, NULL, NULL, true, false, NULL),
  ('e8000000-0000-4000-8000-0000000000b4', NULL, 'Mo', 'Merged', NULL, NULL, NULL, false, false, NULL),
  ('e8000000-0000-4000-8000-0000000000b5', NULL, 'Rhea', 'Here', NULL, NULL, NULL, true, false, NULL),
  ('e8000000-0000-4000-8000-0000000000b6', NULL, 'Tia', 'Traveler', NULL, NULL, NULL, true, false, NULL),
  ('e8000000-0000-4000-8000-0000000000b7', 'e8000000-0000-4000-8000-0000000000c1', 'Ron', 'Roster', 7, NULL, NULL, true, false, NULL),
  ('e8000000-0000-4000-8000-0000000000b8', NULL, 'Sam', 'Source', NULL, NULL, NULL, false, false, NULL),
  ('e8000000-0000-4000-8000-0000000000b9', NULL, 'Hal', 'History', NULL, NULL, NULL, false, false, NULL),
  ('e8000000-0000-4000-8000-0000000000ba', NULL, 'Una', 'Here', NULL, NULL, NULL, true, false, NULL),
  ('e8000000-0000-4000-8000-0000000000bb', NULL, 'Dee', 'Dual', NULL, NULL, NULL, true, false, NULL),
  ('e8000000-0000-4000-8000-0000000000bc', NULL, 'Cy', 'Source', NULL, NULL, NULL, false, false, NULL),
  ('e8000000-0000-4000-8000-0000000000bd', NULL, 'Nora', 'Nowhere', NULL, NULL, NULL, true, false, NULL),
  ('e8000000-0000-4000-8000-0000000000be', NULL, 'Ace', 'Account', NULL, NULL, NULL, false, false, 'e8000000-0000-4000-8000-000000000002'),
  ('e8000000-0000-4000-8000-0000000000bf', NULL, 'Reg', 'Registered', NULL, NULL, NULL, true, false, NULL),
  ('e8000000-0000-4000-8000-0000000000c2', NULL, 'Dee', 'Dual', NULL, NULL, NULL, false, false, NULL);

INSERT INTO public.player_team_memberships (player_id, team_id, jersey_number, is_active) VALUES
  ('e8000000-0000-4000-8000-0000000000b7', 'e8000000-0000-4000-8000-0000000000c1', 7, true);

INSERT INTO public.opponent_teams (id, team_id, league_id, name, is_historical)
VALUES ('e8000000-0000-4000-8000-0000000000d1', NULL, 'e8000000-0000-4000-8000-0000000000a1', 'Old Comets', true);

INSERT INTO public.import_batches (id, league_id, source_platform, file_name, status, created_by)
VALUES ('e8000000-0000-4000-8000-0000000000e1', 'e8000000-0000-4000-8000-0000000000a1', 'home_team',
        'history.csv', 'completed', 'e8000000-0000-4000-8000-000000000001');

INSERT INTO public.historical_player_game_stats
  (batch_id, league_id, opponent_team_id, player_id, player_name, season_year, is_season_summary, games_played)
SELECT 'e8000000-0000-4000-8000-0000000000e1', 'e8000000-0000-4000-8000-0000000000a1',
       'e8000000-0000-4000-8000-0000000000d1', id, first_name || ' ' || last_name, 2025, true, 10
FROM public.players
WHERE id IN ('e8000000-0000-4000-8000-0000000000b1', 'e8000000-0000-4000-8000-0000000000b2',
             'e8000000-0000-4000-8000-0000000000b4', 'e8000000-0000-4000-8000-0000000000b6',
             'e8000000-0000-4000-8000-0000000000b7', 'e8000000-0000-4000-8000-0000000000b8',
             'e8000000-0000-4000-8000-0000000000b9', 'e8000000-0000-4000-8000-0000000000bc',
             'e8000000-0000-4000-8000-0000000000be', 'e8000000-0000-4000-8000-0000000000bf',
             'e8000000-0000-4000-8000-0000000000c2');

INSERT INTO public.league_players (league_id, player_id) VALUES
  ('e8000000-0000-4000-8000-0000000000a1', 'e8000000-0000-4000-8000-0000000000b5'),
  ('e8000000-0000-4000-8000-0000000000a1', 'e8000000-0000-4000-8000-0000000000ba'),
  ('e8000000-0000-4000-8000-0000000000a1', 'e8000000-0000-4000-8000-0000000000bb'),
  ('e8000000-0000-4000-8000-0000000000a1', 'e8000000-0000-4000-8000-0000000000bf'),
  ('e8000000-0000-4000-8000-0000000000a2', 'e8000000-0000-4000-8000-0000000000bb'),
  ('e8000000-0000-4000-8000-0000000000a2', 'e8000000-0000-4000-8000-0000000000b6');

-- b4 was combined into b5 for every season.
INSERT INTO public.league_player_merges (league_id, source_player_id, target_player_id, seasons, created_by)
VALUES ('e8000000-0000-4000-8000-0000000000a1', 'e8000000-0000-4000-8000-0000000000b4',
        'e8000000-0000-4000-8000-0000000000b5', NULL, 'e8000000-0000-4000-8000-000000000001');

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
  RETURN v_hint;
END;
$$;

-- fn_combine_league_history_player call text for source, target and whether
-- to keep the source's name.
CREATE FUNCTION pg_temp.combine_sql(p_source text, p_target text, p_use_source_name boolean)
RETURNS text
LANGUAGE sql
AS $$
  SELECT format(
    'SELECT public.fn_combine_league_history_player(%L, %L, %L, %L, %L)',
    'e8000000-0000-4000-8000-0000000000a1', 'e8000000-0000-4000-8000-0000000000' || p_source,
    'e8000000-0000-4000-8000-0000000000' || p_target, p_use_source_name, 'e8000000-0000-4000-8000-000000000001');
$$;

-- ── Edit refusals ───────────────────────────────────────────────────────────
SELECT throws_ok(
  $$ SELECT public.fn_update_historical_league_player('e8000000-0000-4000-8000-0000000000a1',
       'e8000000-0000-4000-8000-0000000000b2', '{"jersey_number": 9}', 'e8000000-0000-4000-8000-000000000001') $$,
  'P0002', 'NOT_IN_LEAGUE_HISTORY', 'a guest-only identity is refused');

SELECT throws_ok(
  $$ SELECT public.fn_update_historical_league_player('e8000000-0000-4000-8000-0000000000a1',
       'e8000000-0000-4000-8000-0000000000b3', '{"jersey_number": 9}', 'e8000000-0000-4000-8000-000000000001') $$,
  'P0002', 'NOT_IN_LEAGUE_HISTORY', 'a player with no imported line in the league is refused');

SELECT throws_ok(
  $$ SELECT public.fn_update_historical_league_player('e8000000-0000-4000-8000-0000000000a1',
       'e8000000-0000-4000-8000-0000000000b4', '{"jersey_number": 9}', 'e8000000-0000-4000-8000-000000000001') $$,
  'P0001', 'MERGED_INTO_PLAYER', 'a record combined into another player for all seasons is refused');

SELECT throws_ok(
  $$ SELECT public.fn_update_historical_league_player('e8000000-0000-4000-8000-0000000000a1',
       'e8000000-0000-4000-8000-0000000000bf', '{"jersey_number": 9}', 'e8000000-0000-4000-8000-000000000001') $$,
  'P0001', 'ALREADY_IN_LEAGUE', 'a player registered in this league is refused');

SELECT throws_ok(
  $$ SELECT public.fn_update_historical_league_player('e8000000-0000-4000-8000-0000000000a1',
       'e8000000-0000-4000-8000-0000000000b6', '{"jersey_number": 9}', 'e8000000-0000-4000-8000-000000000001') $$,
  'P0001', 'REGISTERED_IN_OTHER_LEAGUE', 'a player registered in another league is refused');

SELECT throws_ok(
  $$ SELECT public.fn_update_historical_league_player('e8000000-0000-4000-8000-0000000000a1',
       'e8000000-0000-4000-8000-0000000000b7', '{"jersey_number": 9}', 'e8000000-0000-4000-8000-000000000001') $$,
  'P0001', 'ALREADY_ON_TEAM', 'a player on an active roster is refused');

SELECT throws_ok(
  $$ SELECT public.fn_update_historical_league_player('e8000000-0000-4000-8000-0000000000a1',
       'e8000000-0000-4000-8000-0000000000b1', '{"first_name": "  "}', 'e8000000-0000-4000-8000-000000000001') $$,
  '22023', 'INVALID_NAME', 'a blank first name is refused');

-- ── Editing ─────────────────────────────────────────────────────────────────
SELECT is(
  public.fn_update_historical_league_player('e8000000-0000-4000-8000-0000000000a1',
    'e8000000-0000-4000-8000-0000000000b1', '{"jersey_number": null, "bats": "left"}',
    'e8000000-0000-4000-8000-000000000001'),
  false,
  'an edit that leaves the name alone returns false');

SELECT results_eq(
  $$ SELECT jersey_number, bats::text, first_name, date_of_birth FROM public.players
      WHERE id = 'e8000000-0000-4000-8000-0000000000b1' $$,
  $$ VALUES (NULL::smallint, 'left'::text, 'Pat'::text, '2010-01-01'::date) $$,
  'only the keys sent change: null clears the jersey, bats is set, the rest is kept');

SELECT is(
  public.fn_update_historical_league_player('e8000000-0000-4000-8000-0000000000a1',
    'e8000000-0000-4000-8000-0000000000b1', '{"first_name": "Robert"}',
    'e8000000-0000-4000-8000-000000000001'),
  true,
  'an edit that changes the name returns true');

SELECT results_eq(
  $$ SELECT first_name, last_name FROM public.players WHERE id = 'e8000000-0000-4000-8000-0000000000b1' $$,
  $$ VALUES ('Robert'::text, 'Imported'::text) $$,
  'the new first name is saved and the last name kept');

-- ── Name managed by this league ─────────────────────────────────────────────
SELECT is(
  (SELECT array_agg(x ORDER BY x) FROM unnest(public.league_players_name_managed(
     'e8000000-0000-4000-8000-0000000000a1',
     ARRAY['e8000000-0000-4000-8000-0000000000b5', 'e8000000-0000-4000-8000-0000000000b1',
           'e8000000-0000-4000-8000-0000000000bb', 'e8000000-0000-4000-8000-0000000000b6']::uuid[])) AS x),
  ARRAY['e8000000-0000-4000-8000-0000000000b1', 'e8000000-0000-4000-8000-0000000000b5']::uuid[],
  'the league manages the names of its history player and its registered-here-only player, not of players registered elsewhere');

-- ── History rule for the web services ───────────────────────────────────────
SELECT is(
  public.is_league_history_player('e8000000-0000-4000-8000-0000000000a1', 'e8000000-0000-4000-8000-0000000000b1'),
  true,
  'is_league_history_player is true for a history player of the league');

SELECT is(
  public.is_league_history_player('e8000000-0000-4000-8000-0000000000a1', 'e8000000-0000-4000-8000-0000000000b6'),
  false,
  'is_league_history_player is false for a player imported here but registered in another league');

-- ── Combining ───────────────────────────────────────────────────────────────
CREATE TEMP TABLE combine_kept AS
SELECT public.fn_combine_league_history_player('e8000000-0000-4000-8000-0000000000a1',
  'e8000000-0000-4000-8000-0000000000b8', 'e8000000-0000-4000-8000-0000000000b5', false,
  'e8000000-0000-4000-8000-000000000001') AS result;

SELECT is((SELECT (result ->> 'renamed')::boolean FROM combine_kept), false,
  'a combine that keeps the kept player''s name reports no rename');

SELECT ok(
  EXISTS (
    SELECT 1 FROM public.league_player_merges
     WHERE id = (SELECT (result ->> 'merge_id')::uuid FROM combine_kept)
       AND league_id = 'e8000000-0000-4000-8000-0000000000a1'
       AND source_player_id = 'e8000000-0000-4000-8000-0000000000b8'
       AND target_player_id = 'e8000000-0000-4000-8000-0000000000b5'
       AND seasons IS NULL AND undone_at IS NULL),
  'the history player is combined into the registered player for all seasons');

CREATE TEMP TABLE combine_renamed AS
SELECT public.fn_combine_league_history_player('e8000000-0000-4000-8000-0000000000a1',
  'e8000000-0000-4000-8000-0000000000b9', 'e8000000-0000-4000-8000-0000000000ba', true,
  'e8000000-0000-4000-8000-000000000001') AS result;

SELECT is((SELECT (result ->> 'renamed')::boolean FROM combine_renamed), true,
  'a combine that takes the history player''s name reports the rename');

SELECT results_eq(
  $$ SELECT first_name, last_name FROM public.players WHERE id = 'e8000000-0000-4000-8000-0000000000ba' $$,
  $$ VALUES ('Hal'::text, 'History'::text) $$,
  'the kept player takes the history player''s name');

SELECT is(pg_temp.error_hint(pg_temp.combine_sql('bc', 'bb', true)), 'rename_not_allowed',
  'renaming a player registered in another league is refused');

SELECT is(
  (SELECT count(*)::int FROM public.league_player_merges
    WHERE source_player_id = 'e8000000-0000-4000-8000-0000000000bc'),
  0,
  'a refused rename leaves no combine behind');

CREATE TEMP TABLE combine_same_name AS
SELECT public.fn_combine_league_history_player('e8000000-0000-4000-8000-0000000000a1',
  'e8000000-0000-4000-8000-0000000000c2', 'e8000000-0000-4000-8000-0000000000bb', true,
  'e8000000-0000-4000-8000-000000000001') AS result;

SELECT is((SELECT (result ->> 'renamed')::boolean FROM combine_same_name), false,
  'taking the history player''s name when the names already match renames nothing, even for a record managed elsewhere');

SELECT is(pg_temp.error_hint(pg_temp.combine_sql('b5', 'ba', false)), 'merge_source_not_history',
  'a source that is not a history player is refused');

SELECT is(pg_temp.error_hint(pg_temp.combine_sql('bc', 'bd', false)), 'merge_target_not_in_league',
  'a kept player with no tie to the league is refused');

SELECT is(pg_temp.error_hint(pg_temp.combine_sql('bc', 'b4', false)), 'merge_target_combined_away',
  'a kept player that was combined into another player for all seasons is refused');

SELECT is(pg_temp.error_hint(pg_temp.combine_sql('be', 'b5', false)), 'merge_source_has_account',
  'a history player with an app account cannot go into a record without one');

-- ── Privileges ──────────────────────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'e8000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$ SELECT public.fn_update_historical_league_player('e8000000-0000-4000-8000-0000000000a1',
       'e8000000-0000-4000-8000-0000000000b1', '{}', 'e8000000-0000-4000-8000-000000000001') $$,
  '42501', NULL, 'a signed-in user cannot call fn_update_historical_league_player');
SELECT throws_ok(
  pg_temp.combine_sql('bc', 'b5', false),
  '42501', NULL, 'a signed-in user cannot call fn_combine_league_history_player');
SELECT throws_ok(
  $$ SELECT public.league_players_name_managed('e8000000-0000-4000-8000-0000000000a1',
       ARRAY['e8000000-0000-4000-8000-0000000000b1']::uuid[]) $$,
  '42501', NULL, 'a signed-in user cannot call league_players_name_managed');
SELECT throws_ok(
  $$ SELECT public.is_league_history_player('e8000000-0000-4000-8000-0000000000a1',
       'e8000000-0000-4000-8000-0000000000b1') $$,
  '42501', NULL, 'a signed-in user cannot call is_league_history_player');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
