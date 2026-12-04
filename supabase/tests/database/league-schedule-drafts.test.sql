BEGIN;
SELECT plan(33);

-- Users: 1 league admin of L, 2 no league seat.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('b1000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'schedule-drafts-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 2) AS n
ON CONFLICT (id) DO NOTHING;

-- League L that schedules its own games, in its own automatic organization.
INSERT INTO public.leagues (id, name, slug, created_by, schedules_games)
VALUES ('b2000000-0000-4000-8000-000000000001', 'SD League', 'sd-league-test',
        'b1000000-0000-4000-8000-000000000001', true);

INSERT INTO public.league_staff (league_id, user_id, role)
VALUES ('b2000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'league_admin');

-- Teams 1-6; 1-4 get a season and a league roster record, 5-6 only hold the
-- existing field booking.
INSERT INTO public.teams (id, name, created_by)
SELECT ('b3000000-0000-4000-8000-00000000000' || n)::uuid, 'SD Team ' || n,
       'b1000000-0000-4000-8000-000000000001'
FROM generate_series(1, 6) AS n;

INSERT INTO public.seasons (id, team_id, name, start_date)
SELECT ('b4000000-0000-4000-8000-00000000000' || n)::uuid,
       ('b3000000-0000-4000-8000-00000000000' || n)::uuid, '2030', '2030-03-01'
FROM generate_series(1, 4) AS n;

INSERT INTO public.opponent_teams (id, league_id, linked_team_id, name, team_id)
SELECT ('b5000000-0000-4000-8000-00000000000' || n)::uuid, 'b2000000-0000-4000-8000-000000000001',
       ('b3000000-0000-4000-8000-00000000000' || n)::uuid, 'SD Team ' || n, NULL
FROM generate_series(1, 4) AS n;

-- Field F of L's organization, booked 2030-07-01 12:00-14:00 by teams 5 and 6.
INSERT INTO public.playing_fields (id, organization_id, name, time_zone)
VALUES ('b6000000-0000-4000-8000-000000000001',
        (SELECT organization_id FROM public.leagues WHERE id = 'b2000000-0000-4000-8000-000000000001'),
        'Field 1', 'America/Chicago');

INSERT INTO public.league_games (league_id, season, home_team_id, away_team_id, scheduled_at, field_id, time_zone)
VALUES ('b2000000-0000-4000-8000-000000000001', 'booking',
        'b3000000-0000-4000-8000-000000000005', 'b3000000-0000-4000-8000-000000000006',
        '2030-07-01 12:00:00+00', 'b6000000-0000-4000-8000-000000000001', 'America/Chicago');

-- One p_games element: team p_home hosts team p_away for 120 minutes.
CREATE FUNCTION pg_temp.game(p_home int, p_away int, p_at text, p_field uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT jsonb_build_object(
    'home_team_id', 'b3000000-0000-4000-8000-00000000000' || p_home,
    'away_team_id', 'b3000000-0000-4000-8000-00000000000' || p_away,
    'scheduled_at', p_at,
    'time_zone', 'America/Chicago',
    'duration_minutes', 120,
    'field_id', p_field,
    'venue_name', 'SD Park – Field 1',
    'address', '1 Main St, Springfield',
    'latitude', 41.5,
    'longitude', -90.5,
    'place_id', 'place-sd-1',
    'home_season_id', 'b4000000-0000-4000-8000-00000000000' || p_home,
    'away_season_id', 'b4000000-0000-4000-8000-00000000000' || p_away,
    'home_opponent_team_id', 'b5000000-0000-4000-8000-00000000000' || p_away,
    'away_opponent_team_id', 'b5000000-0000-4000-8000-00000000000' || p_home
  );
$$;

-- "HINT|DETAIL" of the error a statement raises, NULL when it succeeds.
CREATE FUNCTION pg_temp.error_hint_detail(p_sql text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_hint text;
  v_detail text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT, v_detail = PG_EXCEPTION_DETAIL;
  RETURN coalesce(v_hint, '') || '|' || coalesce(v_detail, '');
END;
$$;

-- Drafts: one open draft per league.
INSERT INTO public.league_schedule_drafts (id, league_id, season, settings, created_by)
VALUES ('b7000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', '2030',
        '{}'::jsonb, 'b1000000-0000-4000-8000-000000000001');

SELECT throws_ok(
  $$INSERT INTO public.league_schedule_drafts (league_id, season, settings)
    VALUES ('b2000000-0000-4000-8000-000000000001', '2030', '{}'::jsonb)$$,
  '23505', NULL, 'a second open draft for one league is refused');
SELECT lives_ok(
  $$INSERT INTO public.league_schedule_drafts (league_id, season, settings, status)
    VALUES ('b2000000-0000-4000-8000-000000000001', '2029', '{}'::jsonb, 'discarded')$$,
  'a discarded draft sits beside the open one');

INSERT INTO public.league_schedule_draft_games (draft_id, home_team_id, away_team_id, field_id, starts_at, duration_minutes)
VALUES ('b7000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000001',
        'b3000000-0000-4000-8000-000000000002', 'b6000000-0000-4000-8000-000000000001',
        '2030-06-01 09:00:00+00', 120),
       -- Publishing needs one draft game per created game (create_league_games
       -- refuses a count mismatch with draft_changed since 20261130000003).
       ('b7000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000003',
        'b3000000-0000-4000-8000-000000000004', NULL, '2030-06-01 09:00:00+00', 120),
       ('b7000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000001',
        'b3000000-0000-4000-8000-000000000003', 'b6000000-0000-4000-8000-000000000001',
        '2030-06-01 11:00:00+00', 120);

SELECT throws_ok(
  $$INSERT INTO public.league_schedule_draft_games (draft_id, home_team_id, away_team_id, starts_at, duration_minutes)
    VALUES ('b7000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000001',
            'b3000000-0000-4000-8000-000000000001', '2030-06-01 09:00:00+00', 120)$$,
  '23514', NULL, 'a draft game with one team on both sides is refused');

-- Three valid games, publishing the draft.
CREATE TEMP TABLE created AS
SELECT public.create_league_games(
  'b2000000-0000-4000-8000-000000000001', '2030', 'b1000000-0000-4000-8000-000000000001',
  jsonb_build_array(
    pg_temp.game(1, 2, '2030-06-01 09:00:00+00', 'b6000000-0000-4000-8000-000000000001'),
    pg_temp.game(3, 4, '2030-06-01 09:00:00+00'),
    pg_temp.game(1, 3, '2030-06-01 11:00:00+00', 'b6000000-0000-4000-8000-000000000001')
  ),
  'b7000000-0000-4000-8000-000000000001'
) AS result;

CREATE TEMP TABLE created_games AS
SELECT (r.value->>'league_game_id')::uuid AS league_game_id,
       (r.value->>'home_game_id')::uuid AS home_game_id,
       (r.value->>'away_game_id')::uuid AS away_game_id,
       r.ordinality AS game_index
FROM created, jsonb_array_elements(created.result) WITH ORDINALITY AS r(value, ordinality);

SELECT is((SELECT count(*)::int FROM created_games), 3, 'the function returns one entry per game');
SELECT is(
  (SELECT count(*)::int FROM public.league_games
   WHERE league_id = 'b2000000-0000-4000-8000-000000000001' AND season = '2030'),
  3, 'three league games are created');
SELECT is(
  (SELECT count(*)::int FROM public.games g JOIN created_games c ON c.league_game_id = g.league_game_id),
  6, 'six team games rows are created');
SELECT is(
  (SELECT array_agg(lg.home_team_id::text || '>' || lg.away_team_id::text ORDER BY c.game_index)
   FROM created_games c JOIN public.league_games lg ON lg.id = c.league_game_id),
  ARRAY[
    'b3000000-0000-4000-8000-000000000001>b3000000-0000-4000-8000-000000000002',
    'b3000000-0000-4000-8000-000000000003>b3000000-0000-4000-8000-000000000004',
    'b3000000-0000-4000-8000-000000000001>b3000000-0000-4000-8000-000000000003'
  ],
  'the result is in input order');
SELECT is(
  (SELECT count(*)::int FROM created_games c
   JOIN public.league_games lg ON lg.id = c.league_game_id
   WHERE lg.home_game_id = c.home_game_id AND lg.away_game_id = c.away_game_id
     AND lg.created_by = 'b1000000-0000-4000-8000-000000000001'
     AND lg.venue_name = 'SD Park – Field 1'
     AND lg.time_zone = 'America/Chicago'
     AND lg.duration_minutes = 120
     AND lg.ends_at = lg.scheduled_at + interval '2 hours'),
  3, 'each league game is back-linked to its two games rows and carries the venue and length');
SELECT is(
  (SELECT count(*)::int FROM created_games c
   JOIN public.games h ON h.id = c.home_game_id
   JOIN public.games a ON a.id = c.away_game_id
   WHERE h.paired_game_id = a.id AND a.paired_game_id = h.id
     AND h.location_type = 'home' AND h.scorer_side = 'home'
     AND a.location_type = 'away' AND a.scorer_side = 'away'),
  3, 'home and away rows are paired with their sides');
SELECT is(
  (SELECT count(*)::int FROM created_games c
   JOIN public.league_games lg ON lg.id = c.league_game_id
   JOIN public.games h ON h.id = c.home_game_id
   JOIN public.games a ON a.id = c.away_game_id
   JOIN public.opponent_teams hr ON hr.id = h.opponent_team_id
   JOIN public.opponent_teams ar ON ar.id = a.opponent_team_id
   JOIN public.teams home_t ON home_t.id = lg.home_team_id
   JOIN public.teams away_t ON away_t.id = lg.away_team_id
   WHERE h.team_id = lg.home_team_id AND a.team_id = lg.away_team_id
     AND hr.linked_team_id = lg.away_team_id AND ar.linked_team_id = lg.home_team_id
     AND h.opponent_name = away_t.name AND a.opponent_name = home_t.name
     AND h.season_id = ('b4000000-0000-4000-8000-00000000000' || right(home_t.id::text, 1))::uuid
     AND a.season_id = ('b4000000-0000-4000-8000-00000000000' || right(away_t.id::text, 1))::uuid),
  3, 'each row is its own team''s, with its season and the other team''s roster record and name');
SELECT is(
  (SELECT count(*)::int FROM public.games g JOIN created_games c ON c.league_game_id = g.league_game_id
   WHERE g.address = '1 Main St, Springfield' AND g.latitude = 41.5 AND g.longitude = -90.5
     AND g.place_id = 'place-sd-1' AND g.venue_name = 'SD Park – Field 1'
     AND g.time_zone = 'America/Chicago' AND g.status = 'scheduled'
     AND g.neutral_home_team IS NULL
     AND g.created_by = 'b1000000-0000-4000-8000-000000000001'),
  6, 'every games row carries the venue, address and coordinates');
SELECT is(
  (SELECT count(*)::int FROM public.league_games lg JOIN created_games c ON c.league_game_id = lg.id
   WHERE lg.field_id = 'b6000000-0000-4000-8000-000000000001'),
  2, 'the field is set on the games that have one');
SELECT is(
  (SELECT status FROM public.league_schedule_drafts WHERE id = 'b7000000-0000-4000-8000-000000000001'),
  'published', 'the draft ends published');
SELECT ok(
  (SELECT published_at IS NOT NULL FROM public.league_schedule_drafts WHERE id = 'b7000000-0000-4000-8000-000000000001'),
  'the draft records when it was published');

-- A batch whose third game clashes with the booking on F: nothing is created.
SELECT throws_ok(
  $$SELECT public.create_league_games(
      'b2000000-0000-4000-8000-000000000001', '2030', 'b1000000-0000-4000-8000-000000000001',
      jsonb_build_array(
        pg_temp.game(1, 2, '2030-07-02 09:00:00+00', 'b6000000-0000-4000-8000-000000000001'),
        pg_temp.game(3, 4, '2030-07-02 09:00:00+00'),
        pg_temp.game(2, 4, '2030-07-01 12:30:00+00', 'b6000000-0000-4000-8000-000000000001')
      ))$$,
  '23P01', NULL, 'a batch with a game on a booked field is refused');
SELECT is(
  (SELECT count(*)::int FROM public.league_games WHERE league_id = 'b2000000-0000-4000-8000-000000000001'),
  4, 'the refused batch leaves no league games');
SELECT is(
  (SELECT count(*)::int FROM public.games g
   JOIN public.league_games lg ON lg.id = g.league_game_id
   WHERE lg.league_id = 'b2000000-0000-4000-8000-000000000001'),
  6, 'the refused batch leaves no games rows');

-- A team double-booked within one batch, and against an earlier call.
SELECT is(
  pg_temp.error_hint_detail(
    $$SELECT public.create_league_games(
        'b2000000-0000-4000-8000-000000000001', '2030', 'b1000000-0000-4000-8000-000000000001',
        jsonb_build_array(
          pg_temp.game(1, 2, '2030-08-01 09:00:00+00'),
          pg_temp.game(3, 1, '2030-08-01 10:00:00+00')
        ))$$),
  'team_double_booked|1',
  'a team in two overlapping games of one batch is refused, naming the second');
SELECT is(
  pg_temp.error_hint_detail(
    $$SELECT public.create_league_games(
        'b2000000-0000-4000-8000-000000000001', '2030', 'b1000000-0000-4000-8000-000000000001',
        jsonb_build_array(pg_temp.game(4, 2, '2030-06-01 10:00:00+00')))$$),
  'team_double_booked|0',
  'a team already in a league game at that time is refused');
SELECT is(
  (SELECT count(*)::int FROM public.league_games WHERE league_id = 'b2000000-0000-4000-8000-000000000001'),
  4, 'the double-booked batches leave no league games');
SELECT is(
  (SELECT count(*)::int FROM public.games g
   JOIN public.league_games lg ON lg.id = g.league_game_id
   WHERE lg.league_id = 'b2000000-0000-4000-8000-000000000001'),
  6, 'the double-booked batches leave no games rows');

-- A game without either team's roster record is refused.
SELECT is(
  pg_temp.error_hint_detail(
    $$SELECT public.create_league_games(
        'b2000000-0000-4000-8000-000000000001', '2030', 'b1000000-0000-4000-8000-000000000001',
        jsonb_build_array(pg_temp.game(1, 2, '2030-10-01 09:00:00+00') - 'home_opponent_team_id'))$$),
  'invalid_league_game_input|0',
  'a game without the home row''s roster record is refused');
SELECT is(
  pg_temp.error_hint_detail(
    $$SELECT public.create_league_games(
        'b2000000-0000-4000-8000-000000000001', '2030', 'b1000000-0000-4000-8000-000000000001',
        jsonb_build_array(
          pg_temp.game(1, 2, '2030-10-01 09:00:00+00'),
          pg_temp.game(3, 4, '2030-10-01 09:00:00+00') - 'away_opponent_team_id'
        ))$$),
  'invalid_league_game_input|1',
  'a game without the away row''s roster record is refused');

-- A cancelled game frees its teams.
UPDATE public.league_games SET status = 'cancelled'
WHERE id = (SELECT league_game_id FROM created_games WHERE game_index = 1);
SELECT lives_ok(
  $$SELECT public.create_league_games(
      'b2000000-0000-4000-8000-000000000001', '2030', 'b1000000-0000-4000-8000-000000000001',
      jsonb_build_array(pg_temp.game(2, 1, '2030-06-01 08:00:00+00')))$$,
  'a cancelled game does not block its teams');

-- The draft is no longer open.
SELECT is(
  pg_temp.error_hint_detail(
    $$SELECT public.create_league_games(
        'b2000000-0000-4000-8000-000000000001', '2030', 'b1000000-0000-4000-8000-000000000001',
        jsonb_build_array(pg_temp.game(1, 2, '2030-09-01 09:00:00+00')),
        'b7000000-0000-4000-8000-000000000001')$$),
  'draft_not_open|',
  'publishing a draft that is not open is refused');

-- A draft of another season, or of another league, cannot be published into
-- this league's season; the draft stays open.
INSERT INTO public.league_schedule_drafts (id, league_id, season, settings, created_by)
VALUES ('b7000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-000000000001', '2031',
        '{}'::jsonb, 'b1000000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, schedules_games)
VALUES ('b2000000-0000-4000-8000-000000000002', 'SD Other League', 'sd-other-league-test',
        'b1000000-0000-4000-8000-000000000002', true);
INSERT INTO public.league_schedule_drafts (id, league_id, season, settings, created_by)
VALUES ('b7000000-0000-4000-8000-000000000003', 'b2000000-0000-4000-8000-000000000002', '2030',
        '{}'::jsonb, 'b1000000-0000-4000-8000-000000000002');
SELECT is(
  pg_temp.error_hint_detail(
    $$SELECT public.create_league_games(
        'b2000000-0000-4000-8000-000000000001', '2030', 'b1000000-0000-4000-8000-000000000001',
        jsonb_build_array(pg_temp.game(1, 2, '2030-09-01 09:00:00+00')),
        'b7000000-0000-4000-8000-000000000002')$$),
  'invalid_league_game_input|',
  'publishing a draft into a season other than its own is refused');
SELECT is(
  pg_temp.error_hint_detail(
    $$SELECT public.create_league_games(
        'b2000000-0000-4000-8000-000000000001', '2030', 'b1000000-0000-4000-8000-000000000001',
        jsonb_build_array(pg_temp.game(1, 2, '2030-09-01 09:00:00+00')),
        'b7000000-0000-4000-8000-000000000003')$$),
  'invalid_league_game_input|',
  'publishing another league''s draft is refused');
SELECT is(
  (SELECT array_agg(status ORDER BY id) FROM public.league_schedule_drafts
   WHERE id IN ('b7000000-0000-4000-8000-000000000002', 'b7000000-0000-4000-8000-000000000003')),
  ARRAY['draft', 'draft'],
  'the refused drafts stay open');

-- Privileges and RLS.
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.create_league_games(uuid, text, uuid, jsonb, uuid, integer)', 'execute')
  AND NOT has_function_privilege('anon', 'public.create_league_games(uuid, text, uuid, jsonb, uuid, integer)', 'execute'),
  'neither anon nor authenticated may execute create_league_games');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'b1000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$SELECT public.create_league_games(
      'b2000000-0000-4000-8000-000000000001', '2030', 'b1000000-0000-4000-8000-000000000001', '[]'::jsonb)$$,
  '42501', NULL, 'a league admin cannot call create_league_games directly');
SELECT is(
  (SELECT count(*)::int FROM public.league_schedule_drafts)
    + (SELECT count(*)::int FROM public.league_schedule_draft_games),
  6, 'league staff read their league''s drafts (three) and draft games (three)');
SELECT throws_ok(
  $$INSERT INTO public.league_schedule_drafts (league_id, season, settings)
    VALUES ('b2000000-0000-4000-8000-000000000001', '2031', '{}'::jsonb)$$,
  '42501', NULL, 'league staff cannot write a draft directly');
SELECT set_config('request.jwt.claim.sub', 'b1000000-0000-4000-8000-000000000002', true);
SELECT is(
  (SELECT count(*)::int FROM public.league_schedule_drafts)
    + (SELECT count(*)::int FROM public.league_schedule_draft_games),
  0, 'a user with no league seat reads no drafts');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
