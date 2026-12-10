BEGIN;
SELECT plan(20);

-- admin_search_entities (20261221000002): one search across players, coaches,
-- teams, leagues and organizations for the platform admin "Find a customer"
-- page. The text is matched literally (%, _ and \ are never wildcards), case
-- insensitively, with one total_count over every match.

-- The names of the rows a search returns, in order.
CREATE FUNCTION pg_temp.names(p_query text, p_types text[]) RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(s.name), '{}') FROM public.admin_search_entities(p_query, p_types, 25, 0) s
$$;
CREATE FUNCTION pg_temp.hits(p_query text, p_types text[]) RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::int FROM public.admin_search_entities(p_query, p_types, 25, 0)
$$;

-- Users: fd1…01 creates everything; 02 is a player and a coach; 03 has only a
-- guest-only player row; 04 has only a recruiting profile; 05 was a coach
-- (inactive); 06 is a scorekeeper.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('fd100000-0000-4000-8000-0000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       e, 'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM (VALUES ('01', 'search-owner@example.test'), ('02', 'srch-dual@example.test'), ('03', 'search-guest@example.test'),
             ('04', 'search-handle@example.test'), ('05', 'search-gone@example.test'), ('06', 'search-keeper@example.test')) AS u (n, e)
ON CONFLICT (id) DO NOTHING;

UPDATE public.user_profiles AS up SET first_name = v.f, last_name = v.l
FROM (VALUES ('fd100000-0000-4000-8000-000000000001'::uuid, 'Owner', 'Account'),
             ('fd100000-0000-4000-8000-000000000002'::uuid, 'Srchdual', 'Person'),
             ('fd100000-0000-4000-8000-000000000003'::uuid, 'Srchguest', 'Only'),
             ('fd100000-0000-4000-8000-000000000004'::uuid, 'Handle', 'Holder'),
             ('fd100000-0000-4000-8000-000000000005'::uuid, 'Srchgone', 'Coach'),
             ('fd100000-0000-4000-8000-000000000006'::uuid, 'Srchkeeper', 'Scorer')) AS v (id, f, l)
WHERE up.id = v.id;

INSERT INTO public.organizations (id, name, slug, created_by) VALUES
  ('fd200000-0000-4000-8000-000000000001', 'Srchmix Org', 'srchmix-org', 'fd100000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('fd300000-0000-4000-8000-000000000001', 'Srchmix League', 'srchmix-league', 'fd100000-0000-4000-8000-000000000001', 'fd200000-0000-4000-8000-000000000001'),
  ('fd300000-0000-4000-8000-000000000002', 'Quiet Valley League', 'qvl-slugonly-x', 'fd100000-0000-4000-8000-000000000001', 'fd200000-0000-4000-8000-000000000001');

INSERT INTO public.teams (id, name, created_by) VALUES
  ('fd400000-0000-4000-8000-000000000001', 'Srch Team 50% Off', 'fd100000-0000-4000-8000-000000000001'),
  ('fd400000-0000-4000-8000-000000000002', 'Srch Team 500', 'fd100000-0000-4000-8000-000000000001'),
  ('fd400000-0000-4000-8000-000000000003', 'Srch a_b Club', 'fd100000-0000-4000-8000-000000000001'),
  ('fd400000-0000-4000-8000-000000000004', 'Srch axb Club', 'fd100000-0000-4000-8000-000000000001'),
  ('fd400000-0000-4000-8000-000000000005', 'Srch back\slash', 'fd100000-0000-4000-8000-000000000001'),
  ('fd400000-0000-4000-8000-000000000006', 'Srch backslash', 'fd100000-0000-4000-8000-000000000001'),
  ('fd400000-0000-4000-8000-000000000007', 'Srch Dual Team', 'fd100000-0000-4000-8000-000000000001'),
  ('fd400000-0000-4000-8000-000000000008', 'Srch Coach A', 'fd100000-0000-4000-8000-000000000001'),
  ('fd400000-0000-4000-8000-000000000009', 'Srch Coach B', 'fd100000-0000-4000-8000-000000000001'),
  ('fd400000-0000-4000-8000-000000000010', 'Srchmix Team', 'fd100000-0000-4000-8000-000000000001');
INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('fd300000-0000-4000-8000-000000000001', 'fd400000-0000-4000-8000-000000000010', true);

INSERT INTO public.team_members (team_id, user_id, role, is_active) VALUES
  ('fd400000-0000-4000-8000-000000000008', 'fd100000-0000-4000-8000-000000000002', 'head_coach', true),
  ('fd400000-0000-4000-8000-000000000009', 'fd100000-0000-4000-8000-000000000002', 'assistant_coach', true),
  ('fd400000-0000-4000-8000-000000000008', 'fd100000-0000-4000-8000-000000000005', 'assistant_coach', false),
  ('fd400000-0000-4000-8000-000000000008', 'fd100000-0000-4000-8000-000000000006', 'scorekeeper', true);

INSERT INTO public.players (id, team_id, user_id, first_name, last_name, is_active, is_guest_only) VALUES
  ('fd500000-0000-4000-8000-000000000002', 'fd400000-0000-4000-8000-000000000007', 'fd100000-0000-4000-8000-000000000002', 'Srchdual', 'Person', true, false),
  ('fd500000-0000-4000-8000-000000000003', NULL, 'fd100000-0000-4000-8000-000000000003', 'Srchguest', 'Only', true, true);
INSERT INTO public.player_team_memberships (player_id, team_id, is_active) VALUES
  ('fd500000-0000-4000-8000-000000000002', 'fd400000-0000-4000-8000-000000000007', true);

INSERT INTO public.player_profiles (user_id, handle) VALUES
  ('fd100000-0000-4000-8000-000000000004', 'srchhandle');

-- 1. The text is literal: %, _ and \ are never wildcards or escapes.
SELECT is(pg_temp.names('50%', '{team}'), ARRAY['Srch Team 50% Off'], '50% matches a literal percent sign, not 500');
SELECT is(pg_temp.names('a_b', '{team}'), ARRAY['Srch a_b Club'], 'a_b matches a literal underscore, not axb');
SELECT is(pg_temp.names('k\s', '{team}'), ARRAY['Srch back\slash'], 'a backslash is matched as itself');
SELECT is(pg_temp.hits('50%,x)', NULL), 0, 'commas and parentheses are plain text');

-- 2. People: a player who coaches is two rows; matched by name, email or handle.
SELECT results_eq(
  $$SELECT entity_type, entity_id, name, subtitle FROM public.admin_search_entities('Srchdual', NULL, 25, 0)$$,
  $$VALUES ('coach'::text, 'fd100000-0000-4000-8000-000000000002'::uuid, 'Srchdual Person'::text, 'Coach of 2 teams'::text),
           ('player', 'fd100000-0000-4000-8000-000000000002', 'Srchdual Person', 'Srch Dual Team')$$,
  'a user who is a player and a coach returns two rows, each keyed by the user');
SELECT is(pg_temp.hits('SRCH-DUAL@example', NULL), 2, 'people are found by email, case-insensitively');
SELECT results_eq(
  $$SELECT entity_type, entity_id, name, subtitle FROM public.admin_search_entities('srchhandle', '{player}', 25, 0)$$,
  $$VALUES ('player'::text, 'fd100000-0000-4000-8000-000000000004'::uuid, 'Handle Holder'::text, '@srchhandle'::text)$$,
  'a recruiting profile alone makes a player, found by handle');
SELECT is(pg_temp.hits('Holder', '{player}'), 1, 'a profile-only player is found by last name');
SELECT is(pg_temp.hits('Srchguest', NULL), 0, 'guest-only player rows make nobody a player');
SELECT is(pg_temp.hits('Srchgone', NULL), 0, 'an inactive coaching seat makes nobody a coach');
SELECT is(pg_temp.hits('Srchkeeper', NULL), 0, 'a scorekeeper is not a coach');
SELECT is(pg_temp.hits('Srchdual', '{coach}'), 1, 'p_types narrows people to coaches');

-- 3. Teams, leagues and organizations, with type filter, order and paging.
SELECT results_eq(
  $$SELECT entity_type, name, subtitle FROM public.admin_search_entities('Srchmix', '{league}', 25, 0)$$,
  $$VALUES ('league'::text, 'Srchmix League'::text, 'Srchmix Org'::text)$$,
  'p_types {league} returns only leagues, with the organization as subtitle');
SELECT results_eq(
  $$SELECT entity_type, name, subtitle FROM public.admin_search_entities('Srchmix', NULL, 25, 0)$$,
  $$VALUES ('league'::text, 'Srchmix League'::text, 'Srchmix Org'::text),
           ('organization', 'Srchmix Org', NULL),
           ('team', 'Srchmix Team', 'Srchmix League')$$,
  'every type, ordered by name; a team''s subtitle is its league');
SELECT is((SELECT count(*)::int FROM public.admin_search_entities('SRCHMIX', NULL, 1, 0)), 1, 'p_limit 1 returns one row');
SELECT is((SELECT total_count FROM public.admin_search_entities('SRCHMIX', NULL, 1, 0)), 3::bigint,
  'total_count counts every match, not just the page');
SELECT is((SELECT name FROM public.admin_search_entities('Srchmix', NULL, 1, 1)), 'Srchmix Org', 'p_offset pages through the matches');
SELECT is(pg_temp.names('slugonly-x', '{league}'), ARRAY['Quiet Valley League'], 'leagues are found by slug');

-- 4. Input and access.
SELECT throws_ok($$SELECT * FROM public.admin_search_entities('Srchmix', '{team,banana}', 25, 0)$$,
  '22023', NULL, 'an unknown type is refused');
SELECT ok(NOT has_function_privilege('authenticated', 'public.admin_search_entities(text, text[], integer, integer)', 'execute')
          AND NOT has_function_privilege('anon', 'public.admin_search_entities(text, text[], integer, integer)', 'execute'),
  'signed-in and anonymous users cannot search');

SELECT * FROM finish();
ROLLBACK;
