BEGIN;
SELECT plan(4);

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('f6000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'adult-rec-level-1@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

SELECT lives_ok(
  $$INSERT INTO public.leagues (id, name, slug, created_by, level)
    VALUES ('f6000000-0000-4000-8000-000000000002', 'Adult Rec League', 'adult-rec-level-test',
            'f6000000-0000-4000-8000-000000000001', 'adult_recreation')$$,
  'a league can be Adult Recreation'
);

SELECT lives_ok(
  $$INSERT INTO public.teams (id, name, created_by, level)
    VALUES ('f6000000-0000-4000-8000-000000000003', 'Adult Rec Team',
            'f6000000-0000-4000-8000-000000000001', 'adult_recreation')$$,
  'a team can be Adult Recreation'
);

SELECT throws_ok(
  $$UPDATE public.leagues SET level = 'beer_league' WHERE id = 'f6000000-0000-4000-8000-000000000002'$$,
  '23514', NULL,
  'a league still refuses an unknown level'
);

SELECT throws_ok(
  $$UPDATE public.teams SET level = 'beer_league' WHERE id = 'f6000000-0000-4000-8000-000000000003'$$,
  '23514', NULL,
  'a team still refuses an unknown level'
);

SELECT * FROM finish();
ROLLBACK;
