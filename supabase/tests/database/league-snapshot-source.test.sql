BEGIN;
SELECT plan(10);

-- League snapshot rows are marked live (rebuilt from games) or import
-- (rebuilt from imported history); league_snapshot_seasons says which
-- seasons have been played and which have imported rows.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('e1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'snapshot-source@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('e2000000-0000-4000-8000-000000000001', 'Source League', 'source-league-test',
   'e1000000-0000-4000-8000-000000000001');

INSERT INTO public.teams (id, name, created_by) VALUES
  ('e3000000-0000-4000-8000-000000000001', 'Source Team', 'e1000000-0000-4000-8000-000000000001');

INSERT INTO public.opponent_teams (id, league_id, name, team_id, is_historical) VALUES
  ('e5000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001', 'Old Team', NULL, true);

INSERT INTO public.players (id, team_id, first_name, last_name) VALUES
  ('e4000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001', 'Ada', 'Lovelace');

-- 1-2: a live and an import standings row for the same team and season coexist;
-- a second live one does not.
SELECT lives_ok(
  $$INSERT INTO public.league_standings_snapshot (league_id, season, team_id, team_name, source) VALUES
      ('e2000000-0000-4000-8000-000000000001', 'Summer 2009', 'e3000000-0000-4000-8000-000000000001', 'Source Team', 'live'),
      ('e2000000-0000-4000-8000-000000000001', 'Summer 2009', 'e3000000-0000-4000-8000-000000000001', 'Source Team', 'import')$$,
  'a live and an imported standings row for one team and season can both be stored'
);

SELECT throws_ok(
  $$INSERT INTO public.league_standings_snapshot (league_id, season, team_id, team_name) VALUES
      ('e2000000-0000-4000-8000-000000000001', 'Summer 2009', 'e3000000-0000-4000-8000-000000000001', 'Source Team')$$,
  '23505',
  NULL,
  'a second live standings row for the same team and season is refused'
);

-- 3: source is limited to live and import.
SELECT throws_ok(
  $$INSERT INTO public.league_team_stat_snapshot (league_id, season, team_id, team_name, source) VALUES
      ('e2000000-0000-4000-8000-000000000001', 'Fall 2010', 'e3000000-0000-4000-8000-000000000001', 'Source Team', 'guess')$$,
  '23514',
  NULL,
  'a snapshot source other than live or import is refused'
);

-- 4-6: player and team stat rows can belong to a historical (opponent) team,
-- but not to both kinds of team at once.
SELECT lives_ok(
  $$INSERT INTO public.league_player_stat_snapshot
      (league_id, season, scope, player_id, team_id, opponent_team_id, team_name, first_name, last_name, source) VALUES
      ('e2000000-0000-4000-8000-000000000001', 'Summer 2009', 'season', 'e4000000-0000-4000-8000-000000000001',
       NULL, 'e5000000-0000-4000-8000-000000000001', 'Old Team', 'Ada', 'Lovelace', 'import')$$,
  'an imported player line can belong to a historical team'
);

SELECT throws_ok(
  $$INSERT INTO public.league_player_stat_snapshot
      (league_id, season, scope, player_id, team_id, opponent_team_id, team_name, first_name, last_name, source) VALUES
      ('e2000000-0000-4000-8000-000000000001', 'Summer 2009', 'team', 'e4000000-0000-4000-8000-000000000001',
       'e3000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'Both', 'Ada', 'Lovelace', 'import')$$,
  '23514',
  NULL,
  'a player line naming both a team and a historical team is refused'
);

SELECT lives_ok(
  $$INSERT INTO public.league_team_stat_snapshot (league_id, season, team_id, opponent_team_id, team_name, source) VALUES
      ('e2000000-0000-4000-8000-000000000001', 'Summer 2009', NULL, 'e5000000-0000-4000-8000-000000000001', 'Old Team', 'import')$$,
  'an imported team stat line can belong to a historical team'
);

-- 7-8: league_snapshot_seasons. Summer 2009 has only 0-0 live standings plus
-- import rows; Spring 2026 gets a live player line (played).
INSERT INTO public.league_player_stat_snapshot
  (league_id, season, scope, player_id, team_id, team_name, first_name, last_name)
VALUES ('e2000000-0000-4000-8000-000000000001', 'Spring 2026', 'season', 'e4000000-0000-4000-8000-000000000001',
        'e3000000-0000-4000-8000-000000000001', 'Source Team', 'Ada', 'Lovelace');

SELECT results_eq(
  $$SELECT season, has_live_play, has_import
      FROM public.league_snapshot_seasons('e2000000-0000-4000-8000-000000000001')
     ORDER BY season$$,
  $$VALUES ('Spring 2026'::text, true, false), ('Summer 2009'::text, false, true)$$,
  'a season is played only with a game or a stat line, and imported rows are reported'
);

UPDATE public.league_standings_snapshot SET wins = 1
 WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND season = 'Summer 2009' AND source = 'live';

SELECT is(
  (SELECT has_live_play FROM public.league_snapshot_seasons('e2000000-0000-4000-8000-000000000001')
    WHERE season = 'Summer 2009'),
  true,
  'a live standings row with a game makes the season played'
);

-- 9-10: only the service role may call it.
SELECT ok(
  NOT has_function_privilege('anon', 'public.league_snapshot_seasons(uuid)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.league_snapshot_seasons(uuid)', 'execute'),
  'signed-out and signed-in users cannot call league_snapshot_seasons'
);

SELECT ok(
  has_function_privilege('service_role', 'public.league_snapshot_seasons(uuid)', 'execute'),
  'the service role can call league_snapshot_seasons'
);

SELECT * FROM finish();
ROLLBACK;
