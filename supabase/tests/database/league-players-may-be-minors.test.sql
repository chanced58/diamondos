BEGIN;
SELECT plan(3);

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('f7000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'players-minors-1@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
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

SELECT * FROM finish();
ROLLBACK;
