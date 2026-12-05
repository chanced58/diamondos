BEGIN;
SELECT plan(12);

-- replace_league_import_snapshot replaces imported rows only while the
-- league's completed imports are the ones the caller read; and
-- switch_team_active_season switches, or holds a team on another league's
-- current season.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('f1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'season-atomic@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

-- Imports go only into a league that has finished setup.
INSERT INTO public.leagues (id, name, slug, created_by, current_season, setup_completed_at) VALUES
  ('f2000000-0000-4000-8000-000000000001', 'Atomic League', 'atomic-league-test', 'f1000000-0000-4000-8000-000000000001', 'Spring 2026', now()),
  ('f2000000-0000-4000-8000-000000000002', 'Summer League', 'atomic-summer-test', 'f1000000-0000-4000-8000-000000000001', 'Summer 2026', now());

INSERT INTO public.teams (id, name, created_by) VALUES
  ('f3000000-0000-4000-8000-000000000001', 'Atomic Team', 'f1000000-0000-4000-8000-000000000001');

INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('f2000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000001', true),
  ('f2000000-0000-4000-8000-000000000002', 'f3000000-0000-4000-8000-000000000001', true);

INSERT INTO public.players (id, team_id, first_name, last_name) VALUES
  ('f4000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000001', 'Ada', 'Lovelace');

INSERT INTO public.import_batches (id, league_id, source_platform, file_name, status, created_by) VALUES
  ('f6000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001', 'home_team', 'a.csv', 'completed', 'f1000000-0000-4000-8000-000000000001');

-- 1-3: a replacement with the current batches writes imported rows.
SELECT lives_ok(
  $$SELECT public.replace_league_import_snapshot(
      'f2000000-0000-4000-8000-000000000001', 'Summer 2009',
      ARRAY['f6000000-0000-4000-8000-000000000001']::uuid[],
      '[{"scope":"season","player_id":"f4000000-0000-4000-8000-000000000001","team_id":"f3000000-0000-4000-8000-000000000001","team_name":"Atomic Team","first_name":"Ada","last_name":"Lovelace","stats":{"hits":3},"plate_appearances":4}]'::jsonb,
      '[{"team_id":"f3000000-0000-4000-8000-000000000001","team_name":"Atomic Team","wins":2,"losses":1,"win_pct":0.6667}]'::jsonb,
      '[{"team_id":"f3000000-0000-4000-8000-000000000001","team_name":"Atomic Team","stats":{"teamAvg":0.3}}]'::jsonb)$$,
  'a replacement against the current completed imports succeeds'
);

SELECT is(
  (SELECT count(*)::int FROM public.league_player_stat_snapshot
    WHERE league_id = 'f2000000-0000-4000-8000-000000000001' AND season = 'Summer 2009' AND source = 'import'),
  1,
  'the imported player row is written'
);

SELECT is(
  (SELECT wins FROM public.league_standings_snapshot
    WHERE league_id = 'f2000000-0000-4000-8000-000000000001' AND season = 'Summer 2009' AND source = 'import'),
  2,
  'the imported standings row is written'
);

-- 4-5: a stale read (the batch was undone) is refused and changes nothing.
UPDATE public.import_batches SET status = 'rolled_back' WHERE id = 'f6000000-0000-4000-8000-000000000001';

SELECT throws_ok(
  $$SELECT public.replace_league_import_snapshot(
      'f2000000-0000-4000-8000-000000000001', 'Summer 2009',
      ARRAY['f6000000-0000-4000-8000-000000000001']::uuid[], '[]'::jsonb, '[]'::jsonb, '[]'::jsonb)$$,
  'P0001',
  'The league''s imports changed during the rebuild.',
  'a replacement against imports that changed since they were read is refused'
);

SELECT is(
  (SELECT count(*)::int FROM public.league_player_stat_snapshot
    WHERE league_id = 'f2000000-0000-4000-8000-000000000001' AND season = 'Summer 2009' AND source = 'import'),
  1,
  'a refused replacement leaves the rows as they were'
);

-- 6: with the current (empty) set, the replacement clears the season.
SELECT lives_ok(
  $$SELECT public.replace_league_import_snapshot(
      'f2000000-0000-4000-8000-000000000001', 'Summer 2009', ARRAY[]::uuid[], '[]'::jsonb, '[]'::jsonb, '[]'::jsonb)$$,
  'a replacement with no completed imports clears the season''s imported rows'
);

-- 7-10: switch_team_active_season.
INSERT INTO public.seasons (id, team_id, name, start_date, is_active) VALUES
  ('f5000000-0000-4000-8000-000000000001', 'f3000000-0000-4000-8000-000000000001', 'Spring 2026', '2026-03-01', true),
  ('f5000000-0000-4000-8000-000000000002', 'f3000000-0000-4000-8000-000000000001', 'Summer 2026', '2026-06-01', false),
  ('f5000000-0000-4000-8000-000000000003', 'f3000000-0000-4000-8000-000000000001', 'Fall 2026', '2026-09-01', false);

SELECT is(
  public.switch_team_active_season('f3000000-0000-4000-8000-000000000001', 'f5000000-0000-4000-8000-000000000002'),
  NULL,
  'a plain switch returns no holding league'
);

SELECT is(
  (SELECT name FROM public.seasons WHERE team_id = 'f3000000-0000-4000-8000-000000000001' AND is_active),
  'Summer 2026',
  'the team is on the new season'
);

-- The team is now on the Summer League's current season: Atomic League's start holds it.
SELECT is(
  public.switch_team_active_season(
    'f3000000-0000-4000-8000-000000000001', 'f5000000-0000-4000-8000-000000000003', 'f2000000-0000-4000-8000-000000000001'),
  'Summer League',
  'a team on another league''s current season is held, naming that league'
);

SELECT is(
  (SELECT name FROM public.seasons WHERE team_id = 'f3000000-0000-4000-8000-000000000001' AND is_active),
  'Summer 2026',
  'a held team keeps its active season'
);

-- 11-12: only the service role may call them.
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.replace_league_import_snapshot(uuid, text, uuid[], jsonb, jsonb, jsonb)', 'execute')
  AND NOT has_function_privilege('anon', 'public.replace_league_import_snapshot(uuid, text, uuid[], jsonb, jsonb, jsonb)', 'execute'),
  'signed-out and signed-in users cannot replace imported snapshot rows'
);

SELECT ok(
  NOT has_function_privilege('authenticated', 'public.switch_team_active_season(uuid, uuid, uuid)', 'execute')
  AND NOT has_function_privilege('anon', 'public.switch_team_active_season(uuid, uuid, uuid)', 'execute'),
  'signed-out and signed-in users cannot call switch_team_active_season'
);

SELECT * FROM finish();
ROLLBACK;
