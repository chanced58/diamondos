BEGIN;
SELECT plan(48);

-- Accepting registrations (20261224000002): accept_registration turns a pending
-- registration into a free agent, new or a matched returning player, and
-- registration_match_candidates suggests the returning players.

-- SQLSTATE and HINT of the error a statement raises ('<state>' or '<state> <hint>'),
-- NULL when it succeeds.
CREATE FUNCTION pg_temp.error_of(p_sql text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_state text;
  v_hint text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;
  RETURN v_state || coalesce(' ' || nullif(v_hint, ''), '');
END;
$$;

-- The registration's current updated_at, as the review queue would send it.
CREATE FUNCTION pg_temp.seen(p_registration_id uuid)
RETURNS timestamptz
LANGUAGE sql
AS $$
  SELECT updated_at FROM public.registrations WHERE id = p_registration_id
$$;

-- User 1: the admin who accepts. Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('ac100000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'registration-accept-1@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

-- Organizations A and B. A1 is this season's league, A2 last season's (set up, so it
-- can hold imported history), B1 a league of another organization.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('ac200000-0000-4000-8000-000000000001', 'Accept Org A', 'ac100000-0000-4000-8000-000000000001'),
  ('ac200000-0000-4000-8000-000000000002', 'Accept Org B', 'ac100000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id, setup_completed_at) VALUES
  ('ac300000-0000-4000-8000-000000000001', 'Accept A1', 'registration-accept-a1-test',
   'ac100000-0000-4000-8000-000000000001', 'ac200000-0000-4000-8000-000000000001', NULL),
  ('ac300000-0000-4000-8000-000000000002', 'Accept A2', 'registration-accept-a2-test',
   'ac100000-0000-4000-8000-000000000001', 'ac200000-0000-4000-8000-000000000001', now()),
  ('ac300000-0000-4000-8000-000000000003', 'Accept B1', 'registration-accept-b1-test',
   'ac100000-0000-4000-8000-000000000001', 'ac200000-0000-4000-8000-000000000002', NULL);

-- Teams: Old Hawks played in A2 last season; Game Jays (A2) have a game in progress;
-- B Bears play in B1 (another organization); Indie Owls are in no league.
INSERT INTO public.teams (id, name, created_by) VALUES
  ('ac400000-0000-4000-8000-000000000001', 'Old Hawks', 'ac100000-0000-4000-8000-000000000001'),
  ('ac400000-0000-4000-8000-000000000002', 'Game Jays', 'ac100000-0000-4000-8000-000000000001'),
  ('ac400000-0000-4000-8000-000000000003', 'B Bears', 'ac100000-0000-4000-8000-000000000001'),
  ('ac400000-0000-4000-8000-000000000004', 'Indie Owls', 'ac100000-0000-4000-8000-000000000001');
INSERT INTO public.league_members (league_id, team_id) VALUES
  ('ac300000-0000-4000-8000-000000000002', 'ac400000-0000-4000-8000-000000000001'),
  ('ac300000-0000-4000-8000-000000000002', 'ac400000-0000-4000-8000-000000000002'),
  ('ac300000-0000-4000-8000-000000000003', 'ac400000-0000-4000-8000-000000000003');

-- Players for accept:
--   PR Rex Returning: on Old Hawks (inactive record, no birthdate), registered in A2.
--   PS Sal Same: a free agent already registered in A1, with a birthdate.
--   PO Ollie Other: registered in A2 and in B1 (another organization).
--   PG Gary Game: registered in A2, in an in-progress game's lineup.
--   PN Ned Nowhere: no tie to any league.
--   PU Gus Guest: guest-only, registered in A1.
--   PX Xena Xorg: registered in A2, on B Bears (a team of another organization's league).
--   PI Ivy Indie: registered in A2, on Indie Owls (a team in no league).
--   PM Max Merged: registered in A2, combined into Sal for all seasons there.
INSERT INTO public.players (id, team_id, first_name, last_name, date_of_birth, is_active, is_guest_only) VALUES
  ('ac500000-0000-4000-8000-000000000001', 'ac400000-0000-4000-8000-000000000001', 'Rex', 'Returning', NULL, false, false),
  ('ac500000-0000-4000-8000-000000000002', NULL, 'Sal', 'Same', '2015-02-02', true, false),
  ('ac500000-0000-4000-8000-000000000003', NULL, 'Ollie', 'Other', NULL, true, false),
  ('ac500000-0000-4000-8000-000000000004', 'ac400000-0000-4000-8000-000000000002', 'Gary', 'Game', NULL, true, false),
  ('ac500000-0000-4000-8000-000000000005', NULL, 'Ned', 'Nowhere', NULL, true, false),
  ('ac500000-0000-4000-8000-000000000006', NULL, 'Gus', 'Guest', NULL, true, true),
  ('ac500000-0000-4000-8000-000000000007', 'ac400000-0000-4000-8000-000000000003', 'Xena', 'Xorg', NULL, true, false),
  ('ac500000-0000-4000-8000-000000000008', 'ac400000-0000-4000-8000-000000000004', 'Ivy', 'Indie', NULL, true, false),
  ('ac500000-0000-4000-8000-000000000009', NULL, 'Max', 'Merged', NULL, false, false);
INSERT INTO public.player_team_memberships (player_id, team_id, is_active) VALUES
  ('ac500000-0000-4000-8000-000000000001', 'ac400000-0000-4000-8000-000000000001', true),
  ('ac500000-0000-4000-8000-000000000007', 'ac400000-0000-4000-8000-000000000003', true),
  ('ac500000-0000-4000-8000-000000000008', 'ac400000-0000-4000-8000-000000000004', true);
INSERT INTO public.league_players (league_id, player_id) VALUES
  ('ac300000-0000-4000-8000-000000000002', 'ac500000-0000-4000-8000-000000000001'),
  ('ac300000-0000-4000-8000-000000000001', 'ac500000-0000-4000-8000-000000000002'),
  ('ac300000-0000-4000-8000-000000000002', 'ac500000-0000-4000-8000-000000000003'),
  ('ac300000-0000-4000-8000-000000000003', 'ac500000-0000-4000-8000-000000000003'),
  ('ac300000-0000-4000-8000-000000000002', 'ac500000-0000-4000-8000-000000000004'),
  ('ac300000-0000-4000-8000-000000000001', 'ac500000-0000-4000-8000-000000000006'),
  ('ac300000-0000-4000-8000-000000000002', 'ac500000-0000-4000-8000-000000000007'),
  ('ac300000-0000-4000-8000-000000000002', 'ac500000-0000-4000-8000-000000000008'),
  ('ac300000-0000-4000-8000-000000000002', 'ac500000-0000-4000-8000-000000000009');
INSERT INTO public.league_player_merges (league_id, source_player_id, target_player_id, seasons, created_by)
VALUES ('ac300000-0000-4000-8000-000000000002', 'ac500000-0000-4000-8000-000000000009',
        'ac500000-0000-4000-8000-000000000002', NULL, 'ac100000-0000-4000-8000-000000000001');

INSERT INTO public.seasons (id, team_id, name, start_date) VALUES
  ('ac600000-0000-4000-8000-000000000001', 'ac400000-0000-4000-8000-000000000002', 'Spring 2027', '2027-03-01');
INSERT INTO public.games (id, team_id, season_id, opponent_name, scheduled_at, created_by, status) VALUES
  ('ac700000-0000-4000-8000-000000000001', 'ac400000-0000-4000-8000-000000000002',
   'ac600000-0000-4000-8000-000000000001', 'Cubs', now(), 'ac100000-0000-4000-8000-000000000001', 'in_progress');
INSERT INTO public.game_lineups (game_id, player_id, batting_order) VALUES
  ('ac700000-0000-4000-8000-000000000001', 'ac500000-0000-4000-8000-000000000004', 1);

-- Candidates for "José Álvarez" (born 2014-04-04):
--   C1 Jose Alvarez, same birthdate, on Old Hawks, registered in A2 (2025) and A1 (2026).
--   C2 " JOSE " "alvarez", no birthdate, only in A2's imported history.
--   C3 different birthdate, registered in A1.        (excluded)
--   C4 guest-only, registered in A1.                  (excluded)
--   C5 no birthdate, no tie to any league.            (excluded)
--   C6 no birthdate, registered only in B1.           (excluded)
--   C7 registered in A1, on B Bears (another organization's team).       (excluded)
--   C8 registered in A1, on Indie Owls (a team in no league).            (excluded)
--   C9 registered in A1, combined into C1 for all seasons in A1.         (excluded)
--   C10 registered in A1 and in B1 (another organization's league).      (excluded)
INSERT INTO public.players (id, team_id, first_name, last_name, date_of_birth, is_active, is_guest_only) VALUES
  ('ac800000-0000-4000-8000-000000000001', 'ac400000-0000-4000-8000-000000000001', 'Jose', 'Alvarez', '2014-04-04', true, false),
  ('ac800000-0000-4000-8000-000000000002', NULL, ' JOSE ', 'alvarez', NULL, false, false),
  ('ac800000-0000-4000-8000-000000000003', NULL, 'Jose', 'Alvarez', '2013-01-01', true, false),
  ('ac800000-0000-4000-8000-000000000004', NULL, 'Jose', 'Alvarez', NULL, true, true),
  ('ac800000-0000-4000-8000-000000000005', NULL, 'Jose', 'Alvarez', NULL, true, false),
  ('ac800000-0000-4000-8000-000000000006', NULL, 'Jose', 'Alvarez', NULL, true, false),
  ('ac800000-0000-4000-8000-000000000007', 'ac400000-0000-4000-8000-000000000003', 'Jose', 'Alvarez', NULL, true, false),
  ('ac800000-0000-4000-8000-000000000008', 'ac400000-0000-4000-8000-000000000004', 'Jose', 'Alvarez', NULL, true, false),
  ('ac800000-0000-4000-8000-000000000009', NULL, 'Jose', 'Alvarez', NULL, false, false),
  ('ac800000-0000-4000-8000-000000000010', NULL, 'Jose', 'Alvarez', NULL, true, false);
INSERT INTO public.league_players (league_id, player_id, registered_at) VALUES
  ('ac300000-0000-4000-8000-000000000002', 'ac800000-0000-4000-8000-000000000001', '2025-03-01'),
  ('ac300000-0000-4000-8000-000000000001', 'ac800000-0000-4000-8000-000000000001', '2026-03-01'),
  ('ac300000-0000-4000-8000-000000000001', 'ac800000-0000-4000-8000-000000000003', '2026-03-01'),
  ('ac300000-0000-4000-8000-000000000001', 'ac800000-0000-4000-8000-000000000004', '2026-03-01'),
  ('ac300000-0000-4000-8000-000000000003', 'ac800000-0000-4000-8000-000000000006', '2026-03-01'),
  ('ac300000-0000-4000-8000-000000000001', 'ac800000-0000-4000-8000-000000000007', '2026-03-01'),
  ('ac300000-0000-4000-8000-000000000001', 'ac800000-0000-4000-8000-000000000008', '2026-03-01'),
  ('ac300000-0000-4000-8000-000000000001', 'ac800000-0000-4000-8000-000000000009', '2026-03-01'),
  ('ac300000-0000-4000-8000-000000000001', 'ac800000-0000-4000-8000-000000000010', '2026-03-01'),
  ('ac300000-0000-4000-8000-000000000003', 'ac800000-0000-4000-8000-000000000010', '2026-03-01');
INSERT INTO public.league_player_merges (league_id, source_player_id, target_player_id, seasons, created_by)
VALUES ('ac300000-0000-4000-8000-000000000001', 'ac800000-0000-4000-8000-000000000009',
        'ac800000-0000-4000-8000-000000000001', NULL, 'ac100000-0000-4000-8000-000000000001');

INSERT INTO public.opponent_teams (id, team_id, league_id, name, is_historical)
VALUES ('ac900000-0000-4000-8000-000000000001', NULL, 'ac300000-0000-4000-8000-000000000002', 'Old Comets', true);
INSERT INTO public.import_batches (id, league_id, source_platform, file_name, status, created_by)
VALUES ('aca00000-0000-4000-8000-000000000001', 'ac300000-0000-4000-8000-000000000002', 'home_team',
        'history.csv', 'completed', 'ac100000-0000-4000-8000-000000000001');
INSERT INTO public.historical_player_game_stats
  (batch_id, league_id, opponent_team_id, player_id, player_name, season_year, is_season_summary, games_played)
VALUES ('aca00000-0000-4000-8000-000000000001', 'ac300000-0000-4000-8000-000000000002',
        'ac900000-0000-4000-8000-000000000001', 'ac800000-0000-4000-8000-000000000002', 'Jose Alvarez', 2025, true, 10);

-- A period of organization A offering A1, and one family's submission.
INSERT INTO public.registration_periods
  (id, organization_id, season_name, opens_at, closes_at, time_zone, age_as_of, waiver_text, contact_email, status)
VALUES ('acb00000-0000-4000-8000-000000000001', 'ac200000-0000-4000-8000-000000000001', 'Spring 2027',
        now() - interval '1 day', now() + interval '30 days', 'America/Chicago', '2027-05-01', 'Waiver A',
        'a@example.test', 'published');
INSERT INTO public.registration_period_leagues (id, period_id, league_id) VALUES
  ('acc00000-0000-4000-8000-000000000001', 'acb00000-0000-4000-8000-000000000001', 'ac300000-0000-4000-8000-000000000001');
INSERT INTO public.registration_submissions
  (id, period_id, idempotency_key, parent_first_name, parent_last_name, parent_email, parent_phone,
   emergency_name, emergency_phone, waiver_sha256)
VALUES ('acd00000-0000-4000-8000-000000000001', 'acb00000-0000-4000-8000-000000000001',
        'acd00000-0000-4000-8000-0000000000ff', 'Pat', 'Parent', 'pat@example.test', '555-0100',
        'Em Contact', '555-0101', '0f0f');

-- Registrations: R1 new, R2 Rex, R3 Sal (another birthdate), R4 Ollie, R5 Gary, R6 Ned, R7 José,
-- R8 Jose (matched to the imported C2), R9 Xena, R10 Ivy, R11 Max.
INSERT INTO public.registrations (id, submission_id, period_league_id, first_name, last_name, date_of_birth) VALUES
  ('ace00000-0000-4000-8000-000000000001', 'acd00000-0000-4000-8000-000000000001', 'acc00000-0000-4000-8000-000000000001', 'Nina', 'New', '2016-01-01'),
  ('ace00000-0000-4000-8000-000000000002', 'acd00000-0000-4000-8000-000000000001', 'acc00000-0000-4000-8000-000000000001', 'Rex', 'Returning', '2015-06-06'),
  ('ace00000-0000-4000-8000-000000000003', 'acd00000-0000-4000-8000-000000000001', 'acc00000-0000-4000-8000-000000000001', 'Sal', 'Same', '2015-03-03'),
  ('ace00000-0000-4000-8000-000000000004', 'acd00000-0000-4000-8000-000000000001', 'acc00000-0000-4000-8000-000000000001', 'Ollie', 'Other', '2015-01-01'),
  ('ace00000-0000-4000-8000-000000000005', 'acd00000-0000-4000-8000-000000000001', 'acc00000-0000-4000-8000-000000000001', 'Gary', 'Game', '2015-01-01'),
  ('ace00000-0000-4000-8000-000000000006', 'acd00000-0000-4000-8000-000000000001', 'acc00000-0000-4000-8000-000000000001', 'Ned', 'Nowhere', '2015-01-01'),
  ('ace00000-0000-4000-8000-000000000007', 'acd00000-0000-4000-8000-000000000001', 'acc00000-0000-4000-8000-000000000001', 'José', 'Álvarez', '2014-04-04'),
  ('ace00000-0000-4000-8000-000000000008', 'acd00000-0000-4000-8000-000000000001', 'acc00000-0000-4000-8000-000000000001', 'Jose', 'Alvarez', '2015-01-01'),
  ('ace00000-0000-4000-8000-000000000009', 'acd00000-0000-4000-8000-000000000001', 'acc00000-0000-4000-8000-000000000001', 'Xena', 'Xorg', '2015-01-01'),
  ('ace00000-0000-4000-8000-000000000010', 'acd00000-0000-4000-8000-000000000001', 'acc00000-0000-4000-8000-000000000001', 'Ivy', 'Indie', '2015-01-01'),
  ('ace00000-0000-4000-8000-000000000011', 'acd00000-0000-4000-8000-000000000001', 'acc00000-0000-4000-8000-000000000001', 'Max', 'Merged', '2015-01-01');

-- ── Access ──────────────────────────────────────────────────────────────────
SELECT ok(NOT has_function_privilege('authenticated', 'public.accept_registration(uuid, uuid, uuid, timestamptz)', 'EXECUTE'),
  'signed-in users cannot accept registrations');
SELECT ok(NOT has_function_privilege('anon', 'public.registration_match_candidates(uuid[])', 'EXECUTE'),
  'anonymous visitors cannot list match candidates');
SELECT ok(NOT has_function_privilege('authenticated', 'public.registration_match_candidates(uuid[])', 'EXECUTE'),
  'signed-in users cannot list match candidates');
SELECT ok(has_function_privilege('service_role', 'public.accept_registration(uuid, uuid, uuid, timestamptz)', 'EXECUTE'),
  'the service role can accept registrations');

-- ── Candidates ──────────────────────────────────────────────────────────────
SELECT results_eq(
  $$ SELECT player_id, same_birthdate, league_name, team_name
       FROM public.registration_match_candidates(ARRAY['ace00000-0000-4000-8000-000000000007'::uuid]) $$,
  $$ VALUES ('ac800000-0000-4000-8000-000000000001'::uuid, true, 'Accept A1'::text, 'Old Hawks'::text),
            ('ac800000-0000-4000-8000-000000000002'::uuid, false, 'Accept A2'::text, NULL::text) $$,
  'same name and birthdate first, then same name with none on file; accents, case and spaces ignored');
SELECT results_eq(
  $$ SELECT registration_id, first_name, last_name, date_of_birth
       FROM public.registration_match_candidates(ARRAY['ace00000-0000-4000-8000-000000000007'::uuid]) $$,
  $$ VALUES ('ace00000-0000-4000-8000-000000000007'::uuid, 'Jose'::text, 'Alvarez'::text, '2014-04-04'::date),
            ('ace00000-0000-4000-8000-000000000007'::uuid, ' JOSE '::text, 'alvarez'::text, NULL::date) $$,
  'each candidate names its registration and the record''s own name and birthdate');
SELECT is(
  (SELECT count(*)::int FROM public.registration_match_candidates(ARRAY['ace00000-0000-4000-8000-000000000007'::uuid])
    WHERE player_id IN ('ac800000-0000-4000-8000-000000000003', 'ac800000-0000-4000-8000-000000000004',
                        'ac800000-0000-4000-8000-000000000005', 'ac800000-0000-4000-8000-000000000006')),
  0, 'another birthdate, a guest-only record and records with no tie to the organization are not candidates');
SELECT is(
  (SELECT count(*)::int FROM public.registration_match_candidates(ARRAY['ace00000-0000-4000-8000-000000000007'::uuid])
    WHERE player_id IN ('ac800000-0000-4000-8000-000000000007', 'ac800000-0000-4000-8000-000000000008',
                        'ac800000-0000-4000-8000-000000000009', 'ac800000-0000-4000-8000-000000000010')),
  0, 'records on another organization''s team or a team outside it, combined away, or registered in another '
     'organization''s league are not candidates');
SELECT results_eq(
  $$ SELECT registration_id, player_id
       FROM public.registration_match_candidates(ARRAY['ace00000-0000-4000-8000-000000000002'::uuid,
                                                       'ace00000-0000-4000-8000-000000000001'::uuid]) $$,
  $$ VALUES ('ace00000-0000-4000-8000-000000000002'::uuid, 'ac500000-0000-4000-8000-000000000001'::uuid) $$,
  'a returning player on last season''s team is a candidate; a new name has none');
SELECT is(
  (SELECT count(*)::int FROM public.registration_match_candidates(ARRAY['ace00000-0000-4000-8000-000000000006'::uuid])),
  0, 'a record with no tie to the organization is not a candidate');

-- ── Refusals before anything is written ─────────────────────────────────────
SELECT is(
  pg_temp.error_of($$ SELECT public.accept_registration('ace00000-0000-4000-8000-0000000000ff', NULL,
    'ac100000-0000-4000-8000-000000000001', now()) $$),
  'P0001 registration_not_found', 'a missing registration is refused');
SELECT is(
  pg_temp.error_of($$ SELECT public.accept_registration('ace00000-0000-4000-8000-000000000001', NULL,
    'ac100000-0000-4000-8000-000000000001', now() - interval '1 minute') $$),
  'P0001 registration_changed', 'a registration changed since the admin saw it is refused');
SELECT is(
  pg_temp.error_of($$ SELECT public.accept_registration('ace00000-0000-4000-8000-000000000001',
    'ac500000-0000-4000-8000-0000000000ff', 'ac100000-0000-4000-8000-000000000001',
    pg_temp.seen('ace00000-0000-4000-8000-000000000001')) $$),
  'P0001 player_not_found', 'a match to a missing player is refused');
SELECT is(
  pg_temp.error_of($$ SELECT public.accept_registration('ace00000-0000-4000-8000-000000000001',
    'ac500000-0000-4000-8000-000000000006', 'ac100000-0000-4000-8000-000000000001',
    pg_temp.seen('ace00000-0000-4000-8000-000000000001')) $$),
  'P0001 registration_match_guest', 'a match to a guest-only record is refused');
SELECT is(
  pg_temp.error_of($$ SELECT public.accept_registration('ace00000-0000-4000-8000-000000000004',
    'ac500000-0000-4000-8000-000000000003', 'ac100000-0000-4000-8000-000000000001',
    pg_temp.seen('ace00000-0000-4000-8000-000000000004')) $$),
  'P0001 player_in_other_organization', 'a match to a player registered in another organization''s league is refused');
SELECT is(
  (SELECT string_agg(league_id::text, ',' ORDER BY league_id) FROM public.league_players
    WHERE player_id = 'ac500000-0000-4000-8000-000000000003'),
  'ac300000-0000-4000-8000-000000000002,ac300000-0000-4000-8000-000000000003',
  'the refused player is registered in no new league');
SELECT is(
  (SELECT status || '/' || (player_id IS NULL) FROM public.registrations WHERE id = 'ace00000-0000-4000-8000-000000000004'),
  'pending/true', 'the refused registration stays pending with no player');
SELECT is(
  pg_temp.error_of($$ SELECT public.accept_registration('ace00000-0000-4000-8000-000000000005',
    'ac500000-0000-4000-8000-000000000004', 'ac100000-0000-4000-8000-000000000001',
    pg_temp.seen('ace00000-0000-4000-8000-000000000005')) $$),
  'P0001 player_in_progress_game', 'a match to a player in a game in progress is refused');
SELECT is(
  (SELECT team_id FROM public.players WHERE id = 'ac500000-0000-4000-8000-000000000004'),
  'ac400000-0000-4000-8000-000000000002'::uuid, 'the player in a game keeps his team');
SELECT is(
  pg_temp.error_of($$ SELECT public.accept_registration('ace00000-0000-4000-8000-000000000006',
    'ac500000-0000-4000-8000-000000000005', 'ac100000-0000-4000-8000-000000000001',
    pg_temp.seen('ace00000-0000-4000-8000-000000000006')) $$),
  'P0001 player_not_in_organization', 'a match to a player with no tie to the organization is refused');
SELECT is(
  pg_temp.error_of($$ SELECT public.accept_registration('ace00000-0000-4000-8000-000000000009',
    'ac500000-0000-4000-8000-000000000007', 'ac100000-0000-4000-8000-000000000001',
    pg_temp.seen('ace00000-0000-4000-8000-000000000009')) $$),
  'P0001 player_in_other_organization', 'a match to a player on a team of another organization''s league is refused');
SELECT is(
  (SELECT p.team_id::text
          || '/' || (SELECT count(*) FROM public.player_team_memberships m WHERE m.player_id = p.id AND m.is_active)
          || '/' || (SELECT count(*) FROM public.player_transfers t WHERE t.player_id = p.id)
          || '/' || (SELECT count(*) FROM public.league_players lp WHERE lp.player_id = p.id)
          || '/' || (SELECT status FROM public.registrations WHERE id = 'ace00000-0000-4000-8000-000000000009')
     FROM public.players p WHERE p.id = 'ac500000-0000-4000-8000-000000000007'),
  'ac400000-0000-4000-8000-000000000003/1/0/1/pending',
  'the player on another organization''s team keeps his team and nothing is written');
SELECT is(
  pg_temp.error_of($$ SELECT public.accept_registration('ace00000-0000-4000-8000-000000000010',
    'ac500000-0000-4000-8000-000000000008', 'ac100000-0000-4000-8000-000000000001',
    pg_temp.seen('ace00000-0000-4000-8000-000000000010')) $$),
  'P0001 player_on_team_outside_organization', 'a match to a player on a team in none of the organization''s leagues is refused');
SELECT is(
  (SELECT p.team_id::text
          || '/' || (SELECT count(*) FROM public.player_team_memberships m WHERE m.player_id = p.id AND m.is_active)
          || '/' || (SELECT count(*) FROM public.player_transfers t WHERE t.player_id = p.id)
          || '/' || (SELECT count(*) FROM public.league_players lp WHERE lp.player_id = p.id)
          || '/' || (SELECT status FROM public.registrations WHERE id = 'ace00000-0000-4000-8000-000000000010')
     FROM public.players p WHERE p.id = 'ac500000-0000-4000-8000-000000000008'),
  'ac400000-0000-4000-8000-000000000004/1/0/1/pending',
  'the player on an independent team keeps his team and nothing is written');
SELECT is(
  pg_temp.error_of($$ SELECT public.accept_registration('ace00000-0000-4000-8000-000000000011',
    'ac500000-0000-4000-8000-000000000009', 'ac100000-0000-4000-8000-000000000001',
    pg_temp.seen('ace00000-0000-4000-8000-000000000011')) $$),
  'P0001 player_combined_away', 'a match to a record combined into another player for all seasons is refused');

-- ── A new player ────────────────────────────────────────────────────────────
CREATE TEMP TABLE accepted_new AS
SELECT public.accept_registration('ace00000-0000-4000-8000-000000000001', NULL,
  'ac100000-0000-4000-8000-000000000001', pg_temp.seen('ace00000-0000-4000-8000-000000000001')) AS player_id;

SELECT is(
  (SELECT count(*)::int FROM public.players WHERE first_name = 'Nina' AND last_name = 'New'),
  1, 'accepting with no match creates exactly one player');
SELECT results_eq(
  $$ SELECT p.date_of_birth, p.team_id, p.is_active, p.is_guest_only
       FROM public.players p JOIN accepted_new a ON a.player_id = p.id $$,
  $$ VALUES ('2016-01-01'::date, NULL::uuid, true, false) $$,
  'the new player has the registration''s birthdate, no team and is active');
SELECT results_eq(
  $$ SELECT lp.league_id, lp.registered_by
       FROM public.league_players lp JOIN accepted_new a ON a.player_id = lp.player_id $$,
  $$ VALUES ('ac300000-0000-4000-8000-000000000001'::uuid, 'ac100000-0000-4000-8000-000000000001'::uuid) $$,
  'the new player is registered in the registration''s league only, by the admin');
SELECT is(
  (SELECT count(*)::int FROM public.player_team_memberships m JOIN accepted_new a ON a.player_id = m.player_id),
  0, 'the new player is a free agent: no team membership');
SELECT results_eq(
  $$ SELECT r.status, r.player_id = a.player_id, r.decided_by, r.decided_at IS NOT NULL
       FROM public.registrations r CROSS JOIN accepted_new a
      WHERE r.id = 'ace00000-0000-4000-8000-000000000001' $$,
  $$ VALUES ('accepted'::text, true, 'ac100000-0000-4000-8000-000000000001'::uuid, true) $$,
  'the registration is accepted with its player, who decided and when');
SELECT is(
  pg_temp.error_of($$ SELECT public.accept_registration('ace00000-0000-4000-8000-000000000001', NULL,
    'ac100000-0000-4000-8000-000000000001', pg_temp.seen('ace00000-0000-4000-8000-000000000001')) $$),
  'P0001 registration_not_pending', 'a registration already accepted cannot be accepted again');
SELECT is(
  (SELECT count(*)::int FROM public.players WHERE first_name = 'Nina' AND last_name = 'New'),
  1, 'the refused second accept creates no player');

-- ── A returning player on last season's team ────────────────────────────────
SELECT is(
  public.accept_registration('ace00000-0000-4000-8000-000000000002', 'ac500000-0000-4000-8000-000000000001',
    'ac100000-0000-4000-8000-000000000001', pg_temp.seen('ace00000-0000-4000-8000-000000000002')),
  'ac500000-0000-4000-8000-000000000001'::uuid, 'accepting a match returns the matched player');
SELECT results_eq(
  $$ SELECT team_id, is_active, date_of_birth FROM public.players WHERE id = 'ac500000-0000-4000-8000-000000000001' $$,
  $$ VALUES (NULL::uuid, true, '2015-06-06'::date) $$,
  'the returning player leaves his team, is active and gets the registration''s birthdate');
SELECT results_eq(
  $$ SELECT is_active, left_at IS NOT NULL, transfer_reason FROM public.player_team_memberships
      WHERE player_id = 'ac500000-0000-4000-8000-000000000001' $$,
  $$ VALUES (false, true, 'registration'::text) $$,
  'last season''s team spot is ended');
SELECT results_eq(
  $$ SELECT transfer_type::text, from_team_id, to_team_id, league_id, initiated_by, reason
       FROM public.player_transfers WHERE player_id = 'ac500000-0000-4000-8000-000000000001' $$,
  $$ VALUES ('release'::text, 'ac400000-0000-4000-8000-000000000001'::uuid, NULL::uuid,
             'ac300000-0000-4000-8000-000000000002'::uuid, 'ac100000-0000-4000-8000-000000000001'::uuid,
             'New season registration'::text) $$,
  'one release is logged in the league of last season''s team');
SELECT results_eq(
  $$ SELECT league_id, registered_by FROM public.league_players
      WHERE player_id = 'ac500000-0000-4000-8000-000000000001' ORDER BY league_id $$,
  $$ VALUES ('ac300000-0000-4000-8000-000000000001'::uuid, 'ac100000-0000-4000-8000-000000000001'::uuid),
            ('ac300000-0000-4000-8000-000000000002'::uuid, NULL::uuid) $$,
  'the returning player is registered in the new league and keeps last season''s');
SELECT is(
  (SELECT status || '/' || player_id FROM public.registrations WHERE id = 'ace00000-0000-4000-8000-000000000002'),
  'accepted/ac500000-0000-4000-8000-000000000001', 'the registration is accepted with the matched player');
SELECT is(
  public.league_players_name_managed('ac300000-0000-4000-8000-000000000001',
    ARRAY['ac500000-0000-4000-8000-000000000001'::uuid]),
  '{}'::uuid[], 'no single league manages the name of a record in two leagues of the organization');

-- ── A returning player already in this league ───────────────────────────────
SELECT is(
  public.accept_registration('ace00000-0000-4000-8000-000000000003', 'ac500000-0000-4000-8000-000000000002',
    'ac100000-0000-4000-8000-000000000001', pg_temp.seen('ace00000-0000-4000-8000-000000000003')),
  'ac500000-0000-4000-8000-000000000002'::uuid, 'a player already in the league can be matched');
SELECT is(
  (SELECT count(*)::int FROM public.league_players
    WHERE league_id = 'ac300000-0000-4000-8000-000000000001' AND player_id = 'ac500000-0000-4000-8000-000000000002'),
  1, 'the player is not registered in the league twice');
SELECT is(
  (SELECT date_of_birth FROM public.players WHERE id = 'ac500000-0000-4000-8000-000000000002'),
  '2015-02-02'::date, 'a birthdate on file is never overwritten');
SELECT is(
  (SELECT count(*)::int FROM public.player_transfers WHERE player_id = 'ac500000-0000-4000-8000-000000000002'),
  0, 'a free agent is matched with no release');
SELECT is(
  (SELECT status FROM public.registrations WHERE id = 'ace00000-0000-4000-8000-000000000003'),
  'accepted', 'the registration of a player already in the league is accepted');

-- ── A returning player from imported history only ───────────────────────────
-- C2 is tied to the organization only by A2's imported history; it is not on a team.
SELECT is(
  public.accept_registration('ace00000-0000-4000-8000-000000000008', 'ac800000-0000-4000-8000-000000000002',
    'ac100000-0000-4000-8000-000000000001', pg_temp.seen('ace00000-0000-4000-8000-000000000008')),
  'ac800000-0000-4000-8000-000000000002'::uuid, 'a player known only from imported history can be matched');
SELECT results_eq(
  $$ SELECT p.is_active, p.date_of_birth, lp.league_id
       FROM public.players p JOIN public.league_players lp ON lp.player_id = p.id
      WHERE p.id = 'ac800000-0000-4000-8000-000000000002' $$,
  $$ VALUES (true, '2015-01-01'::date, 'ac300000-0000-4000-8000-000000000001'::uuid) $$,
  'the imported player is activated, gets the birthdate and is registered in the league');
SELECT is(
  (SELECT count(*)::int FROM public.player_transfers WHERE player_id = 'ac800000-0000-4000-8000-000000000002'),
  0, 'an imported player with no team is matched with no release');

-- ── A returning player whose only team link is a membership ────────────────
-- Mia has no players.team_id but an active membership on Old Hawks: the candidate
-- names that team, the spot accept would end.
INSERT INTO public.players (id, team_id, first_name, last_name, date_of_birth, is_active, is_guest_only) VALUES
  ('ac500000-0000-4000-8000-000000000010', NULL, 'Mia', 'Member', NULL, true, false);
INSERT INTO public.player_team_memberships (player_id, team_id, is_active) VALUES
  ('ac500000-0000-4000-8000-000000000010', 'ac400000-0000-4000-8000-000000000001', true);
INSERT INTO public.league_players (league_id, player_id) VALUES
  ('ac300000-0000-4000-8000-000000000002', 'ac500000-0000-4000-8000-000000000010');
INSERT INTO public.registrations (id, submission_id, period_league_id, first_name, last_name, date_of_birth) VALUES
  ('ace00000-0000-4000-8000-000000000012', 'acd00000-0000-4000-8000-000000000001',
   'acc00000-0000-4000-8000-000000000001', 'Mia', 'Member', '2015-01-01');
SELECT results_eq(
  $$ SELECT player_id, team_name
       FROM public.registration_match_candidates(ARRAY['ace00000-0000-4000-8000-000000000012'::uuid]) $$,
  $$ VALUES ('ac500000-0000-4000-8000-000000000010'::uuid, 'Old Hawks'::text) $$,
  'a candidate on a team only through an active membership names that team');

SELECT * FROM finish();
ROLLBACK;
