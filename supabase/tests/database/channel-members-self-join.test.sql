BEGIN;
SELECT plan(18);

-- Users: 1 coach and 2 player on the team, 3 on no team. Email-provider
-- signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('c1000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'channel-self-join-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 3) AS n
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.teams (id, name, created_by) VALUES
  ('c2000000-0000-4000-8000-000000000001', 'Self Join Huskies', 'c1000000-0000-4000-8000-000000000001');
INSERT INTO public.team_members (team_id, user_id, role) VALUES
  ('c2000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'head_coach'),
  ('c2000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000002', 'player');

-- Channels: 1 announcements (the player reads), 2 a DM the player is not in.
INSERT INTO public.channels (id, team_id, channel_type, name, created_by) VALUES
  ('c3000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001', 'announcement', 'Announcements', 'c1000000-0000-4000-8000-000000000001'),
  ('c3000000-0000-4000-8000-000000000002', 'c2000000-0000-4000-8000-000000000001', 'direct', NULL, 'c1000000-0000-4000-8000-000000000001');
DELETE FROM public.channel_members
WHERE channel_id IN ('c3000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002');

SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$ INSERT INTO public.channel_members (channel_id, user_id, can_post) VALUES
       ('c3000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', true),
       ('c3000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000002', false),
       ('c3000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000001', true) $$,
  'the service role adds channel members');
RESET ROLE;
INSERT INTO public.messages (channel_id, sender_id, body)
VALUES ('c3000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000001', 'private');

SELECT is(
  (SELECT count(*)::int FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'channel_members' AND cmd IN ('INSERT', 'ALL')),
  0, 'no policy lets a user insert channel members');
SELECT ok(NOT has_any_column_privilege('authenticated', 'public.channel_members', 'INSERT'),
  'signed-in users hold no insert grant');
SELECT ok(NOT has_any_column_privilege('anon', 'public.channel_members', 'INSERT'),
  'anonymous users hold no insert grant');
SELECT ok(NOT has_any_column_privilege('anon', 'public.channel_members', 'UPDATE'),
  'anonymous users hold no update grant');
SELECT is(
  (SELECT array_agg(attname::text ORDER BY attname) FROM pg_attribute
   WHERE attrelid = 'public.channel_members'::regclass AND attnum > 0 AND NOT attisdropped
     AND has_column_privilege('authenticated', attrelid, attnum, 'UPDATE')),
  ARRAY['last_read_at'], 'last_read_at is the only column signed-in users may update');

-- Put back the policy production carried, so what follows holds even with it.
CREATE POLICY "users_insert_own_channel_membership" ON public.channel_members
  FOR INSERT WITH CHECK (user_id = auth.uid());

-- Someone outside the team who knows the ids.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c1000000-0000-4000-8000-000000000003', true);
SELECT throws_ok(
  $$ INSERT INTO public.channel_members (channel_id, user_id, can_post)
     VALUES ('c3000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000003', true) $$,
  '42501', NULL, 'an outsider cannot join a direct message');
SELECT throws_ok(
  $$ INSERT INTO public.channel_members (channel_id, user_id)
     VALUES ('c3000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000003') $$,
  '42501', NULL, 'an outsider cannot join a team channel, even read-only');
SELECT is((SELECT count(*)::int FROM public.messages WHERE channel_id = 'c3000000-0000-4000-8000-000000000002'), 0,
  'an outsider reads none of the direct message');

-- A read-only member.
SELECT set_config('request.jwt.claim.sub', 'c1000000-0000-4000-8000-000000000002', true);
SELECT throws_ok(
  $$ INSERT INTO public.channel_members (channel_id, user_id, can_post)
     VALUES ('c3000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000002', true) $$,
  '42501', NULL, 'a teammate cannot join a direct message they are not in');
SELECT throws_ok(
  $$ UPDATE public.channel_members SET can_post = true
     WHERE channel_id = 'c3000000-0000-4000-8000-000000000001' AND user_id = 'c1000000-0000-4000-8000-000000000002' $$,
  '42501', NULL, 'a read-only member cannot grant themselves can_post');
SELECT throws_ok(
  $$ UPDATE public.channel_members SET last_read_at = now(), can_post = true
     WHERE channel_id = 'c3000000-0000-4000-8000-000000000001' AND user_id = 'c1000000-0000-4000-8000-000000000002' $$,
  '42501', NULL, 'nor alongside last_read_at');
SELECT throws_ok(
  $$ UPDATE public.channel_members SET channel_id = 'c3000000-0000-4000-8000-000000000002' $$,
  '42501', NULL, 'a member cannot move their membership to another channel');
SELECT lives_ok(
  $$ UPDATE public.channel_members SET last_read_at = '2026-01-02T00:00:00Z'
     WHERE channel_id = 'c3000000-0000-4000-8000-000000000001' $$,
  'a member can still mark the channel read');
SELECT throws_ok(
  $$ INSERT INTO public.messages (channel_id, sender_id, body)
     VALUES ('c3000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000002', 'hello') $$,
  '42501', NULL, 'a read-only member still cannot post');
RESET ROLE;

SELECT results_eq(
  $$ SELECT channel_id, can_post, last_read_at FROM public.channel_members
     WHERE user_id = 'c1000000-0000-4000-8000-000000000002' $$,
  $$ VALUES ('c3000000-0000-4000-8000-000000000001'::uuid, false, '2026-01-02T00:00:00Z'::timestamptz) $$,
  'the player is in one channel, read-only, with the read time saved');
SELECT is(
  (SELECT last_read_at FROM public.channel_members
   WHERE channel_id = 'c3000000-0000-4000-8000-000000000001' AND user_id = 'c1000000-0000-4000-8000-000000000001'),
  NULL, 'marking a channel read touches only the member''s own row');

SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$ INSERT INTO public.channel_members (channel_id, user_id, can_post)
     VALUES ('c3000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000002', true)
     ON CONFLICT (channel_id, user_id) DO UPDATE SET can_post = excluded.can_post $$,
  'the service role can still change posting rights by upsert');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
