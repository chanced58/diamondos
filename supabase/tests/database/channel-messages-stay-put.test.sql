BEGIN;
SELECT plan(26);

-- Users: 1 posts everywhere, 2 can post in the first channel of each kind and
-- only read the second, 3 reads League A news and nothing else. Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('d1000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'stay-put-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 3) AS n
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.teams (id, name, created_by) VALUES
  ('d2000000-0000-4000-8000-000000000001', 'Stay Put Huskies', 'd1000000-0000-4000-8000-000000000001');
-- Posting takes an active seat on the team (20261231230000).
INSERT INTO public.team_members (team_id, user_id, role) VALUES
  ('d2000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002', 'player');
INSERT INTO public.channels (id, team_id, channel_type, name, created_by) VALUES
  ('d3000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'topic', 'Chat', 'd1000000-0000-4000-8000-000000000001'),
  ('d3000000-0000-4000-8000-000000000002', 'd2000000-0000-4000-8000-000000000001', 'announcement', 'Announcements', 'd1000000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('d4000000-0000-4000-8000-000000000001', 'Stay Put League A', 'stay-put-league-a', 'd1000000-0000-4000-8000-000000000001'),
  ('d4000000-0000-4000-8000-000000000002', 'Stay Put League B', 'stay-put-league-b', 'd1000000-0000-4000-8000-000000000001');
-- League channels: 1 and 2 in league A, 3 in league B, which user 2 is not in.
INSERT INTO public.league_channels (id, league_id, channel_type, name, created_by) VALUES
  ('d5000000-0000-4000-8000-000000000001', 'd4000000-0000-4000-8000-000000000001', 'topic', 'League chat', 'd1000000-0000-4000-8000-000000000001'),
  ('d5000000-0000-4000-8000-000000000002', 'd4000000-0000-4000-8000-000000000001', 'announcement', 'League A news', 'd1000000-0000-4000-8000-000000000001'),
  ('d5000000-0000-4000-8000-000000000003', 'd4000000-0000-4000-8000-000000000002', 'announcement', 'League B news', 'd1000000-0000-4000-8000-000000000001');

-- Only the memberships written here, whatever triggers added.
DELETE FROM public.channel_members WHERE channel_id::text LIKE 'd3000000-%';
DELETE FROM public.league_channel_members WHERE league_channel_id::text LIKE 'd5000000-%';
INSERT INTO public.channel_members (channel_id, user_id, can_post) VALUES
  ('d3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002', true),
  ('d3000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000002', false);
INSERT INTO public.league_channel_members (league_channel_id, user_id, can_post) VALUES
  ('d5000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002', true),
  ('d5000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000002', false),
  ('d5000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000003', false);
INSERT INTO public.league_messages (league_channel_id, sender_id, body)
VALUES ('d5000000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000001', 'league B only');

-- Columns of a table a role may write.
CREATE FUNCTION pg_temp.writable_columns(p_role text, p_table regclass, p_privilege text)
RETURNS text[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(attname::text ORDER BY attname), '{}') FROM pg_attribute
  WHERE attrelid = p_table AND attnum > 0 AND NOT attisdropped
    AND has_column_privilege(p_role, attrelid, attnum, p_privilege);
$$;
SELECT is(pg_temp.writable_columns('authenticated', 'public.league_channel_members', 'UPDATE'), ARRAY['last_read_at'],
  'last_read_at is the only league membership column signed-in users may update');
SELECT is(pg_temp.writable_columns('authenticated', 'public.league_channel_members', 'INSERT'), '{}'::text[],
  'signed-in users cannot insert league memberships');
SELECT is(pg_temp.writable_columns('authenticated', 'public.messages', 'UPDATE'), '{}'::text[],
  'signed-in users update no message column');
SELECT is(pg_temp.writable_columns('authenticated', 'public.league_messages', 'UPDATE'), '{}'::text[],
  'signed-in users update no league message column');
SELECT is(
  pg_temp.writable_columns('anon', 'public.league_channel_members', 'UPDATE')
    || pg_temp.writable_columns('anon', 'public.league_channel_members', 'INSERT')
    || pg_temp.writable_columns('anon', 'public.messages', 'UPDATE')
    || pg_temp.writable_columns('anon', 'public.league_messages', 'UPDATE'),
  '{}'::text[], 'anonymous users hold none of these grants');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000002', true);

-- Sending still works, including the phone's upsert (ON CONFLICT DO NOTHING).
SELECT lives_ok(
  $$ INSERT INTO public.messages (id, channel_id, sender_id, body, parent_id)
     VALUES ('d6000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002', 'hello', NULL)
     ON CONFLICT (id) DO NOTHING $$,
  'the phone sends a message');
SELECT lives_ok(
  $$ INSERT INTO public.messages (id, channel_id, sender_id, body, parent_id)
     VALUES ('d6000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002', 'hello', NULL)
     ON CONFLICT (id) DO NOTHING $$,
  'and can send it again after a lost answer');
SELECT lives_ok(
  $$ INSERT INTO public.league_messages (id, league_channel_id, sender_id, body)
     VALUES ('d7000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000002', 'hello league') $$,
  'a member who can post sends a league message');

-- A read-only channel stays read-only.
SELECT throws_ok(
  $$ INSERT INTO public.messages (channel_id, sender_id, body)
     VALUES ('d3000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000002', 'fake news') $$,
  '42501', NULL, 'a read-only member cannot post an announcement');
SELECT throws_ok(
  $$ UPDATE public.messages SET channel_id = 'd3000000-0000-4000-8000-000000000002'
     WHERE id = 'd6000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'nor move a message into the announcement channel');
SELECT throws_ok(
  $$ UPDATE public.league_messages SET league_channel_id = 'd5000000-0000-4000-8000-000000000002'
     WHERE id = 'd7000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'nor move a league message into the announcement channel');
SELECT throws_ok(
  $$ UPDATE public.messages SET is_pinned = true, created_at = '2020-01-01' WHERE id = 'd6000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'a sender cannot pin or backdate a sent message');
SELECT throws_ok(
  $$ UPDATE public.league_messages SET is_pinned = true, created_at = '2020-01-01' WHERE id = 'd7000000-0000-4000-8000-000000000001' $$,
  '42501', NULL, 'nor a sent league message');

-- A league membership stays in its channel.
SELECT is((SELECT count(*)::int FROM public.league_messages WHERE body = 'league B only'), 0,
  'a member of league A reads nothing of league B');
SELECT throws_ok(
  $$ UPDATE public.league_channel_members SET league_channel_id = 'd5000000-0000-4000-8000-000000000003'
     WHERE league_channel_id = 'd5000000-0000-4000-8000-000000000001' AND user_id = 'd1000000-0000-4000-8000-000000000002' $$,
  '42501', NULL, 'a member cannot move their membership into another league''s channel');
SELECT is((SELECT count(*)::int FROM public.league_messages WHERE body = 'league B only'), 0,
  'and still reads nothing of league B');
SELECT throws_ok(
  $$ UPDATE public.league_channel_members SET can_post = true
     WHERE league_channel_id = 'd5000000-0000-4000-8000-000000000002' AND user_id = 'd1000000-0000-4000-8000-000000000002' $$,
  '42501', NULL, 'a read-only league member cannot grant themselves can_post');
SELECT lives_ok(
  $$ UPDATE public.league_channel_members SET last_read_at = '2026-01-02T00:00:00Z'
     WHERE league_channel_id = 'd5000000-0000-4000-8000-000000000002' $$,
  'a member can still mark a league channel read');
-- With a WHERE clause the SELECT policy also checks the new row, which hid this
-- gap; without one only the UPDATE policy applies.
SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000003', true);
SELECT throws_ok(
  $$ UPDATE public.league_channel_members SET league_channel_id = 'd5000000-0000-4000-8000-000000000003' $$,
  '42501', NULL, 'a membership cannot be moved by an update with no WHERE clause either');
SELECT is((SELECT count(*)::int FROM public.league_messages WHERE body = 'league B only'), 0,
  'so that member reads nothing of league B');
RESET ROLE;

SELECT results_eq(
  $$ SELECT channel_id, body, is_pinned FROM public.messages WHERE sender_id = 'd1000000-0000-4000-8000-000000000002' $$,
  $$ VALUES ('d3000000-0000-4000-8000-000000000001'::uuid, 'hello'::text, false) $$,
  'the message was saved once and is where it was sent');
SELECT results_eq(
  $$ SELECT league_channel_id, is_pinned FROM public.league_messages WHERE sender_id = 'd1000000-0000-4000-8000-000000000002' $$,
  $$ VALUES ('d5000000-0000-4000-8000-000000000001'::uuid, false) $$,
  'so is the league message');
SELECT results_eq(
  $$ SELECT league_channel_id, can_post, last_read_at FROM public.league_channel_members
     WHERE user_id = 'd1000000-0000-4000-8000-000000000002' ORDER BY league_channel_id $$,
  $$ VALUES ('d5000000-0000-4000-8000-000000000001'::uuid, true, NULL::timestamptz),
            ('d5000000-0000-4000-8000-000000000002'::uuid, false, '2026-01-02T00:00:00Z'::timestamptz) $$,
  'the memberships are unchanged but for the read time');

-- What the server does with the service role keeps working.
SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$ UPDATE public.messages SET deleted_at = now(), body = '' WHERE id = 'd6000000-0000-4000-8000-000000000001' $$,
  'the service role still deletes a message');
SELECT lives_ok(
  $$ UPDATE public.league_channel_members SET last_read_at = now()
     WHERE user_id = 'd1000000-0000-4000-8000-000000000002' $$,
  'the service role still marks league channels read');
RESET ROLE;
SELECT isnt((SELECT deleted_at FROM public.messages WHERE id = 'd6000000-0000-4000-8000-000000000001'), NULL,
  'the deleted message is marked deleted');

SELECT * FROM finish();
ROLLBACK;
