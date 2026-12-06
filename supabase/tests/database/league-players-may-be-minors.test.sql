BEGIN;
SELECT plan(6);

-- Users: 1 creator, 2 league admin, 3 league manager.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('f7000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'players-minors-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 3) AS n
ON CONFLICT (id) DO NOTHING;

SELECT col_not_null('public', 'leagues', 'players_may_be_minors', 'players_may_be_minors is NOT NULL');
SELECT col_default_is('public', 'leagues', 'players_may_be_minors', 'true', 'players_may_be_minors defaults to true');

INSERT INTO public.leagues (id, name, slug, created_by)
VALUES ('f7000000-0000-4000-8000-000000000002', 'Minors League', 'players-minors-test',
        'f7000000-0000-4000-8000-000000000001');

SELECT is(
  (SELECT players_may_be_minors FROM public.leagues WHERE id = 'f7000000-0000-4000-8000-000000000002'),
  true,
  'a new league starts as possibly having minors'
);

INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('f7000000-0000-4000-8000-000000000002', 'f7000000-0000-4000-8000-000000000002', 'league_admin'),
  ('f7000000-0000-4000-8000-000000000002', 'f7000000-0000-4000-8000-000000000003', 'league_manager');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'f7000000-0000-4000-8000-000000000003', true);
SELECT throws_ok(
  $$UPDATE public.leagues SET players_may_be_minors = false WHERE id = 'f7000000-0000-4000-8000-000000000002'$$,
  'P0001', NULL, 'a league manager cannot turn off the minors rule');

SELECT set_config('request.jwt.claim.sub', 'f7000000-0000-4000-8000-000000000002', true);
SELECT lives_ok(
  $$UPDATE public.leagues SET players_may_be_minors = false WHERE id = 'f7000000-0000-4000-8000-000000000002'$$,
  'a league admin can turn off the minors rule');
RESET ROLE;

SELECT is(
  (SELECT players_may_be_minors FROM public.leagues WHERE id = 'f7000000-0000-4000-8000-000000000002'),
  false,
  'the league admin''s change was saved'
);

SELECT * FROM finish();
ROLLBACK;
