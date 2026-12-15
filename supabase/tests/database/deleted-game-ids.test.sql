BEGIN;
SELECT plan(6);

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES
  ('91000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'deleted-games-coach@example.test', 'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now()),
  ('91000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'deleted-games-outsider@example.test', 'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.teams (id, name, created_by)
VALUES ('92000000-0000-4000-8000-000000000001', 'Deleted Games Team', '91000000-0000-4000-8000-000000000001');
INSERT INTO public.team_members (team_id, user_id, role)
VALUES ('92000000-0000-4000-8000-000000000001', '91000000-0000-4000-8000-000000000001', 'head_coach');
INSERT INTO public.games (id, team_id, opponent_name, scheduled_at, created_by)
VALUES ('93000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000001', 'Hornets', '2026-12-20 18:00:00+00', '91000000-0000-4000-8000-000000000001');

SET LOCAL ROLE authenticated;

-- The outsider can't see the team's game, but it still exists.
SELECT set_config('request.jwt.claim.sub', '91000000-0000-4000-8000-000000000002', true);
SELECT is(
  (SELECT count(*) FROM public.games WHERE id = '93000000-0000-4000-8000-000000000001'),
  0::bigint,
  'the outsider cannot see the game'
);
SELECT is(
  ARRAY(SELECT * FROM public.deleted_game_ids(ARRAY[
    '93000000-0000-4000-8000-000000000001',
    '93000000-0000-4000-8000-000000000099'
  ]::uuid[])),
  ARRAY['93000000-0000-4000-8000-000000000099']::uuid[],
  'a game hidden from the caller is not reported deleted; a missing one is'
);
SELECT is(
  ARRAY(SELECT * FROM public.deleted_game_ids(ARRAY[
    '93000000-0000-4000-8000-000000000099',
    '93000000-0000-4000-8000-000000000099',
    NULL
  ]::uuid[])),
  ARRAY['93000000-0000-4000-8000-000000000099']::uuid[],
  'repeated and null ids are answered once'
);
SELECT is(
  (SELECT count(*) FROM public.deleted_game_ids(NULL)),
  0::bigint,
  'no ids answers nothing'
);
SELECT throws_ok(
  $$ SELECT * FROM public.deleted_game_ids(ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 1001))) $$,
  '22023', 'Ask about at most 1000 games at a time',
  'more than 1000 ids is refused'
);

RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok(
  $$ SELECT * FROM public.deleted_game_ids(ARRAY['93000000-0000-4000-8000-000000000001']::uuid[]) $$,
  '42501', NULL,
  'anonymous callers cannot use it'
);

SELECT * FROM finish();
ROLLBACK;
