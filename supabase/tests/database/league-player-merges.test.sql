BEGIN;
SELECT plan(22);

-- Users: 1 league creator, 2 and 3 own player accounts, 4 the admin who combines.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('f8000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'player-merges-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 4) AS n
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('f8000000-0000-4000-8000-0000000000a1', 'Merge League', 'player-merges-test', 'f8000000-0000-4000-8000-000000000001'),
  ('f8000000-0000-4000-8000-0000000000a2', 'Other League', 'player-merges-other', 'f8000000-0000-4000-8000-000000000001');

-- Players: A, B, C plain; G guest-only; U1, U2 with accounts.
INSERT INTO public.players (id, team_id, first_name, last_name, is_guest_only, user_id) VALUES
  ('f8000000-0000-4000-8000-0000000000b1', NULL, 'Bob', '', false, NULL),
  ('f8000000-0000-4000-8000-0000000000b2', NULL, 'Robert', 'Smith', false, NULL),
  ('f8000000-0000-4000-8000-0000000000b3', NULL, 'Rob', 'Smith', false, NULL),
  ('f8000000-0000-4000-8000-0000000000b4', NULL, 'Guest', 'One', true, NULL),
  ('f8000000-0000-4000-8000-0000000000b5', NULL, 'Una', 'Account', false, 'f8000000-0000-4000-8000-000000000002'),
  ('f8000000-0000-4000-8000-0000000000b6', NULL, 'Ursa', 'Account', false, 'f8000000-0000-4000-8000-000000000003');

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

-- create_league_player_merge call text for source, target and seasons.
CREATE FUNCTION pg_temp.merge_sql(p_source text, p_target text, p_seasons text)
RETURNS text
LANGUAGE sql
AS $$
  SELECT format(
    'SELECT public.create_league_player_merge(%L, %L, %L, %s, %L)',
    'f8000000-0000-4000-8000-0000000000a1', 'f8000000-0000-4000-8000-0000000000' || p_source,
    'f8000000-0000-4000-8000-0000000000' || p_target, p_seasons, 'f8000000-0000-4000-8000-000000000004');
$$;

SELECT has_table('public', 'league_player_merges', 'league_player_merges exists');
SELECT is(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.league_player_merges'::regclass),
  true,
  'league_player_merges has row level security on'
);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'f8000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  pg_temp.merge_sql('b1', 'b2', 'NULL'),
  '42501', NULL, 'a signed-in user cannot call create_league_player_merge'
);
SELECT throws_ok(
  $$SELECT public.undo_league_player_merge('f8000000-0000-4000-8000-0000000000a1', gen_random_uuid(), 'f8000000-0000-4000-8000-000000000001')$$,
  '42501', NULL, 'a signed-in user cannot call undo_league_player_merge'
);
RESET ROLE;

SELECT is(pg_temp.error_hint(pg_temp.merge_sql('b1', 'b2', $$ARRAY['Spring 2024']$$)), NULL, 'A into B for Spring 2024 is saved');
SELECT is(
  pg_temp.error_hint(pg_temp.merge_sql('b1', 'b2', $$ARRAY['Spring 2024','Spring 2025']$$)),
  'merge_seasons_overlap', 'a combine overlapping an earlier season is refused'
);
SELECT is(pg_temp.error_hint(pg_temp.merge_sql('b1', 'b3', 'NULL')), 'merge_seasons_overlap', 'all seasons overlaps every season');
SELECT is(pg_temp.error_hint(pg_temp.merge_sql('b1', 'b3', $$ARRAY['Spring 2025']$$)), NULL, 'the same duplicate may go to another player for another season');
SELECT is(pg_temp.error_hint(pg_temp.merge_sql('b1', 'b1', 'NULL')), 'merge_same_player', 'a player cannot be combined into itself');
SELECT is(pg_temp.error_hint(pg_temp.merge_sql('b4', 'b2', 'NULL')), 'merge_guest_player', 'a guest-only player cannot be combined');
SELECT is(pg_temp.error_hint(pg_temp.merge_sql('b5', 'b6', 'NULL')), 'merge_different_accounts', 'two accounts cannot be combined');
SELECT is(pg_temp.error_hint(pg_temp.merge_sql('b5', 'b3', $$ARRAY['Fall 2020']$$)), 'merge_source_has_account', 'a duplicate with the account cannot go into one without');
SELECT is(pg_temp.error_hint(pg_temp.merge_sql('b2', 'b5', $$ARRAY['Fall 2020']$$)), NULL, 'a record without an account can go into one with it');
SELECT is(pg_temp.error_hint(pg_temp.merge_sql('b2', 'b3', $$ARRAY['Spring 2024']$$)), NULL, 'a chain A into B into C is allowed');
SELECT is(pg_temp.error_hint(pg_temp.merge_sql('b3', 'b1', $$ARRAY['Spring 2024']$$)), 'merge_cycle', 'a combine that loops back is refused');

SELECT is(
  pg_temp.error_hint(format(
    'SELECT public.undo_league_player_merge(%L, %L, %L)',
    'f8000000-0000-4000-8000-0000000000a2',
    (SELECT id FROM public.league_player_merges WHERE source_player_id = 'f8000000-0000-4000-8000-0000000000b1' AND seasons = ARRAY['Spring 2024']),
    'f8000000-0000-4000-8000-000000000001')),
  'merge_not_found', 'undo in another league is refused'
);
SELECT is(
  pg_temp.error_hint(format(
    'SELECT public.undo_league_player_merge(%L, %L, %L)',
    'f8000000-0000-4000-8000-0000000000a1',
    (SELECT id FROM public.league_player_merges WHERE source_player_id = 'f8000000-0000-4000-8000-0000000000b1' AND seasons = ARRAY['Spring 2024']),
    'f8000000-0000-4000-8000-000000000001')),
  NULL, 'undo is saved'
);
SELECT isnt(
  (SELECT undone_at FROM public.league_player_merges WHERE source_player_id = 'f8000000-0000-4000-8000-0000000000b1' AND seasons = ARRAY['Spring 2024']),
  NULL, 'undo stamps undone_at'
);
SELECT is(
  pg_temp.error_hint(format(
    'SELECT public.undo_league_player_merge(%L, %L, %L)',
    'f8000000-0000-4000-8000-0000000000a1',
    (SELECT id FROM public.league_player_merges WHERE source_player_id = 'f8000000-0000-4000-8000-0000000000b1' AND seasons = ARRAY['Spring 2024']),
    'f8000000-0000-4000-8000-000000000001')),
  'merge_not_found', 'undoing twice is refused'
);
SELECT is(pg_temp.error_hint(pg_temp.merge_sql('b1', 'b2', $$ARRAY['Spring 2024']$$)), NULL, 'an undone combine no longer overlaps');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'f8000000-0000-4000-8000-000000000001', true);
SELECT throws_ok($$SELECT id FROM public.league_player_merges$$, '42501', NULL, 'signed-in users cannot read combines');
RESET ROLE;

-- Deleting the admin's account keeps their combines.
DELETE FROM auth.users WHERE id = 'f8000000-0000-4000-8000-000000000004';
SELECT is(
  (SELECT count(*)::int FROM public.league_player_merges WHERE created_by IS NULL),
  (SELECT count(*)::int FROM public.league_player_merges),
  'deleting the admin who made combines keeps them, with no author'
);

SELECT * FROM finish();
ROLLBACK;
