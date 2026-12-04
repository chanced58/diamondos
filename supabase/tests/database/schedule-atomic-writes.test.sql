BEGIN;
SELECT plan(80);

-- Users: 1 league admin of L (the actor), 2 creator of the organization.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('c1000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'schedule-atomic-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 2) AS n
ON CONFLICT (id) DO NOTHING;

-- Leagues: L (drafts, games, fields), L2 (no draft), LX (joins O). None names
-- an organization, so each gets its own automatic one.
INSERT INTO public.leagues (id, name, slug, created_by, schedules_games) VALUES
  ('c2000000-0000-4000-8000-000000000001', 'SAW League', 'saw-league-test',
   'c1000000-0000-4000-8000-000000000001', true),
  ('c2000000-0000-4000-8000-000000000002', 'SAW Empty League', 'saw-empty-league-test',
   'c1000000-0000-4000-8000-000000000001', true),
  ('c2000000-0000-4000-8000-000000000003', 'Attach League', 'saw-attach-league-test',
   'c1000000-0000-4000-8000-000000000001', true);

INSERT INTO public.league_staff (league_id, user_id, role)
VALUES ('c2000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'league_admin');

-- Teams 1-6, each with a season and a league roster record in L.
INSERT INTO public.teams (id, name, created_by)
SELECT ('c3000000-0000-4000-8000-00000000000' || n)::uuid, 'SAW Team ' || n,
       'c1000000-0000-4000-8000-000000000001'
FROM generate_series(1, 6) AS n;

INSERT INTO public.seasons (id, team_id, name, start_date)
SELECT ('c4000000-0000-4000-8000-00000000000' || n)::uuid,
       ('c3000000-0000-4000-8000-00000000000' || n)::uuid, '2031', '2031-03-01'
FROM generate_series(1, 6) AS n;

INSERT INTO public.opponent_teams (id, league_id, linked_team_id, name, team_id)
SELECT ('c5000000-0000-4000-8000-00000000000' || n)::uuid, 'c2000000-0000-4000-8000-000000000001',
       ('c3000000-0000-4000-8000-00000000000' || n)::uuid, 'SAW Team ' || n, NULL
FROM generate_series(1, 6) AS n;

-- Fields of L's organization (America/Chicago): F1-F9, F3 inactive.
INSERT INTO public.playing_fields (id, organization_id, name, time_zone, is_active)
SELECT ('c6000000-0000-4000-8000-00000000000' || n)::uuid,
       (SELECT organization_id FROM public.leagues WHERE id = 'c2000000-0000-4000-8000-000000000001'),
       'Field ' || n, 'America/Chicago', n <> 3
FROM generate_series(1, 9) AS n;
INSERT INTO public.playing_fields (id, organization_id, name, time_zone)
VALUES ('c6000000-0000-4000-8000-000000000010',
        (SELECT organization_id FROM public.leagues WHERE id = 'c2000000-0000-4000-8000-000000000001'),
        'Field 10', 'America/Chicago');

-- Organization O with fields "Field 1" and "Field 1 (Attach League)"; LX itself
-- owns "Field 1", "Field 1 (Attach League) 2" and "Field 3", as fields were
-- before every league had an organization.
INSERT INTO public.organizations (id, name, created_by)
VALUES ('c9000000-0000-4000-8000-000000000001', 'SAW Organization', 'c1000000-0000-4000-8000-000000000002');
INSERT INTO public.playing_fields (id, organization_id, league_id, name, time_zone) VALUES
  ('c6000000-0000-4000-8000-000000000011', 'c9000000-0000-4000-8000-000000000001', NULL, 'Field 1', 'America/Chicago'),
  ('c6000000-0000-4000-8000-000000000012', 'c9000000-0000-4000-8000-000000000001', NULL, 'Field 1 (Attach League)', 'America/Chicago'),
  ('c6000000-0000-4000-8000-000000000021', NULL, 'c2000000-0000-4000-8000-000000000003', 'Field 1', 'America/Chicago'),
  ('c6000000-0000-4000-8000-000000000022', NULL, 'c2000000-0000-4000-8000-000000000003', 'Field 1 (Attach League) 2', 'America/Chicago'),
  ('c6000000-0000-4000-8000-000000000023', NULL, 'c2000000-0000-4000-8000-000000000003', 'Field 3', 'America/Chicago');

-- One create_league_games element: team p_home hosts team p_away for 120 minutes.
CREATE FUNCTION pg_temp.game(p_home int, p_away int, p_at text, p_field uuid DEFAULT NULL,
                             p_zone text DEFAULT 'America/Chicago')
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT jsonb_build_object(
    'home_team_id', 'c3000000-0000-4000-8000-00000000000' || p_home,
    'away_team_id', 'c3000000-0000-4000-8000-00000000000' || p_away,
    'scheduled_at', p_at,
    'time_zone', p_zone,
    'duration_minutes', 120,
    'field_id', p_field,
    'venue_name', 'SD Park – Field 1',
    'address', '1 Main St, Springfield',
    'latitude', 41.5,
    'longitude', -90.5,
    'place_id', 'place-sd-1',
    'home_season_id', 'c4000000-0000-4000-8000-00000000000' || p_home,
    'away_season_id', 'c4000000-0000-4000-8000-00000000000' || p_away,
    'home_opponent_team_id', 'c5000000-0000-4000-8000-00000000000' || p_away,
    'away_opponent_team_id', 'c5000000-0000-4000-8000-00000000000' || p_home
  );
$$;

-- One draft game: team p_home hosts team p_away for 120 minutes, no field.
CREATE FUNCTION pg_temp.draft_game(p_home int, p_away int, p_at text)
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT jsonb_build_object(
    'home_team_id', 'c3000000-0000-4000-8000-00000000000' || p_home,
    'away_team_id', 'c3000000-0000-4000-8000-00000000000' || p_away,
    'field_id', NULL,
    'starts_at', p_at,
    'duration_minutes', 120
  );
$$;

-- League games made through create_league_games, by key.
CREATE TEMP TABLE made (k text PRIMARY KEY, league_game_id uuid, home_game_id uuid, away_game_id uuid);

CREATE FUNCTION pg_temp.make(p_key text, p_game jsonb)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_created jsonb;
BEGIN
  v_created := public.create_league_games(
    'c2000000-0000-4000-8000-000000000001', '2031', 'c1000000-0000-4000-8000-000000000001',
    jsonb_build_array(p_game)) -> 0;
  INSERT INTO made VALUES (p_key, (v_created->>'league_game_id')::uuid,
                           (v_created->>'home_game_id')::uuid, (v_created->>'away_game_id')::uuid);
END;
$$;

CREATE FUNCTION pg_temp.lg(p_key text)
RETURNS uuid
LANGUAGE sql
AS $$ SELECT league_game_id FROM made WHERE k = p_key $$;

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

-- ── A. Drafts ────────────────────────────────────────────────────────────────

CREATE TEMP TABLE r1 AS
SELECT public.replace_league_schedule_draft(
  'c2000000-0000-4000-8000-000000000001', '2030', '{"a":1}'::jsonb,
  jsonb_build_array(pg_temp.draft_game(1, 2, '2031-03-01 14:00:00+00'),
                    pg_temp.draft_game(3, 4, '2031-03-01 14:00:00+00')),
  'c1000000-0000-4000-8000-000000000001') AS result;
CREATE TEMP TABLE draft AS SELECT (result->>'draft_id')::uuid AS id FROM r1;

SELECT is((SELECT (result->>'revision')::int FROM r1), 1,
  'replace on a league with no open draft opens one at revision 1');
SELECT is(
  (SELECT count(*)::int FROM public.league_schedule_draft_games WHERE draft_id = (SELECT id FROM draft)),
  2, 'the new draft holds the given games');

CREATE TEMP TABLE r2 AS
SELECT public.replace_league_schedule_draft(
  'c2000000-0000-4000-8000-000000000001', '2031', '{"b":2}'::jsonb,
  jsonb_build_array(pg_temp.draft_game(1, 2, '2031-03-02 14:00:00+00'),
                    pg_temp.draft_game(3, 4, '2031-03-02 14:00:00+00'),
                    pg_temp.draft_game(5, 6, '2031-03-02 14:00:00+00')),
  'c1000000-0000-4000-8000-000000000001') AS result;

SELECT is((SELECT result FROM r2),
  jsonb_build_object('draft_id', (SELECT id FROM draft), 'revision', 2),
  'replacing again keeps the open draft and bumps its revision');
SELECT ok(
  (SELECT season = '2031' AND settings = '{"b":2}'::jsonb
   FROM public.league_schedule_drafts WHERE id = (SELECT id FROM draft))
  AND (SELECT count(*) FROM public.league_schedule_draft_games WHERE draft_id = (SELECT id FROM draft)) = 3,
  'replace writes the season, the settings and only the new games');

SELECT throws_ok(
  $$SELECT public.replace_league_schedule_draft(
      'c2000000-0000-4000-8000-000000000001', '2032', '{"c":3}'::jsonb,
      jsonb_build_array(pg_temp.draft_game(1, 2, '2031-03-03 14:00:00+00'),
                        pg_temp.draft_game(3, 4, '2031-03-03 14:00:00+00') - 'starts_at'),
      'c1000000-0000-4000-8000-000000000001')$$,
  '23502', NULL, 'a replace with a game missing its start is refused');
SELECT ok(
  (SELECT season = '2031' AND settings = '{"b":2}'::jsonb AND revision = 2
   FROM public.league_schedule_drafts WHERE id = (SELECT id FROM draft))
  AND (SELECT count(*) FROM public.league_schedule_draft_games WHERE draft_id = (SELECT id FROM draft)) = 3,
  'the refused replace changes nothing');

CREATE TEMP TABLE s1 AS
SELECT public.save_league_schedule_draft_game(
  'c2000000-0000-4000-8000-000000000001', NULL,
  pg_temp.draft_game(1, 3, '2031-03-05 14:00:00+00')) AS result;

SELECT ok(
  (SELECT (result->>'revision')::int = 3 FROM s1)
  AND (SELECT count(*) FROM public.league_schedule_draft_games WHERE draft_id = (SELECT id FROM draft)) = 4,
  'saving a new draft game adds it and bumps the revision');

CREATE TEMP TABLE s2 AS
SELECT public.save_league_schedule_draft_game(
  'c2000000-0000-4000-8000-000000000001', (SELECT (result->>'draft_game_id')::uuid FROM s1),
  pg_temp.draft_game(1, 3, '2031-03-06 14:00:00+00'), (SELECT id FROM draft)) AS result;

SELECT ok(
  (SELECT s2.result = jsonb_build_object('draft_game_id', s1.result->>'draft_game_id', 'revision', 4)
   FROM s1, s2)
  AND (SELECT starts_at FROM public.league_schedule_draft_games
       WHERE id = (SELECT (result->>'draft_game_id')::uuid FROM s1)) = '2031-03-06 14:00:00+00'::timestamptz,
  'saving an existing draft game with the open draft''s id rewrites it and bumps the revision');
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.save_league_schedule_draft_game(
        'c2000000-0000-4000-8000-000000000001', NULL,
        pg_temp.draft_game(2, 4, '2031-03-07 14:00:00+00'), 'c0000000-0000-4000-8000-000000000098')$$),
  'draft_changed', 'saving a game checked against another draft is refused');
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.save_league_schedule_draft_game(
        'c2000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000099',
        pg_temp.draft_game(1, 3, '2031-03-06 14:00:00+00'))$$),
  'draft_game_not_found', 'saving a game that is not in the open draft is refused');
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.save_league_schedule_draft_game(
        'c2000000-0000-4000-8000-000000000002', NULL,
        pg_temp.draft_game(1, 3, '2031-03-06 14:00:00+00'))$$),
  'draft_not_open', 'saving a game in a league with no open draft is refused');
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.save_league_schedule_draft_game(
        'c2000000-0000-4000-8000-000000000001', NULL,
        pg_temp.draft_game(1, 3, '2031-03-06 14:00:00+00') - 'duration_minutes')$$),
  'invalid_draft_input', 'saving a game without its length is refused as invalid input');
SELECT ok(
  (SELECT revision = 4 FROM public.league_schedule_drafts WHERE id = (SELECT id FROM draft))
  AND (SELECT count(*) FROM public.league_schedule_draft_games WHERE draft_id = (SELECT id FROM draft)) = 4
  AND NOT EXISTS (SELECT 1 FROM public.league_schedule_drafts
                  WHERE league_id = 'c2000000-0000-4000-8000-000000000002'),
  'the refused saves change nothing');

SELECT is(
  pg_temp.error_hint(
    $$SELECT public.remove_league_schedule_draft_game(
        'c2000000-0000-4000-8000-000000000001', (SELECT (result->>'draft_game_id')::uuid FROM s1),
        'c0000000-0000-4000-8000-000000000098')$$),
  'draft_changed', 'removing a game checked against another draft is refused');
SELECT is(
  public.remove_league_schedule_draft_game(
    'c2000000-0000-4000-8000-000000000001', (SELECT (result->>'draft_game_id')::uuid FROM s1),
    (SELECT id FROM draft)),
  '{"revision": 5}'::jsonb,
  'removing a draft game with the open draft''s id bumps the revision once (the refused remove wrote nothing)');
SELECT is(
  (SELECT count(*)::int FROM public.league_schedule_draft_games WHERE draft_id = (SELECT id FROM draft)),
  3, 'the removed draft game is gone');
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.remove_league_schedule_draft_game(
        'c2000000-0000-4000-8000-000000000001', (SELECT (result->>'draft_game_id')::uuid FROM s1))$$),
  'draft_game_not_found', 'removing a game that is not in the open draft is refused');
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.remove_league_schedule_draft_game(
        'c2000000-0000-4000-8000-000000000002', (SELECT (result->>'draft_game_id')::uuid FROM s1))$$),
  'draft_not_open', 'removing a game in a league with no open draft is refused');
SELECT is(
  (SELECT revision FROM public.league_schedule_drafts WHERE id = (SELECT id FROM draft)),
  5, 'the refused removes change nothing');

-- create_league_games against the draft (season 2031, revision 5, three games).
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.create_league_games(
        'c2000000-0000-4000-8000-000000000001', '2031', 'c1000000-0000-4000-8000-000000000001',
        jsonb_build_array(pg_temp.game(1, 2, '2031-05-01 14:00:00+00'),
                          pg_temp.game(3, 4, '2031-05-01 14:00:00+00'),
                          pg_temp.game(5, 6, '2031-05-01 14:00:00+00')),
        (SELECT id FROM draft), 4)$$),
  'draft_changed', 'publishing a draft at a stale revision is refused');
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.create_league_games(
        'c2000000-0000-4000-8000-000000000001', '2031', 'c1000000-0000-4000-8000-000000000001',
        jsonb_build_array(pg_temp.game(1, 2, '2031-05-01 14:00:00+00'),
                          pg_temp.game(3, 4, '2031-05-01 14:00:00+00')),
        (SELECT id FROM draft), 5)$$),
  'draft_changed', 'publishing a game list whose length differs from the draft''s is refused');
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.create_league_games(
        'c2000000-0000-4000-8000-000000000001', '2031', 'c1000000-0000-4000-8000-000000000001',
        jsonb_build_array(pg_temp.game(1, 2, '2031-05-01 14:00:00+00')), NULL, 5)$$),
  'invalid_league_game_input', 'an expected revision without a draft is refused');
SELECT ok(
  (SELECT count(*) FROM public.league_games WHERE league_id = 'c2000000-0000-4000-8000-000000000001') = 0
  AND (SELECT status FROM public.league_schedule_drafts WHERE id = (SELECT id FROM draft)) = 'draft',
  'the refused publishes create nothing and leave the draft open');
SELECT lives_ok(
  $$SELECT public.create_league_games(
      'c2000000-0000-4000-8000-000000000001', '2031', 'c1000000-0000-4000-8000-000000000001',
      jsonb_build_array(pg_temp.game(1, 2, '2031-05-01 14:00:00+00'),
                        pg_temp.game(3, 4, '2031-05-01 14:00:00+00'),
                        pg_temp.game(5, 6, '2031-05-01 14:00:00+00')),
      (SELECT id FROM draft), 5)$$,
  'the reviewed draft at its revision publishes');
SELECT is(
  (SELECT status FROM public.league_schedule_drafts WHERE id = (SELECT id FROM draft)),
  'published', 'the published draft is closed');

SELECT is(
  public.discard_league_schedule_draft('c2000000-0000-4000-8000-000000000001', (SELECT id FROM draft), 5),
  '{"discarded": false}'::jsonb, 'discarding with no open draft answers discarded false');

CREATE TEMP TABLE r3 AS
SELECT public.replace_league_schedule_draft(
  'c2000000-0000-4000-8000-000000000001', '2032', '{}'::jsonb, '[]'::jsonb,
  'c1000000-0000-4000-8000-000000000001') AS result;

SELECT is(
  pg_temp.error_hint(
    $$SELECT public.discard_league_schedule_draft(
        'c2000000-0000-4000-8000-000000000001', (SELECT id FROM draft), 1)$$),
  'draft_changed', 'discarding a draft other than the open one is refused');
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.discard_league_schedule_draft(
        'c2000000-0000-4000-8000-000000000001', (SELECT (result->>'draft_id')::uuid FROM r3), 0)$$),
  'draft_changed', 'discarding the open draft at a stale revision is refused');
SELECT is(
  (SELECT status FROM public.league_schedule_drafts WHERE id = (SELECT (result->>'draft_id')::uuid FROM r3)),
  'draft', 'the refused discards leave the draft open');
SELECT is(
  public.discard_league_schedule_draft(
    'c2000000-0000-4000-8000-000000000001', (SELECT (result->>'draft_id')::uuid FROM r3), 1),
  '{"discarded": true}'::jsonb, 'the reviewed draft at its revision is discarded');
SELECT is(
  (SELECT status FROM public.league_schedule_drafts WHERE id = (SELECT (result->>'draft_id')::uuid FROM r3)),
  'discarded', 'the discarded draft is closed');

-- A draft whose field is switched off before it is published.
CREATE TEMP TABLE r4 AS
SELECT public.replace_league_schedule_draft(
  'c2000000-0000-4000-8000-000000000001', '2033', '{}'::jsonb,
  jsonb_build_array(pg_temp.draft_game(1, 2, '2033-05-01 14:00:00+00')
                    || jsonb_build_object('field_id', 'c6000000-0000-4000-8000-000000000010')),
  'c1000000-0000-4000-8000-000000000001') AS result;
UPDATE public.playing_fields SET is_active = false WHERE id = 'c6000000-0000-4000-8000-000000000010';

SELECT is(
  pg_temp.error_hint(
    $$SELECT public.create_league_games(
        'c2000000-0000-4000-8000-000000000001', '2033', 'c1000000-0000-4000-8000-000000000001',
        jsonb_build_array(pg_temp.game(1, 2, '2033-05-01 14:00:00+00', 'c6000000-0000-4000-8000-000000000010')),
        (SELECT (result->>'draft_id')::uuid FROM r4), 1)$$),
  'field_not_active', 'publishing a draft whose field was switched off is refused');
SELECT ok(
  NOT EXISTS (SELECT 1 FROM public.league_games WHERE season = '2033')
  AND (SELECT status FROM public.league_schedule_drafts WHERE id = (SELECT (result->>'draft_id')::uuid FROM r4)) = 'draft',
  'the refused publish creates nothing and leaves the draft open');
SELECT is(
  public.discard_league_schedule_draft(
    'c2000000-0000-4000-8000-000000000001', (SELECT (result->>'draft_id')::uuid FROM r4), NULL),
  '{"discarded": true}'::jsonb, 'discarding without a revision discards the reviewed draft');

-- ── B. update_league_game ────────────────────────────────────────────────────

DO $$
BEGIN
  PERFORM pg_temp.make('G1', pg_temp.game(1, 2, '2031-06-01 14:00:00+00', 'c6000000-0000-4000-8000-000000000001'));
  PERFORM pg_temp.make('G2', pg_temp.game(3, 4, '2031-06-01 14:00:00+00', 'c6000000-0000-4000-8000-000000000002'));
  PERFORM pg_temp.make('G3', pg_temp.game(5, 6, '2031-06-01 14:00:00+00'));
  PERFORM pg_temp.make('G4', pg_temp.game(1, 3, '2031-06-03 14:00:00+00'));
  PERFORM pg_temp.make('G5', pg_temp.game(5, 6, '2031-06-05 14:00:00+00', 'c6000000-0000-4000-8000-000000000009'));
  PERFORM pg_temp.make('R1', pg_temp.game(1, 2, '2031-07-10 14:00:00+00', 'c6000000-0000-4000-8000-000000000004'));
  PERFORM pg_temp.make('R2', pg_temp.game(3, 4, '2031-07-10 17:00:00+00', 'c6000000-0000-4000-8000-000000000004'));
  PERFORM pg_temp.make('Z1', pg_temp.game(5, 6, '2031-07-01 14:00:00+00', 'c6000000-0000-4000-8000-000000000005'));
  PERFORM pg_temp.make('A', pg_temp.game(1, 2, '2031-07-02 14:00:00+00', 'c6000000-0000-4000-8000-000000000006'));
  PERFORM pg_temp.make('B', pg_temp.game(3, 4, '2031-07-02 16:00:00+00', 'c6000000-0000-4000-8000-000000000006'));
  PERFORM pg_temp.make('R', pg_temp.game(1, 2, '2031-08-01 14:00:00+00', 'c6000000-0000-4000-8000-000000000007'));
  PERFORM pg_temp.make('RP', pg_temp.game(3, 4, '2031-09-01 14:00:00+00', 'c6000000-0000-4000-8000-000000000008'));
  PERFORM pg_temp.make('T', pg_temp.game(3, 5, '2031-09-01 12:00:00+00'));
END;
$$;

-- S: a league game on F7 without team rows (never rewritten), 13:00-14:00 UTC.
INSERT INTO public.league_games (league_id, season, home_team_id, away_team_id, scheduled_at, duration_minutes, field_id, time_zone)
VALUES ('c2000000-0000-4000-8000-000000000001', '2031',
        'c3000000-0000-4000-8000-000000000005', 'c3000000-0000-4000-8000-000000000006',
        '2031-08-01 13:00:00+00', 60, 'c6000000-0000-4000-8000-000000000007', 'America/Chicago');
-- A and B were entered in other zones (time_zone is not a guard column, so
-- this does not re-check the booking): 12:00 at UTC-2 and 10:00 at UTC-6.
UPDATE public.league_games SET time_zone = 'Etc/GMT+2' WHERE id = pg_temp.lg('A');
UPDATE public.league_games SET time_zone = 'Etc/GMT+6' WHERE id = pg_temp.lg('B');
UPDATE public.league_games SET status = 'cancelled' WHERE id = pg_temp.lg('G3');
UPDATE public.league_games SET status = 'completed' WHERE id = pg_temp.lg('R2');
UPDATE public.playing_fields SET is_active = false WHERE id = 'c6000000-0000-4000-8000-000000000009';

SELECT lives_ok(
  $$SELECT public.update_league_game(
      pg_temp.lg('G1'),
      '{"scheduled_at":"2031-06-02 15:00:00+00","duration_minutes":90,"venue_name":"New venue"}'::jsonb,
      '{"scheduled_at":"2031-06-02 15:00:00+00","venue_name":"New venue","address":null}'::jsonb)$$,
  'update_league_game edits a scheduled league game');
SELECT ok(
  (SELECT scheduled_at = '2031-06-02 15:00:00+00'::timestamptz AND duration_minutes = 90
          AND ends_at = '2031-06-02 16:30:00+00'::timestamptz AND venue_name = 'New venue'
          AND field_id = 'c6000000-0000-4000-8000-000000000001' AND time_zone = 'America/Chicago'
   FROM public.league_games WHERE id = pg_temp.lg('G1')),
  'the league game takes the keys present and keeps the others');
SELECT is(
  (SELECT count(*)::int FROM public.games
   WHERE league_game_id = pg_temp.lg('G1')
     AND scheduled_at = '2031-06-02 15:00:00+00'::timestamptz AND venue_name = 'New venue'
     AND address IS NULL AND place_id = 'place-sd-1' AND time_zone = 'America/Chicago'),
  2, 'both team rows take the game changes, a present null clearing the address');

SELECT is(
  pg_temp.error_hint(
    $$SELECT public.update_league_game(
        pg_temp.lg('G1'),
        '{"scheduled_at":"2031-06-03 15:00:00+00","venue_name":"Moved"}'::jsonb,
        '{"scheduled_at":"2031-06-03 15:00:00+00","venue_name":"Moved"}'::jsonb)$$),
  'team_double_booked', 'moving a game onto another game of one of its teams is refused');
SELECT ok(
  (SELECT scheduled_at = '2031-06-02 15:00:00+00'::timestamptz AND venue_name = 'New venue'
   FROM public.league_games WHERE id = pg_temp.lg('G1'))
  AND (SELECT count(*) FROM public.games
       WHERE league_game_id = pg_temp.lg('G1')
         AND scheduled_at = '2031-06-02 15:00:00+00'::timestamptz AND venue_name = 'New venue') = 2,
  'the refused edit changes none of the three rows');

SELECT lives_ok(
  $$SELECT public.update_league_game(
      pg_temp.lg('G2'), '{"field_id":null,"venue_name":null}'::jsonb, '{"venue_name":null}'::jsonb)$$,
  'a present null field_id takes a game off its field');
SELECT ok(
  (SELECT field_id IS NULL AND venue_name IS NULL FROM public.league_games WHERE id = pg_temp.lg('G2'))
  AND (SELECT count(*) FROM public.games
       WHERE league_game_id = pg_temp.lg('G2') AND venue_name IS NULL) = 2,
  'the field and venue are cleared');

SELECT is(
  pg_temp.error_hint(
    $$SELECT public.update_league_game('c0000000-0000-4000-8000-000000000099', '{}'::jsonb, '{}'::jsonb)$$),
  'league_game_not_found', 'editing a league game that does not exist is refused');
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.update_league_game(
        pg_temp.lg('G3'), '{"venue_name":"Elsewhere"}'::jsonb, '{}'::jsonb)$$),
  'league_game_not_editable', 'editing a cancelled league game is refused');

-- Inactive fields.
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.update_league_game(
        pg_temp.lg('G2'), '{"field_id":"c6000000-0000-4000-8000-000000000003"}'::jsonb, '{}'::jsonb)$$),
  'field_not_active', 'moving a game onto an inactive field is refused');
SELECT is(
  pg_temp.error_hint(
    $$INSERT INTO public.league_games (league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone)
      VALUES ('c2000000-0000-4000-8000-000000000001', '2031',
              'c3000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002',
              '2031-10-01 14:00:00+00', 'c6000000-0000-4000-8000-000000000003', 'America/Chicago')$$),
  'field_not_active', 'booking a game on an inactive field is refused');
SELECT ok(
  (SELECT field_id IS NULL FROM public.league_games WHERE id = pg_temp.lg('G2'))
  AND NOT EXISTS (SELECT 1 FROM public.league_games WHERE field_id = 'c6000000-0000-4000-8000-000000000003'),
  'the refused bookings change nothing');
SELECT lives_ok(
  $$SELECT public.update_league_game(
      pg_temp.lg('G5'), '{"scheduled_at":"2031-06-05 16:00:00+00"}'::jsonb,
      '{"scheduled_at":"2031-06-05 16:00:00+00"}'::jsonb)$$,
  'a time-only edit of a game on an inactive field is allowed');
SELECT is(
  (SELECT scheduled_at FROM public.league_games WHERE id = pg_temp.lg('G5')),
  '2031-06-05 16:00:00+00'::timestamptz, 'the game on the inactive field moves');

-- Bookings prepared before the field's zone changed (F1 is America/Chicago).
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.create_league_games(
        'c2000000-0000-4000-8000-000000000001', '2031', 'c1000000-0000-4000-8000-000000000001',
        jsonb_build_array(pg_temp.game(1, 2, '2031-10-05 14:00:00+00',
                                       'c6000000-0000-4000-8000-000000000001', 'America/Denver')))$$),
  'field_changed', 'creating a game in a zone other than its field''s is refused');
SELECT is(
  (SELECT count(*)::int FROM public.league_games WHERE scheduled_at = '2031-10-05 14:00:00+00'::timestamptz),
  0, 'the refused create writes nothing');
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.update_league_game(
        pg_temp.lg('G4'),
        '{"field_id":"c6000000-0000-4000-8000-000000000001","time_zone":"America/Denver","scheduled_at":"2031-10-06 14:00:00+00"}'::jsonb,
        '{"time_zone":"America/Denver","scheduled_at":"2031-10-06 14:00:00+00"}'::jsonb)$$),
  'field_changed', 'moving a game onto a field in another zone is refused');
SELECT ok(
  (SELECT field_id IS NULL AND time_zone = 'America/Chicago' AND scheduled_at = '2031-06-03 14:00:00+00'::timestamptz
   FROM public.league_games WHERE id = pg_temp.lg('G4'))
  AND (SELECT count(*) FROM public.games
       WHERE league_game_id = pg_temp.lg('G4') AND time_zone = 'America/Chicago'
         AND scheduled_at = '2031-06-03 14:00:00+00'::timestamptz) = 2,
  'the refused move changes none of the three rows');

-- G2 (no field, 2031-06-01) onto F1 over G1 (2031-06-02 15:00-16:30).
SELECT throws_ok(
  $$SELECT public.update_league_game(
      pg_temp.lg('G2'),
      '{"field_id":"c6000000-0000-4000-8000-000000000001","time_zone":"America/Chicago","scheduled_at":"2031-06-02 15:00:00+00"}'::jsonb,
      '{"scheduled_at":"2031-06-02 15:00:00+00"}'::jsonb)$$,
  '23P01', NULL, 'moving a game onto a booked field slot is refused');
SELECT ok(
  (SELECT field_id IS NULL AND scheduled_at = '2031-06-01 14:00:00+00'::timestamptz
   FROM public.league_games WHERE id = pg_temp.lg('G2'))
  AND (SELECT count(*) FROM public.games
       WHERE league_game_id = pg_temp.lg('G2') AND scheduled_at = '2031-06-01 14:00:00+00'::timestamptz) = 2,
  'the refused field move changes nothing');
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.update_league_game(pg_temp.lg('R2'), '{"venue_name":"Elsewhere"}'::jsonb, '{}'::jsonb)$$),
  'league_game_not_editable', 'editing a completed league game is refused');

-- ── C. Fields ────────────────────────────────────────────────────────────────

SELECT is(
  public.deactivate_playing_field('c6000000-0000-4000-8000-000000000001'),
  '{"deactivated": false, "scheduled_games": 1}'::jsonb,
  'deactivating a field with a scheduled future game is refused with the count');
SELECT ok(
  (SELECT is_active FROM public.playing_fields WHERE id = 'c6000000-0000-4000-8000-000000000001'),
  'the refused field stays active');
SELECT is(
  public.deactivate_playing_field('c6000000-0000-4000-8000-000000000002'),
  '{"deactivated": true, "scheduled_games": 0}'::jsonb,
  'a field with no scheduled future game is deactivated');
SELECT ok(
  NOT (SELECT is_active FROM public.playing_fields WHERE id = 'c6000000-0000-4000-8000-000000000002'),
  'the deactivated field is inactive');
SELECT is(
  pg_temp.error_hint($$SELECT public.deactivate_playing_field('c0000000-0000-4000-8000-000000000099')$$),
  'field_not_found', 'deactivating a field that does not exist is refused');

-- Rename F4: R1 is scheduled, R2 completed.
SELECT is(
  public.update_playing_field('c6000000-0000-4000-8000-000000000004',
    '{"name":"Diamond","park_name":"Central Park","address":"9 Elm St"}'::jsonb),
  '{"games_rewritten": 1}'::jsonb, 'renaming a field rewrites its one scheduled game');
SELECT is(
  (SELECT count(*)::int FROM public.games g
   JOIN public.league_games lg ON lg.id = g.league_game_id
   WHERE lg.id = pg_temp.lg('R1')
     AND lg.venue_name = 'Central Park – Diamond'
     AND g.venue_name = 'Central Park – Diamond' AND g.address = '9 Elm St'
     AND g.latitude IS NULL AND g.place_id IS NULL),
  2, 'the scheduled game and both its team rows take the new venue from the field');
SELECT ok(
  (SELECT venue_name = 'SD Park – Field 1' FROM public.league_games WHERE id = pg_temp.lg('R2'))
  AND (SELECT count(*) FROM public.games
       WHERE league_game_id = pg_temp.lg('R2')
         AND venue_name = 'SD Park – Field 1' AND address = '1 Main St, Springfield') = 2,
  'a completed game keeps its venue');

-- Zone change on F5: Z1 at 09:00 Chicago stays at 09:00, now New York.
SELECT is(
  public.update_playing_field('c6000000-0000-4000-8000-000000000005', '{"time_zone":"America/New_York"}'::jsonb),
  '{"games_rewritten": 1}'::jsonb, 'a zone change rewrites the field''s scheduled game');
SELECT ok(
  (SELECT scheduled_at = '2031-07-01 13:00:00+00'::timestamptz AND time_zone = 'America/New_York'
          AND (scheduled_at AT TIME ZONE 'America/New_York')::time = '09:00'::time
   FROM public.league_games WHERE id = pg_temp.lg('Z1')),
  'the game keeps 09:00 local in the new zone');
SELECT is(
  (SELECT count(*)::int FROM public.games
   WHERE league_game_id = pg_temp.lg('Z1')
     AND scheduled_at = '2031-07-01 13:00:00+00'::timestamptz AND time_zone = 'America/New_York'),
  2, 'both team rows move with it');

-- F6: A (12:00 at UTC-2) and B (10:00 at UTC-6) swap slots in New York time.
SELECT lives_ok(
  $$SELECT public.update_playing_field('c6000000-0000-4000-8000-000000000006',
      '{"time_zone":"America/New_York"}'::jsonb)$$,
  'two adjacent games that swap slots on a zone change do not collide');
SELECT ok(
  (SELECT scheduled_at = '2031-07-02 16:00:00+00'::timestamptz FROM public.league_games WHERE id = pg_temp.lg('A'))
  AND (SELECT scheduled_at = '2031-07-02 14:00:00+00'::timestamptz FROM public.league_games WHERE id = pg_temp.lg('B')),
  'each keeps its local clock time in the new zone');

-- F7: R moves from 14:00 to 13:00 UTC onto S (13:00-14:00), which does not move.
SELECT throws_ok(
  $$SELECT public.update_playing_field('c6000000-0000-4000-8000-000000000007',
      '{"time_zone":"America/New_York"}'::jsonb)$$,
  '23P01', NULL, 'a zone change that lands a game on another game on the field is refused');
SELECT ok(
  (SELECT time_zone = 'America/Chicago' FROM public.playing_fields WHERE id = 'c6000000-0000-4000-8000-000000000007')
  AND (SELECT scheduled_at = '2031-08-01 14:00:00+00'::timestamptz AND time_zone = 'America/Chicago'
       FROM public.league_games WHERE id = pg_temp.lg('R'))
  AND (SELECT count(*) FROM public.games
       WHERE league_game_id = pg_temp.lg('R') AND scheduled_at = '2031-08-01 14:00:00+00'::timestamptz) = 2,
  'the refused zone change leaves the field and its games unchanged');

-- F8: RP moves from 14:00 to 13:00 UTC onto T (team 3, 12:00-14:00, no field).
SELECT is(
  pg_temp.error_hint(
    $$SELECT public.update_playing_field('c6000000-0000-4000-8000-000000000008',
        '{"time_zone":"America/New_York"}'::jsonb)$$),
  'field_zone_change_overlap', 'a zone change that double-books a team is refused');
SELECT ok(
  (SELECT time_zone = 'America/Chicago' FROM public.playing_fields WHERE id = 'c6000000-0000-4000-8000-000000000008')
  AND (SELECT scheduled_at = '2031-09-01 14:00:00+00'::timestamptz FROM public.league_games WHERE id = pg_temp.lg('RP')),
  'the refused zone change leaves the field and its game unchanged');

SELECT is(
  pg_temp.error_hint($$SELECT public.update_playing_field('c0000000-0000-4000-8000-000000000099', '{}'::jsonb)$$),
  'field_not_found', 'editing a field that does not exist is refused');
SELECT throws_ok(
  $$SELECT public.update_playing_field('c6000000-0000-4000-8000-000000000005', '{"name":"field 6"}'::jsonb)$$,
  '23505', NULL, 'renaming a field to another active field''s name is refused');
SELECT is(
  public.update_playing_field('c6000000-0000-4000-8000-000000000001', '{"notes":"Gate code 1234"}'::jsonb),
  '{"games_rewritten": 0}'::jsonb, 'an edit that changes neither venue nor zone rewrites no game');

-- LX joins O: "Field 1" clashes; "Field 1 (Attach League)" is O's and
-- "... 2" is LX's own, so it becomes "... 3"; the others keep their names.
SELECT lives_ok(
  $$UPDATE public.leagues SET organization_id = 'c9000000-0000-4000-8000-000000000001'
    WHERE id = 'c2000000-0000-4000-8000-000000000003'$$,
  'a league with clashing field names joins an organization');
SELECT is(
  (SELECT array_agg(name ORDER BY id) FROM public.playing_fields
   WHERE id IN ('c6000000-0000-4000-8000-000000000021', 'c6000000-0000-4000-8000-000000000022',
                'c6000000-0000-4000-8000-000000000023')
     AND organization_id = 'c9000000-0000-4000-8000-000000000001' AND league_id IS NULL),
  ARRAY['Field 1 (Attach League) 3', 'Field 1 (Attach League) 2', 'Field 3'],
  'a clashing field takes the first unused name; the others keep theirs');

UPDATE public.leagues SET organization_id = 'c9000000-0000-4000-8000-000000000001'
WHERE id = 'c2000000-0000-4000-8000-000000000002';
INSERT INTO public.league_games (league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone) VALUES
  ('c2000000-0000-4000-8000-000000000003', '2031',
   'c3000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002',
   '2031-11-01 14:00:00+00', 'c6000000-0000-4000-8000-000000000011', 'America/Chicago'),
  ('c2000000-0000-4000-8000-000000000002', '2031',
   'c3000000-0000-4000-8000-000000000003', 'c3000000-0000-4000-8000-000000000004',
   '2031-11-02 14:00:00+00', 'c6000000-0000-4000-8000-000000000011', 'America/Chicago');
SELECT is(
  public.deactivate_playing_field('c6000000-0000-4000-8000-000000000011'),
  '{"deactivated": false, "scheduled_games": 2}'::jsonb,
  'a shared organization field counts the scheduled games of every league on it');

-- ── Privileges ───────────────────────────────────────────────────────────────

SELECT ok(
  NOT has_function_privilege('authenticated', 'public.replace_league_schedule_draft(uuid, text, jsonb, jsonb, uuid)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.save_league_schedule_draft_game(uuid, uuid, jsonb, uuid)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.remove_league_schedule_draft_game(uuid, uuid, uuid)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.discard_league_schedule_draft(uuid, uuid, integer)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.create_league_games(uuid, text, uuid, jsonb, uuid, integer)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.update_league_game(uuid, jsonb, jsonb)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.deactivate_playing_field(uuid)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.update_playing_field(uuid, jsonb)', 'execute')
  AND NOT has_function_privilege('anon', 'public.update_league_game(uuid, jsonb, jsonb)', 'execute')
  AND has_function_privilege('service_role', 'public.update_league_game(uuid, jsonb, jsonb)', 'execute'),
  'only the service role may execute the write functions');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c1000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$SELECT public.deactivate_playing_field('c6000000-0000-4000-8000-000000000004')$$,
  '42501', NULL, 'a league admin cannot call deactivate_playing_field directly');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
