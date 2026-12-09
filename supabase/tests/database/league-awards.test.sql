BEGIN;
SELECT plan(33);

-- Users: 1 creator and league admin; 2 entered winners and later deletes their account.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('e1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'league-awards-1@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now()),
       ('e1000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000',
        'league-awards-2@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

-- Leagues: 1 for the rules, 2 for the limit and ordering.
INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('e2000000-0000-4000-8000-000000000001', 'Awards League', 'awards-league-test',
   'e1000000-0000-4000-8000-000000000001'),
  ('e2000000-0000-4000-8000-000000000002', 'Awards League Two', 'awards-league-two-test',
   'e1000000-0000-4000-8000-000000000001');

-- Teams: 1 has the players, 2 wins a team award and is then deleted.
INSERT INTO public.teams (id, name, created_by) VALUES
  ('e3000000-0000-4000-8000-000000000001', 'Awards Team One', 'e1000000-0000-4000-8000-000000000001'),
  ('e3000000-0000-4000-8000-000000000002', 'Awards Team Two', 'e1000000-0000-4000-8000-000000000001');

INSERT INTO public.opponent_teams (id, name, league_id, is_historical) VALUES
  ('e5000000-0000-4000-8000-000000000001', 'Eastside Expos', 'e2000000-0000-4000-8000-000000000001', true);

INSERT INTO public.players (id, team_id, first_name, last_name) VALUES
  ('e4000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001', 'Derek', 'Chen'),
  ('e4000000-0000-4000-8000-000000000002', 'e3000000-0000-4000-8000-000000000001', 'Ana', 'Ruiz'),
  ('e4000000-0000-4000-8000-000000000003', 'e3000000-0000-4000-8000-000000000001', 'Bo', 'Park');

-- 1-2: every league has its built-in champion row.
SELECT results_eq(
  $$SELECT name, recipient, is_champion FROM public.league_awards
    WHERE league_id = 'e2000000-0000-4000-8000-000000000001'$$,
  $$VALUES ('League Champion'::text, 'team'::text, true)$$,
  'a new league gets exactly one League Champion award');
SELECT is(
  (SELECT count(*)::integer FROM public.leagues l
   WHERE NOT EXISTS (SELECT 1 FROM public.league_awards a WHERE a.league_id = l.id AND a.is_champion)),
  0, 'no league lacks a champion award (backfill and trigger)');

-- 3-5: the champion row is built in.
SELECT throws_ok(
  $$DELETE FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND is_champion$$,
  'P0001', 'League Champion is built in and can''t be changed or deleted.', 'the champion award cannot be deleted');
SELECT throws_ok(
  $$UPDATE public.league_awards SET name = 'Champs' WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND is_champion$$,
  'P0001', 'League Champion is built in and can''t be changed or deleted.', 'the champion award cannot be renamed');
SELECT throws_ok(
  $$UPDATE public.league_awards SET recipient = 'player' WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND is_champion$$,
  'P0001', 'League Champion is built in and can''t be changed or deleted.', 'the champion award cannot be retyped');

-- Custom awards in league 1: MVP (player), Sportsmanship (team), Empty (player, no winners).
SELECT lives_ok(
  $$SELECT public.insert_league_award('e2000000-0000-4000-8000-000000000001', 'MVP', '', 'player', 'e1000000-0000-4000-8000-000000000001')$$,
  'insert_league_award adds a player award');
SELECT public.insert_league_award('e2000000-0000-4000-8000-000000000001', 'Sportsmanship', '', 'team', NULL);
SELECT public.insert_league_award('e2000000-0000-4000-8000-000000000001', 'Empty', '', 'player', NULL);

-- 7-8: names are unique per league whatever the case, League Champion included.
SELECT throws_ok(
  $$SELECT public.insert_league_award('e2000000-0000-4000-8000-000000000001', 'mvp', '', 'player', NULL)$$,
  '23505', NULL, 'an award name differing only in case is refused');
SELECT throws_ok(
  $$SELECT public.insert_league_award('e2000000-0000-4000-8000-000000000001', 'league champion', '', 'team', NULL)$$,
  '23505', NULL, 'a custom award cannot reuse the champion name');

-- Winners.
INSERT INTO public.league_award_winners (id, league_id, award_id, season, team_id, team_name, note)
SELECT 'e6000000-0000-4000-8000-000000000001', league_id, id, '2025 Summer',
       'e3000000-0000-4000-8000-000000000001', 'Awards Team One', '18-4'
FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND is_champion;

-- 9: one champion per season.
SELECT throws_ok(
  $$INSERT INTO public.league_award_winners (league_id, award_id, season, opponent_team_id, team_name)
    SELECT league_id, id, '2025 Summer', 'e5000000-0000-4000-8000-000000000001', 'Eastside Expos'
    FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND is_champion$$,
  '23505', NULL, 'a second champion for the same season is refused');
SELECT is(
  (SELECT award_is_champion FROM public.league_award_winners WHERE id = 'e6000000-0000-4000-8000-000000000001'),
  true, 'a champion winner is marked from its award');

-- 11-14: winner shape.
SELECT throws_ok(
  $$INSERT INTO public.league_award_winners (league_id, award_id, season, team_id, team_name)
    SELECT league_id, id, '2025 Summer', 'e3000000-0000-4000-8000-000000000001', 'Awards Team One'
    FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND name = 'MVP'$$,
  'P0001', 'A player award needs a player, and a team award no player, and every winner one team.',
  'a player award winner without a player is refused');
SELECT throws_ok(
  $$INSERT INTO public.league_award_winners (league_id, award_id, season, player_id, player_name, team_id, team_name)
    SELECT league_id, id, '2025 Summer', 'e4000000-0000-4000-8000-000000000001', 'Derek Chen',
           'e3000000-0000-4000-8000-000000000001', 'Awards Team One'
    FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND name = 'Sportsmanship'$$,
  'P0001', 'A player award needs a player, and a team award no player, and every winner one team.',
  'a team award winner with a player is refused');
SELECT throws_ok(
  $$INSERT INTO public.league_award_winners (league_id, award_id, season, team_id, opponent_team_id, team_name)
    SELECT league_id, id, '2025 Summer', 'e3000000-0000-4000-8000-000000000001',
           'e5000000-0000-4000-8000-000000000001', 'Both'
    FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND name = 'Sportsmanship'$$,
  'P0001', 'A player award needs a player, and a team award no player, and every winner one team.',
  'a winner on two teams is refused');
SELECT throws_ok(
  $$INSERT INTO public.league_award_winners (league_id, award_id, season, team_name)
    SELECT league_id, id, '2025 Summer', 'Nobody'
    FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND name = 'Sportsmanship'$$,
  'P0001', 'A player award needs a player, and a team award no player, and every winner one team.',
  'a winner with no team is refused');

-- 15: a winner belongs to its award's league.
SELECT throws_ok(
  $$INSERT INTO public.league_award_winners (league_id, award_id, season, team_id, team_name)
    SELECT 'e2000000-0000-4000-8000-000000000002', id, '2025 Summer', 'e3000000-0000-4000-8000-000000000001', 'Awards Team One'
    FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND name = 'Sportsmanship'$$,
  'P0001', 'A winner must be in its award''s league.', 'a winner in another league than its award is refused');

-- Valid winners: two MVPs, a team award.
INSERT INTO public.league_award_winners (id, league_id, award_id, season, player_id, player_name, team_id, team_name, created_by)
SELECT ('e6000000-0000-4000-8000-00000000001' || n)::uuid, a.league_id, a.id, '2025 Summer',
       ('e4000000-0000-4000-8000-00000000000' || n)::uuid, p.first_name || ' ' || p.last_name,
       'e3000000-0000-4000-8000-000000000001', 'Awards Team One', 'e1000000-0000-4000-8000-000000000002'
FROM public.league_awards a
CROSS JOIN generate_series(1, 3) AS n
JOIN public.players p ON p.id = ('e4000000-0000-4000-8000-00000000000' || n)::uuid
WHERE a.league_id = 'e2000000-0000-4000-8000-000000000001' AND a.name = 'MVP';
INSERT INTO public.league_award_winners (id, league_id, award_id, season, team_id, team_name, created_by)
SELECT 'e6000000-0000-4000-8000-000000000021', league_id, id, '2025 Summer',
       'e3000000-0000-4000-8000-000000000002', 'Awards Team Two', 'e1000000-0000-4000-8000-000000000002'
FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND name = 'Sportsmanship';

-- 16-17: duplicates.
SELECT throws_ok(
  $$INSERT INTO public.league_award_winners (league_id, award_id, season, player_id, player_name, team_id, team_name)
    SELECT league_id, id, '2025 Summer', 'e4000000-0000-4000-8000-000000000001', 'Derek Chen',
           'e3000000-0000-4000-8000-000000000001', 'Awards Team One'
    FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND name = 'MVP'$$,
  '23505', NULL, 'a player cannot win the same award twice in a season');
SELECT throws_ok(
  $$INSERT INTO public.league_award_winners (league_id, award_id, season, team_id, team_name)
    SELECT league_id, id, '2025 Summer', 'e3000000-0000-4000-8000-000000000002', 'Awards Team Two'
    FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND name = 'Sportsmanship'$$,
  '23505', NULL, 'a team cannot win the same team award twice in a season');

-- 18-19: Given to locks once an award has winners.
SELECT throws_ok(
  $$UPDATE public.league_awards SET recipient = 'team'
    WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND name = 'MVP'$$,
  'P0001', 'An award''s “Given to” can''t change once it has winners.', 'a won award cannot change recipient');
SELECT lives_ok(
  $$UPDATE public.league_awards SET recipient = 'team'
    WHERE league_id = 'e2000000-0000-4000-8000-000000000001' AND name = 'Empty'$$,
  'an award without winners can change recipient');

-- 20-21: deleted players and teams leave the winner with its name copy.
DELETE FROM public.players WHERE id IN ('e4000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000002');
SELECT results_eq(
  $$SELECT player_id, player_name FROM public.league_award_winners
    WHERE id IN ('e6000000-0000-4000-8000-000000000011', 'e6000000-0000-4000-8000-000000000012') ORDER BY id$$,
  $$VALUES (NULL::uuid, 'Derek Chen'::text), (NULL::uuid, 'Ana Ruiz'::text)$$,
  'deleting two winning players of one team keeps both winners with their names');
DELETE FROM public.teams WHERE id = 'e3000000-0000-4000-8000-000000000002';
SELECT results_eq(
  $$SELECT team_id, team_name FROM public.league_award_winners WHERE id = 'e6000000-0000-4000-8000-000000000021'$$,
  $$VALUES (NULL::uuid, 'Awards Team Two'::text)$$,
  'deleting a winning team keeps the winner with its name');

-- 22-23: deleting the account that entered winners whose player or team is already gone keeps them.
SELECT lives_ok(
  $$DELETE FROM auth.users WHERE id = 'e1000000-0000-4000-8000-000000000002'$$,
  'deleting the entering account after its winning player and team were deleted succeeds');
SELECT results_eq(
  $$SELECT player_id, player_name, team_id, team_name, created_by FROM public.league_award_winners
    WHERE id IN ('e6000000-0000-4000-8000-000000000011', 'e6000000-0000-4000-8000-000000000021') ORDER BY id$$,
  $$VALUES (NULL::uuid, 'Derek Chen'::text, 'e3000000-0000-4000-8000-000000000001'::uuid, 'Awards Team One'::text, NULL::uuid),
           (NULL::uuid, ''::text, NULL::uuid, 'Awards Team Two'::text, NULL::uuid)$$,
  'those winners keep their names with no entering account');

-- 24: added seasons are unique per league whatever the case.
INSERT INTO public.league_award_seasons (league_id, season) VALUES ('e2000000-0000-4000-8000-000000000001', '2015 Summer');
SELECT throws_ok(
  $$INSERT INTO public.league_award_seasons (league_id, season) VALUES ('e2000000-0000-4000-8000-000000000001', '2015 summer')$$,
  '23505', NULL, 'an added season differing only in case is refused');

-- 25-29: the limit and the order (league 2).
SELECT lives_ok(
  $$SELECT public.insert_league_award('e2000000-0000-4000-8000-000000000002', 'Award ' || n, '', 'player', NULL)
    FROM generate_series(1, 30) AS n$$,
  'a league can have 30 custom awards');
SELECT throws_ok(
  $$SELECT public.insert_league_award('e2000000-0000-4000-8000-000000000002', 'Award 31', '', 'player', NULL)$$,
  'P0001', 'A league can have at most 30 awards.', 'the 31st custom award is refused');
SELECT is(
  (SELECT array_agg(sort_order ORDER BY sort_order) FROM public.league_awards
   WHERE league_id = 'e2000000-0000-4000-8000-000000000002' AND NOT is_champion),
  (SELECT array_agg(n ORDER BY n) FROM generate_series(0, 29) AS n),
  'custom awards are numbered 0..29');
SELECT public.move_league_award(
  (SELECT id FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000002' AND name = 'Award 2'), 'up');
SELECT results_eq(
  $$SELECT name FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000002'
    AND NOT is_champion ORDER BY sort_order LIMIT 2$$,
  $$VALUES ('Award 2'::text), ('Award 1'::text)$$,
  'moving an award up swaps it with the one before');
SELECT public.move_league_award(
  (SELECT id FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000002' AND name = 'Award 2'), 'up');
SELECT results_eq(
  $$SELECT name FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000002'
    AND NOT is_champion ORDER BY sort_order LIMIT 2$$,
  $$VALUES ('Award 2'::text), ('Award 1'::text)$$,
  'moving the first award up changes nothing');

-- 30-32: nobody but the service role reads.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'e1000000-0000-4000-8000-000000000001', true);
SELECT throws_ok('SELECT * FROM public.league_awards', '42501', NULL, 'a league admin cannot read awards directly');
SELECT throws_ok('SELECT * FROM public.league_award_winners', '42501', NULL, 'a league admin cannot read winners directly');
SELECT throws_ok('SELECT * FROM public.league_award_seasons', '42501', NULL, 'a league admin cannot read added seasons directly');
RESET ROLE;

-- 33: deleting a league takes its awards, the champion included.
DELETE FROM public.leagues WHERE id = 'e2000000-0000-4000-8000-000000000001';
SELECT is(
  (SELECT count(*)::integer FROM public.league_awards WHERE league_id = 'e2000000-0000-4000-8000-000000000001'),
  0, 'deleting a league removes its awards, the champion included');

SELECT * FROM finish();
ROLLBACK;
