BEGIN;
SELECT plan(27);

-- Users: 1 coach (sender), 2 player (reader), 3 player no longer on the team,
-- 4 platform admin with no seat on the team.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('a1000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'message-alerts-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 4) AS n
ON CONFLICT (id) DO NOTHING;
UPDATE public.user_profiles SET is_platform_admin = true WHERE id = 'a1000000-0000-4000-8000-000000000004';
INSERT INTO public.teams (id, name, created_by)
VALUES ('a2000000-0000-4000-8000-000000000001', 'Alert Huskies', 'a1000000-0000-4000-8000-000000000001');
INSERT INTO public.team_members (team_id, user_id, role, is_active) VALUES
  ('a2000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'head_coach', true),
  ('a2000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002', 'player', true),
  ('a2000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000003', 'player', false);
INSERT INTO public.channels (id, team_id, channel_type, name, created_by) VALUES
  ('a3000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 'announcement', 'Announcements', 'a1000000-0000-4000-8000-000000000001'),
  ('a3000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000001', 'topic', 'Carpool', 'a1000000-0000-4000-8000-000000000001'),
  ('a3000000-0000-4000-8000-000000000003', 'a2000000-0000-4000-8000-000000000001', 'direct', NULL, 'a1000000-0000-4000-8000-000000000001');
-- Everyone joined two hours ago and has read nothing.
INSERT INTO public.channel_members (channel_id, user_id, can_post, joined_at)
SELECT c.id, ('a1000000-0000-4000-8000-00000000000' || n)::uuid, true, now() - interval '2 hours'
FROM public.channels c, generate_series(1, 4) AS n
WHERE c.team_id = 'a2000000-0000-4000-8000-000000000001'
ON CONFLICT (channel_id, user_id) DO UPDATE SET joined_at = excluded.joined_at, last_read_at = NULL;

CREATE FUNCTION pg_temp.unread(p_channel uuid) RETURNS int LANGUAGE sql AS $$
  SELECT coalesce((SELECT unread FROM public.unread_channel_counts() WHERE channel_id = p_channel), 0);
$$;

-- 1. A message is saved when the job isn't configured, and the gap is logged.
SELECT lives_ok(
  $$ INSERT INTO public.messages (channel_id, sender_id, body, created_at) VALUES
     ('a3000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Before they joined', now() - interval '3 hours') $$,
  'a message is saved when the job configuration is missing'
);
SELECT is(
  (SELECT count(*) FROM public.app_error_log WHERE area = 'job.config' AND details ->> 'job' = 'message-notifications'),
  1::bigint, 'the missing configuration is logged'
);

-- 2. Configured: one call for each announcement or direct message, none for a topic.
SELECT vault.create_secret('http://127.0.0.1:54321/functions/v1', 'job_functions_base_url');
SELECT vault.create_secret('test-internal-secret', 'job_internal_secret');
INSERT INTO public.messages (channel_id, sender_id, body, created_at) VALUES
  ('a3000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'Topic', now() - interval '50 minutes');
SELECT is((SELECT count(*) FROM public.job_runs WHERE job = 'message-notifications'), 0::bigint,
  'a topic message calls nothing');
INSERT INTO public.messages (id, channel_id, sender_id, body, created_at) VALUES
  ('a4000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'One', now() - interval '40 minutes'),
  ('a4000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Two', now() - interval '30 minutes');
SELECT is((SELECT count(*) FROM public.job_runs WHERE job = 'message-notifications' AND request_id IS NOT NULL), 2::bigint,
  'each announcement calls the function once');
INSERT INTO public.messages (channel_id, sender_id, body, created_at) VALUES
  ('a3000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000002', 'My own', now() - interval '20 minutes');
SELECT is((SELECT count(*) FROM public.job_runs WHERE job = 'message-notifications' AND request_id IS NOT NULL), 3::bigint,
  'a direct message calls the function');
INSERT INTO public.messages (channel_id, sender_id, body, created_at, deleted_at) VALUES
  ('a3000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', '', now() - interval '10 minutes', now());

-- A message written offline keeps both times: when it was written, and when it arrived.
SELECT col_is_null('public', 'messages', 'composed_at', 'messages.composed_at is optional');

-- 3. Counts, as the player.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000002', true);
SELECT is(pg_temp.unread('a3000000-0000-4000-8000-000000000001'), 2,
  'two announcements are unread; one from before joining and a deleted one are not');
SELECT is(pg_temp.unread('a3000000-0000-4000-8000-000000000002'), 1, 'a topic message is unread');
SELECT is(pg_temp.unread('a3000000-0000-4000-8000-000000000003'), 0, 'their own message is not unread');
SELECT results_eq(
  $$ SELECT team_id, channel_type FROM public.unread_channel_counts() ORDER BY channel_type $$,
  $$ VALUES ('a2000000-0000-4000-8000-000000000001'::uuid, 'announcement'), ('a2000000-0000-4000-8000-000000000001'::uuid, 'topic') $$,
  'only channels with unread messages are listed, with their team and type'
);

-- 4. Someone off the team counts nothing, though they are still in the channel.
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*) FROM public.unread_channel_counts()), 0::bigint, 'an inactive team member has no unread counts');

-- 5. Reading clears the caller's messages up to the one shown, and no further.
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000002', true);
SELECT lives_ok(
  $$ SELECT public.mark_channel_read('a3000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001') $$,
  'a member reads a channel up to a message');
SELECT is(pg_temp.unread('a3000000-0000-4000-8000-000000000001'), 1, 'a message after the one shown stays unread');
SELECT public.mark_channel_read('a3000000-0000-4000-8000-000000000002', 'a4000000-0000-4000-8000-000000000002');
SELECT is(pg_temp.unread('a3000000-0000-4000-8000-000000000002'), 1, 'a message of another channel marks nothing');
SELECT public.mark_channel_read('a3000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000002');
SELECT is(pg_temp.unread('a3000000-0000-4000-8000-000000000001'), 0, 'the channel is read');
SELECT public.mark_channel_read('a3000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001');
SELECT is(pg_temp.unread('a3000000-0000-4000-8000-000000000001'), 0, 'reading an older message never unreads a newer one');
SELECT is(pg_temp.unread('a3000000-0000-4000-8000-000000000002'), 1, 'other channels stay unread');
RESET ROLE;
SELECT is(
  (SELECT last_read_at FROM public.channel_members
    WHERE channel_id = 'a3000000-0000-4000-8000-000000000001' AND user_id = 'a1000000-0000-4000-8000-000000000001'),
  NULL::timestamptz, 'another member''s read time is untouched'
);

-- 6. Signed-out callers reach neither function.
SET LOCAL ROLE anon;
SELECT throws_ok($$ SELECT * FROM public.unread_channel_counts() $$, '42501', NULL, 'anon cannot read unread counts');
SELECT throws_ok($$ SELECT public.mark_channel_read('a3000000-0000-4000-8000-000000000001', 'a4000000-0000-4000-8000-000000000001') $$, '42501', NULL, 'anon cannot mark a channel read');
RESET ROLE;

-- 7. Only someone who may post reaches the push. (can_post is true here for everyone but the player.)
UPDATE public.channel_members SET can_post = false
WHERE channel_id = 'a3000000-0000-4000-8000-000000000001' AND user_id = 'a1000000-0000-4000-8000-000000000002';
CREATE TEMP TABLE calls_before AS SELECT count(*) AS n FROM public.job_runs WHERE job = 'message-notifications';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000002', true);
SELECT throws_ok(
  $$ UPDATE public.channel_members SET can_post = true WHERE user_id = auth.uid() $$,
  '42501', NULL, 'a read-only member cannot let themselves post');
SELECT throws_ok(
  $$ INSERT INTO public.messages (channel_id, sender_id, body) VALUES ('a3000000-0000-4000-8000-000000000001', auth.uid(), 'Not a coach') $$,
  '42501', NULL, 'a read-only member cannot announce');
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000003', true);
SELECT throws_ok(
  $$ INSERT INTO public.messages (channel_id, sender_id, body) VALUES ('a3000000-0000-4000-8000-000000000001', auth.uid(), 'Off the team') $$,
  '42501', NULL, 'someone off the team cannot post, though still in the channel');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.job_runs WHERE job = 'message-notifications'), (SELECT n FROM calls_before),
  'none of them sent a push');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000001', true);
SELECT lives_ok(
  $$ INSERT INTO public.messages (channel_id, sender_id, body) VALUES ('a3000000-0000-4000-8000-000000000001', auth.uid(), 'From the coach') $$,
  'an active coach still posts');
SELECT set_config('request.jwt.claim.sub', 'a1000000-0000-4000-8000-000000000004', true);
SELECT lives_ok(
  $$ INSERT INTO public.messages (channel_id, sender_id, body) VALUES ('a3000000-0000-4000-8000-000000000001', auth.uid(), 'From an admin') $$,
  'a platform admin in the channel still posts without a seat');
RESET ROLE;

-- 8. The Jobs panel shows it.
SET LOCAL ROLE service_role;
SELECT is((SELECT enabled FROM public.admin_job_health() WHERE job = 'message-notifications'), true,
  'admin_job_health lists the job, on');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
