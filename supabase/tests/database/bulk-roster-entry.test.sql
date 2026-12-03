BEGIN;
SELECT plan(51);

-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('d1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'bulk-roster-1@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

-- Leagues: 1 schedules its own games (keeps roster records), 2 does not, 3 is
-- one team 1 no longer belongs to.
INSERT INTO public.leagues (id, name, slug, created_by, schedules_games)
SELECT ('d2000000-0000-4000-8000-00000000000' || n)::uuid, 'Bulk League ' || n, 'bulk-league-test-' || n,
       'd1000000-0000-4000-8000-000000000001', n = 1
FROM generate_series(1, 3) AS n;

-- Teams: 1 in all three leagues, 2 and 3 in none.
INSERT INTO public.teams (id, name, created_by)
SELECT ('d3000000-0000-4000-8000-00000000000' || n)::uuid, 'Bulk Team ' || n,
       'd1000000-0000-4000-8000-000000000001'
FROM generate_series(1, 3) AS n;

INSERT INTO public.league_members (league_id, team_id, is_active)
SELECT ('d2000000-0000-4000-8000-00000000000' || n)::uuid, 'd3000000-0000-4000-8000-000000000001', n <> 3
FROM generate_series(1, 3) AS n;

-- Opponent teams: 1 league-owned, 2 linked, 3 historical, 4 team-owned,
-- 5 without an owner, 6 another league-owned one.
INSERT INTO public.opponent_teams (id, name, league_id, team_id, linked_team_id, is_historical) VALUES
  ('d5000000-0000-4000-8000-000000000001', 'Opp League', 'd2000000-0000-4000-8000-000000000002', NULL, NULL, false),
  ('d5000000-0000-4000-8000-000000000002', 'Opp Linked', 'd2000000-0000-4000-8000-000000000002', NULL, 'd3000000-0000-4000-8000-000000000002', false),
  ('d5000000-0000-4000-8000-000000000003', 'Opp History', 'd2000000-0000-4000-8000-000000000002', NULL, NULL, true),
  ('d5000000-0000-4000-8000-000000000004', 'Opp Coach', NULL, 'd3000000-0000-4000-8000-000000000002', NULL, false),
  ('d5000000-0000-4000-8000-000000000005', 'Opp Nobody', NULL, NULL, NULL, false),
  ('d5000000-0000-4000-8000-000000000006', 'Opp Other', 'd2000000-0000-4000-8000-000000000002', NULL, NULL, false);

-- Player id n.
CREATE FUNCTION pg_temp.pid(n int)
RETURNS uuid
LANGUAGE sql
AS $$ SELECT ('d4000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- Player n, "First<n> Last<n>".
CREATE FUNCTION pg_temp.player(n int, p_jersey text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT jsonb_build_object(
    'id', pg_temp.pid(n), 'first_name', 'First' || n, 'last_name', 'Last' || n,
    'jersey_number', p_jersey, 'primary_position', 'shortstop',
    'bats', 'left', 'throws', 'right', 'graduation_year', 2033);
$$;

CREATE FUNCTION pg_temp.add(p_team int, VARIADIC p_players jsonb[])
RETURNS integer
LANGUAGE sql
AS $$
  SELECT public.add_roster_players(
    ('d3000000-0000-4000-8000-00000000000' || p_team)::uuid,
    'd1000000-0000-4000-8000-000000000001', to_jsonb(p_players));
$$;

CREATE FUNCTION pg_temp.add_opp(p_team int, VARIADIC p_players jsonb[])
RETURNS integer
LANGUAGE sql
AS $$
  SELECT public.add_opponent_roster_players(
    ('d5000000-0000-4000-8000-00000000000' || p_team)::uuid,
    'd1000000-0000-4000-8000-000000000001', to_jsonb(p_players));
$$;

-- "SQLSTATE/HINT/DETAIL" of the error a statement raises, NULL when it succeeds.
CREATE FUNCTION pg_temp.error_of(p_sql text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_state  text;
  v_hint   text;
  v_detail text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT, v_detail = PG_EXCEPTION_DETAIL;
  RETURN v_state || '/' || v_hint || '/' || v_detail;
END;
$$;

-- Rows of these tests' players: players/memberships/registry/transfers.
CREATE FUNCTION pg_temp.row_counts()
RETURNS text
LANGUAGE sql
AS $$
  SELECT concat_ws('/',
    (SELECT count(*) FROM public.players WHERE id::text LIKE 'd4000000-%'),
    (SELECT count(*) FROM public.player_team_memberships WHERE player_id::text LIKE 'd4000000-%'),
    (SELECT count(*) FROM public.league_players WHERE player_id::text LIKE 'd4000000-%'),
    (SELECT count(*) FROM public.player_transfers WHERE player_id::text LIKE 'd4000000-%'));
$$;

CREATE FUNCTION pg_temp.opp_count()
RETURNS integer
LANGUAGE sql
AS $$ SELECT count(*)::int FROM public.opponent_players WHERE id::text LIKE 'd4000000-%' $$;

-- ── A. A real team ───────────────────────────────────────────────────────────

SELECT is(pg_temp.add(1, pg_temp.player(1, '7'), pg_temp.player(2), pg_temp.player(3)), 3,
  'a save returns how many players it holds');
SELECT is(pg_temp.row_counts(), '3/3/6/6',
  'every player is saved with a membership, and a registry and transfer row in both active leagues');
SELECT is(
  (SELECT concat_ws('/', team_id, first_name, last_name, jersey_number, primary_position, bats, throws,
                    graduation_year, is_active)
   FROM public.players WHERE id = pg_temp.pid(1)),
  'd3000000-0000-4000-8000-000000000001/First1/Last1/7/shortstop/left/right/2033/t',
  'each field of a player is saved');
SELECT ok(
  (SELECT team_id = 'd3000000-0000-4000-8000-000000000001' AND jersey_number = 7 AND is_active
   FROM public.player_team_memberships WHERE player_id = pg_temp.pid(1)),
  'the membership is active and carries the jersey');
SELECT is(
  (SELECT array_agg(league_id::text ORDER BY league_id) FROM public.league_players
   WHERE player_id = pg_temp.pid(1) AND registered_by = 'd1000000-0000-4000-8000-000000000001'),
  ARRAY['d2000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000002'],
  'the actor registers the player in each active league and not in the inactive one');
SELECT is(
  (SELECT array_agg(league_id::text ORDER BY league_id) FROM public.player_transfers
   WHERE player_id = pg_temp.pid(1) AND from_team_id IS NULL
     AND to_team_id = 'd3000000-0000-4000-8000-000000000001'
     AND transfer_type = 'initial_assignment'
     AND initiated_by = 'd1000000-0000-4000-8000-000000000001'),
  ARRAY['d2000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000002'],
  'each active league gets an initial assignment and the inactive one gets none');
SELECT is(
  (SELECT array_agg(op.linked_player_id ORDER BY op.linked_player_id)
   FROM public.opponent_players op
   JOIN public.opponent_teams ot ON ot.id = op.opponent_team_id
   WHERE ot.league_id = 'd2000000-0000-4000-8000-000000000001'
     AND ot.linked_team_id = 'd3000000-0000-4000-8000-000000000001' AND op.is_active),
  ARRAY[pg_temp.pid(1), pg_temp.pid(2), pg_temp.pid(3)],
  'the league roster record gets every player');

SELECT is(pg_temp.add(1, pg_temp.player(1, '7'), pg_temp.player(2), pg_temp.player(3)), 3,
  'a retry returns the count');
SELECT is(pg_temp.row_counts(), '3/3/6/6', 'a retry adds nothing');

SELECT is(
  pg_temp.error_of('SELECT pg_temp.add(1, pg_temp.player(4, ''8''), pg_temp.player(5, ''7''), pg_temp.player(6))'),
  '23505/jersey_taken/' || pg_temp.pid(5),
  'a taken jersey names the player in this save');
SELECT is(pg_temp.row_counts(), '3/3/6/6', 'one taken jersey saves no player');
SELECT is(
  pg_temp.error_of('SELECT pg_temp.add(1, pg_temp.player(5, ''9''), pg_temp.player(4, ''9''))'),
  '23505/jersey_taken/' || pg_temp.pid(4),
  'two rows with one jersey name the later row');
SELECT is(pg_temp.row_counts(), '3/3/6/6', 'two rows with one jersey save nothing');

SELECT is(
  pg_temp.error_of('SELECT pg_temp.add(2, pg_temp.player(1, ''7''), pg_temp.player(2), pg_temp.player(3))'),
  'P0001/save_id_conflict/', 'ids already on another team are refused');
SELECT is(
  pg_temp.error_of('SELECT pg_temp.add(1, pg_temp.player(1, ''7''), pg_temp.player(4))'),
  'P0001/save_id_conflict/', 'a save whose ids partly exist is refused');
SELECT is(
  pg_temp.error_of('SELECT pg_temp.add(1, pg_temp.player(1, ''10''))'),
  'P0001/save_id_conflict/', 'an existing id with another jersey is refused');
SELECT is(
  pg_temp.error_of('SELECT pg_temp.add(1, pg_temp.player(2) || ''{"last_name":"Other"}''::jsonb)'),
  'P0001/save_id_conflict/', 'an existing id with another name is refused');
SELECT is(
  pg_temp.error_of('SELECT pg_temp.add(1, pg_temp.player(2) || ''{"primary_position":"catcher"}''::jsonb)'),
  'P0001/save_id_conflict/', 'a retry with another position is refused, not reported as saved');
SELECT is(
  pg_temp.error_of('SELECT pg_temp.add(1, pg_temp.player(2) || ''{"graduation_year":2034}''::jsonb)'),
  'P0001/save_id_conflict/', 'a retry with another graduation year is refused');
SELECT is(pg_temp.row_counts(), '3/3/6/6', 'a refused save adds nothing');

SELECT is(pg_temp.add(2, pg_temp.player(10, '7')), 1, 'another team may use the same jersey');
SELECT is(pg_temp.row_counts(), '4/4/6/6', 'a team in no league gets no registry or transfer row');

UPDATE public.player_team_memberships SET is_active = false WHERE player_id = pg_temp.pid(10);
SELECT is(pg_temp.add(2, pg_temp.player(11, '7')), 1, 'the jersey of a player who left is free');
UPDATE public.players SET team_id = 'd3000000-0000-4000-8000-000000000003' WHERE id = pg_temp.pid(11);
SELECT is(
  pg_temp.error_of('SELECT pg_temp.add(2, pg_temp.player(11, ''7''))'),
  'P0001/save_id_conflict/', 'a retry after the player moved to another team is refused');

SELECT is(pg_temp.error_of('SELECT pg_temp.add(9, pg_temp.player(4))'),
  'P0002/team_not_found/', 'a missing team is refused');

-- ── B. Input checks ──────────────────────────────────────────────────────────

SELECT throws_ok(
  $$SELECT public.add_roster_players('d3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', NULL)$$,
  '22023', NULL, 'no list is refused');
SELECT throws_ok(
  $$SELECT public.add_roster_players('d3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', '[]')$$,
  '22023', NULL, 'an empty list is refused');
SELECT throws_ok(
  $$SELECT public.add_roster_players('d3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', '{}')$$,
  '22023', NULL, 'something other than a list is refused');
SELECT throws_ok(
  $$SELECT public.add_roster_players('d3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001',
      (SELECT jsonb_agg(pg_temp.player(n)) FROM generate_series(101, 201) AS n))$$,
  '22023', NULL, '101 players are refused');
SELECT throws_ok(
  $$SELECT pg_temp.add(1, pg_temp.player(4), pg_temp.player(4))$$,
  '22023', NULL, 'one id twice in a save is refused');
SELECT throws_ok(
  $$SELECT pg_temp.add(1, pg_temp.player(4) || '{"first_name":" "}'::jsonb)$$,
  '22023', NULL, 'a blank name is refused');
SELECT throws_ok(
  $$SELECT pg_temp.add(1, pg_temp.player(4) || '{"id":"row-1"}'::jsonb)$$,
  '22023', NULL, 'an id that is not a uuid is refused');
SELECT throws_ok(
  $$SELECT public.add_opponent_roster_players('d5000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', '[]')$$,
  '22023', NULL, 'an empty opponent list is refused');

-- ── C. An opponent team ──────────────────────────────────────────────────────

SELECT is(pg_temp.add_opp(1, pg_temp.player(21, '00'), pg_temp.player(22, '00')), 2,
  'opponent players save, and jerseys may repeat');
SELECT is(
  (SELECT concat_ws('/', opponent_team_id, first_name, last_name, jersey_number, primary_position, bats, throws, is_active)
   FROM public.opponent_players WHERE id = pg_temp.pid(21)),
  'd5000000-0000-4000-8000-000000000001/First21/Last21/00/shortstop/left/right/t',
  'each field of an opponent player is saved, the jersey as text');
SELECT is(pg_temp.add_opp(1, pg_temp.player(21, '00'), pg_temp.player(22, '00')), 2,
  'an opponent retry returns the count');
SELECT is(pg_temp.opp_count(), 2, 'an opponent retry adds nothing');
SELECT is(
  pg_temp.error_of('SELECT pg_temp.add_opp(1, pg_temp.player(21, ''00'') || ''{"throws":"left"}''::jsonb)'),
  'P0001/save_id_conflict/', 'an opponent retry with another throwing hand is refused');
SELECT is(
  pg_temp.error_of('SELECT pg_temp.add_opp(1, pg_temp.player(21, ''00'') || ''{"primary_position":"catcher"}''::jsonb)'),
  'P0001/save_id_conflict/', 'an opponent retry with another position is refused');
SELECT is(pg_temp.error_of('SELECT pg_temp.add_opp(6, pg_temp.player(21, ''00''))'),
  'P0001/save_id_conflict/', 'ids on another opponent team are refused');
SELECT is(pg_temp.error_of('SELECT pg_temp.add_opp(1, pg_temp.player(1, ''7''))'),
  'P0001/save_id_conflict/', 'ids of real players are refused for an opponent team');
SELECT is(pg_temp.error_of('SELECT pg_temp.add(1, pg_temp.player(21, ''0''))'),
  'P0001/save_id_conflict/', 'ids of opponent players are refused for a real team');
SELECT throws_ok(
  $$SELECT pg_temp.add_opp(1, pg_temp.player(23), pg_temp.player(24) || '{"throws":"switch"}'::jsonb)$$,
  '23514', NULL, 'an opponent player cannot throw with both hands');
SELECT is(pg_temp.opp_count(), 2, 'one bad opponent row saves none');
SELECT is(
  (SELECT array_agg(pg_temp.error_of(format('SELECT pg_temp.add_opp(%s, pg_temp.player(25))', n)) ORDER BY n)
   FROM generate_series(2, 5) AS n),
  array_fill('P0001/team_not_editable/'::text, ARRAY[4]),
  'a linked, historical, team-owned or unowned opponent team is refused');
SELECT is(pg_temp.error_of('SELECT pg_temp.add_opp(9, pg_temp.player(25))'),
  'P0002/team_not_found/', 'a missing opponent team is refused');

-- ── D. The largest save ──────────────────────────────────────────────────────

-- Team 1 is in league 1, which schedules its games and keeps a roster record.
SELECT is(
  pg_temp.add(1, VARIADIC (SELECT array_agg(pg_temp.player(n) ORDER BY n) FROM generate_series(301, 400) AS n)),
  100, 'a save of 100 players returns 100');
SELECT is(
  (SELECT count(*)::int FROM public.players
   WHERE team_id = 'd3000000-0000-4000-8000-000000000001'
     AND id IN (SELECT pg_temp.pid(n) FROM generate_series(301, 400) AS n)),
  100, 'all 100 players are saved');
SELECT is(
  (SELECT array_agg(op.linked_player_id ORDER BY op.linked_player_id)
   FROM public.opponent_players op
   JOIN public.opponent_teams ot ON ot.id = op.opponent_team_id
   WHERE ot.league_id = 'd2000000-0000-4000-8000-000000000001'
     AND ot.linked_team_id = 'd3000000-0000-4000-8000-000000000001' AND op.is_active
     AND op.linked_player_id IN (SELECT pg_temp.pid(n) FROM generate_series(301, 400) AS n)),
  (SELECT array_agg(pg_temp.pid(n) ORDER BY n) FROM generate_series(301, 400) AS n),
  'the league roster record gets one row for each of the 100 players');

-- ── Privileges ───────────────────────────────────────────────────────────────

SELECT ok(
  NOT has_function_privilege('authenticated', 'public.add_roster_players(uuid, uuid, jsonb)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.add_opponent_roster_players(uuid, uuid, jsonb)', 'execute')
  AND NOT has_function_privilege('anon', 'public.add_roster_players(uuid, uuid, jsonb)', 'execute')
  AND NOT has_function_privilege('anon', 'public.add_opponent_roster_players(uuid, uuid, jsonb)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.check_roster_entry_players(jsonb)', 'execute'),
  'signed-in and anonymous users cannot execute the functions');
SELECT ok(
  has_function_privilege('service_role', 'public.add_roster_players(uuid, uuid, jsonb)', 'execute')
  AND has_function_privilege('service_role', 'public.add_opponent_roster_players(uuid, uuid, jsonb)', 'execute'),
  'the service role can execute both');

SELECT * FROM finish();
ROLLBACK;
