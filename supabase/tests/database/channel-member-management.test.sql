BEGIN;
SELECT plan(63);

-- Users: 1 head coach, 2 assistant, 3 athletic director, 4 player, 5 parent,
-- 6 no longer on the team, 7 platform admin with no seat, 8 another team's player.
CREATE FUNCTION pg_temp.u(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('e1000000-0000-4000-8000-00000000000' || n)::uuid;
$$;
CREATE FUNCTION pg_temp.c(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('e3000000-0000-4000-8000-00000000000' || n)::uuid;
$$;
CREATE FUNCTION pg_temp.team() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT 'e2000000-0000-4000-8000-000000000001'::uuid;
$$;

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT pg_temp.u(n), '00000000-0000-0000-0000-000000000000', 'channel-manage-' || n || '@example.test',
       'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 8) AS n
ON CONFLICT (id) DO NOTHING;
UPDATE public.user_profiles SET is_platform_admin = true WHERE id = pg_temp.u(7);
INSERT INTO public.teams (id, name, created_by) VALUES
  (pg_temp.team(), 'Channel Huskies', pg_temp.u(1)),
  ('e2000000-0000-4000-8000-000000000002', 'Channel Rivals', pg_temp.u(8));
INSERT INTO public.team_members (team_id, user_id, role, is_active) VALUES
  (pg_temp.team(), pg_temp.u(1), 'head_coach', true),
  (pg_temp.team(), pg_temp.u(2), 'assistant_coach', true),
  (pg_temp.team(), pg_temp.u(3), 'athletic_director', true),
  (pg_temp.team(), pg_temp.u(4), 'player', true),
  (pg_temp.team(), pg_temp.u(5), 'parent', true),
  (pg_temp.team(), pg_temp.u(6), 'player', false),
  ('e2000000-0000-4000-8000-000000000002', pg_temp.u(8), 'player', true);

-- Channels: 1 announcements, 2 topic, 3 a direct one between the player and head coach.
INSERT INTO public.channels (id, team_id, channel_type, name, description, created_by) VALUES
  (pg_temp.c(1), pg_temp.team(), 'announcement', 'Announcements', 'News', pg_temp.u(1)),
  (pg_temp.c(2), pg_temp.team(), 'topic', 'General', 'Talk', pg_temp.u(1)),
  (pg_temp.c(3), pg_temp.team(), 'direct', NULL, NULL, pg_temp.u(1));
INSERT INTO public.channel_members (channel_id, user_id, can_post) VALUES
  (pg_temp.c(3), pg_temp.u(1), true), (pg_temp.c(3), pg_temp.u(4), true),
  (pg_temp.c(2), pg_temp.u(7), true);
INSERT INTO public.messages (channel_id, sender_id, body)
SELECT pg_temp.c(n), pg_temp.u(1), 'hello' FROM generate_series(1, 3) AS n;

-- What a signed-in user reads: "channels/members/messages".
CREATE FUNCTION pg_temp.visible(p_user uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_user::text, true);
  PERFORM set_config('role', 'authenticated', true);
  EXECUTE 'SELECT (SELECT count(*) FROM public.channels) || ''/'' || (SELECT count(*) FROM public.channel_members)
                  || ''/'' || (SELECT count(*) FROM public.messages)' INTO v;
  PERFORM set_config('role', 'none', true);
  RETURN v;
END $$;
-- The channels (by number) a user is in, and whether they post in each.
CREATE FUNCTION pg_temp.seats(p_user uuid) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(right(channel_id::text, 1) || CASE WHEN can_post THEN 'w' ELSE 'r' END, ' ' ORDER BY channel_id), '')
  FROM public.channel_members WHERE user_id = p_user AND channel_id::text LIKE 'e3000000%';
$$;
CREATE FUNCTION pg_temp.hint_of(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  EXECUTE p_sql;
  RETURN 'no error';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v = PG_EXCEPTION_HINT;
  RETURN coalesce(nullif(v, ''), SQLSTATE);
END $$;

-- 1. The sync fills whole-team channels, posting by channel type and role.
SELECT public.sync_team_channel_membership(pg_temp.team(), pg_temp.u(n)) FROM generate_series(1, 7) AS n;
SELECT is(pg_temp.seats(pg_temp.u(1)), '1w 2w 3w', 'a head coach posts in every channel');
SELECT is(pg_temp.seats(pg_temp.u(2)), '1w 2w', 'an assistant coach posts announcements');
SELECT is(pg_temp.seats(pg_temp.u(3)), '1w 2w', 'an athletic director posts announcements');
SELECT is(pg_temp.seats(pg_temp.u(4)), '1r 2w 3w', 'a player reads announcements and posts in topics');
SELECT is(pg_temp.seats(pg_temp.u(6)), '', 'someone inactive is in nothing');
SELECT is(pg_temp.seats(pg_temp.u(7)), '2w', 'a platform admin keeps the channel they are in and gains none');
SELECT isnt(pg_temp.visible(pg_temp.u(4)), '0/0/0', 'an active player reads their channels');
SELECT is(split_part(pg_temp.visible(pg_temp.u(4)), '/', 3), '3', 'an active player reads all three messages');
SELECT is(split_part(pg_temp.visible(pg_temp.u(7)), '/', 3), '1', 'a platform admin reads the channel they are in');

-- 2. Leaving ends access, by deactivation.
UPDATE public.team_members SET is_active = false WHERE team_id = pg_temp.team() AND user_id = pg_temp.u(4);
SELECT is(pg_temp.seats(pg_temp.u(4)), '3w', 'deactivating removes team channels and keeps the direct one');
SELECT is(pg_temp.visible(pg_temp.u(4)), '0/0/0', 'a deactivated player reads nothing, their direct channel included');
SELECT is(split_part(pg_temp.visible(pg_temp.u(1)), '/', 3), '3', 'the other person keeps the direct conversation');

-- 3. A stale row alone gives no access.
INSERT INTO public.channel_members (channel_id, user_id, can_post) VALUES (pg_temp.c(2), pg_temp.u(6), true);
SELECT is(pg_temp.visible(pg_temp.u(6)), '0/0/0', 'a channel row without an active seat reads nothing');
DELETE FROM public.channel_members WHERE user_id = pg_temp.u(6);

-- 4. Rejoining restores whole-team channels and the direct one, not a chosen one.
SELECT lives_ok(format($$ SELECT public.update_channel_settings(%L, '{"membership":"chosen"}', %L) $$, pg_temp.c(2), pg_temp.u(1)), 'a channel becomes chosen people');
SELECT is((SELECT count(*)::int FROM public.channel_members WHERE channel_id = pg_temp.c(2)), 5, 'switching to chosen people changes no members');
UPDATE public.team_members SET is_active = true WHERE team_id = pg_temp.team() AND user_id = pg_temp.u(4);
SELECT is(pg_temp.seats(pg_temp.u(4)), '1r 3w', 'returning rejoins the whole-team channel only');
SELECT is(split_part(pg_temp.visible(pg_temp.u(4)), '/', 3), '2', 'returning reopens the direct channel');

-- 5. Adding.
SELECT is(public.add_channel_members(pg_temp.c(2), ARRAY[pg_temp.u(4), pg_temp.u(5)], pg_temp.u(1)), 1, 'adding counts only the people who were not in it');
SELECT is(pg_temp.seats(pg_temp.u(4)), '1r 2w 3w', 'an added player posts in the topic');
SELECT is(pg_temp.hint_of(format('SELECT public.add_channel_members(%L, ARRAY[%L]::uuid[], %L)', pg_temp.c(2), pg_temp.u(8), pg_temp.u(1))), 'member_not_on_team', 'another team''s player is refused');
SELECT is(pg_temp.hint_of(format('SELECT public.add_channel_members(%L, ARRAY[%L, %L]::uuid[], %L)', pg_temp.c(2), pg_temp.u(5), pg_temp.u(6), pg_temp.u(1))), 'member_not_on_team', 'an inactive member is refused');
SELECT is(pg_temp.hint_of(format('SELECT public.add_channel_members(%L, ARRAY[%L]::uuid[], %L)', pg_temp.c(3), pg_temp.u(5), pg_temp.u(1))), 'channel_is_direct', 'nobody is added to a direct channel');
SELECT is(pg_temp.hint_of(format('SELECT public.add_channel_members(%L, ARRAY[%L]::uuid[], %L)', pg_temp.c(9), pg_temp.u(5), pg_temp.u(1))), 'channel_not_found', 'an unknown channel is refused');

-- 6. Removing sticks in a whole-team channel.
SELECT is(pg_temp.hint_of(format('SELECT public.remove_channel_member(%L, %L, %L)', pg_temp.c(1), pg_temp.u(1), pg_temp.u(2))), 'member_always_included', 'a head coach stays');
SELECT is(pg_temp.hint_of(format('SELECT public.remove_channel_member(%L, %L, %L)', pg_temp.c(1), pg_temp.u(3), pg_temp.u(2))), 'member_always_included', 'an athletic director stays');
SELECT is(pg_temp.hint_of(format('SELECT public.remove_channel_member(%L, %L, %L)', pg_temp.c(2), pg_temp.u(7), pg_temp.u(2))), 'member_always_included', 'a platform admin stays');
SELECT is(pg_temp.hint_of(format('SELECT public.remove_channel_member(%L, %L, %L)', pg_temp.c(3), pg_temp.u(4), pg_temp.u(1))), 'channel_is_direct', 'nobody is removed from a direct channel');
SELECT lives_ok(format('SELECT public.remove_channel_member(%L, %L, %L)', pg_temp.c(1), pg_temp.u(4), pg_temp.u(1)), 'a player is removed from announcements');
SELECT is(pg_temp.seats(pg_temp.u(4)), '2w 3w', 'the removed player is out');
SELECT public.sync_team_channel_membership(pg_temp.team(), pg_temp.u(4));
SELECT is(pg_temp.seats(pg_temp.u(4)), '2w 3w', 'a sync does not put them back');
UPDATE public.team_members SET role = 'parent' WHERE team_id = pg_temp.team() AND user_id = pg_temp.u(4);
SELECT is(pg_temp.seats(pg_temp.u(4)), '2w 3w', 'a role change does not put them back');
UPDATE public.team_members SET is_active = false WHERE team_id = pg_temp.team() AND user_id = pg_temp.u(4);
UPDATE public.team_members SET is_active = true WHERE team_id = pg_temp.team() AND user_id = pg_temp.u(4);
SELECT is(pg_temp.seats(pg_temp.u(4)), '3w', 'rejoining does not put them back');

-- 7. Role changes: posting follows the role, and leaders join everything.
UPDATE public.channels SET updated_at = '2020-01-01' WHERE team_id = pg_temp.team();
UPDATE public.team_members SET role = 'parent' WHERE team_id = pg_temp.team() AND user_id = pg_temp.u(2);
SELECT is(pg_temp.seats(pg_temp.u(2)), '1r 2w', 'an assistant who becomes a parent stops posting announcements');
SELECT results_eq(
  $$ SELECT right(id::text, 1) FROM public.channels WHERE team_id = pg_temp.team() AND updated_at > '2020-01-02' $$,
  $$ VALUES ('1'::text) $$, 'phones pull a channel whose posting changed, and only that one');
UPDATE public.team_members SET role = 'head_coach' WHERE team_id = pg_temp.team() AND user_id = pg_temp.u(4);
SELECT is(pg_temp.seats(pg_temp.u(4)), '1w 2w 3w', 'a new head coach joins every channel, removals and chosen ones included');
SELECT is((SELECT count(*)::int FROM public.channel_removed_members WHERE user_id = pg_temp.u(4)), 0, 'their removals are cleared');
UPDATE public.team_members SET role = 'player' WHERE team_id = pg_temp.team() AND user_id = pg_temp.u(4);
UPDATE public.team_members SET role = 'assistant_coach' WHERE team_id = pg_temp.team() AND user_id = pg_temp.u(2);

-- 8. Settings: only what is sent changes; whole team adds everyone and clears removals.
SELECT public.remove_channel_member(pg_temp.c(1), pg_temp.u(5), pg_temp.u(1));
SELECT public.remove_channel_member(pg_temp.c(2), pg_temp.u(5), pg_temp.u(1));
SELECT is((SELECT count(*)::int FROM public.channel_removed_members), 1, 'only a whole-team channel remembers a removal');
SELECT public.update_channel_settings(pg_temp.c(2), '{"description":"x"}', pg_temp.u(1));
SELECT results_eq(
  format('SELECT name, description, membership FROM public.channels WHERE id = %L', pg_temp.c(2)),
  $$ VALUES ('General'::text, 'x'::text, 'chosen'::text) $$, 'editing the description leaves the rest');
SELECT is(pg_temp.seats(pg_temp.u(5)), '', 'editing the description adds nobody');
SELECT public.update_channel_settings(pg_temp.c(2), '{"membership":"everyone","description":null}', pg_temp.u(1));
SELECT is(pg_temp.seats(pg_temp.u(5)), '2w', 'whole team adds everyone');
SELECT is((SELECT description FROM public.channels WHERE id = pg_temp.c(2)), NULL, 'a null description clears it');
SELECT public.update_channel_settings(pg_temp.c(1), '{"membership":"chosen"}', pg_temp.u(1));
SELECT public.update_channel_settings(pg_temp.c(1), '{"membership":"everyone"}', pg_temp.u(1));
SELECT is(pg_temp.seats(pg_temp.u(5)), '1r 2w', 'switching back to whole team adds the people removed before');
SELECT is((SELECT count(*)::int FROM public.channel_removed_members), 0, 'and clears the removals');
SELECT is(pg_temp.hint_of(format($$ SELECT public.update_channel_settings(%L, '{"name":"x"}', %L) $$, pg_temp.c(3), pg_temp.u(1))), 'channel_is_direct', 'a direct channel has no settings');

-- 9. Leaving by deletion.
DELETE FROM public.team_members WHERE team_id = pg_temp.team() AND user_id = pg_temp.u(5);
SELECT is(pg_temp.seats(pg_temp.u(5)), '', 'deleting the seat removes the channels');
SELECT is(pg_temp.visible(pg_temp.u(5)), '0/0/0', 'and ends reading');

-- 10. Creating a channel with its members.
CREATE TEMP TABLE made AS SELECT public.create_team_channel(
  pg_temp.team(), 'topic', 'Pitchers', NULL, 'chosen', ARRAY[pg_temp.u(4)], pg_temp.u(2)) AS id;
SELECT results_eq(
  'SELECT user_id FROM public.channel_members WHERE channel_id = (SELECT id FROM made) ORDER BY user_id',
  'SELECT pg_temp.u(n) FROM generate_series(1, 4) AS n ORDER BY 1',
  'a chosen channel holds the pick, the head coach, the athletic director and its creator');
SELECT is(pg_temp.hint_of(format(
  $$ SELECT public.create_team_channel(%L, 'topic', 'Refused', NULL, 'chosen', ARRAY[%L]::uuid[], %L) $$,
  pg_temp.team(), pg_temp.u(8), pg_temp.u(1))), 'member_not_on_team', 'a pick off the team is refused');
SELECT is((SELECT count(*)::int FROM public.channels WHERE name = 'Refused'), 0, 'and leaves no channel');
CREATE TEMP TABLE made_admin AS SELECT public.create_team_channel(
  pg_temp.team(), 'announcement', 'Everyone', NULL, 'everyone', '{}', pg_temp.u(7)) AS id;
SELECT is((SELECT count(*)::int FROM public.channel_members WHERE channel_id = (SELECT id FROM made_admin)), 5,
  'a whole-team channel holds the four active seats and the platform admin who made it');

-- 11. The database checks who is asking, in the same transaction as the change.
SELECT is(pg_temp.hint_of(format('SELECT public.add_channel_members(%L, ARRAY[%L]::uuid[], %L)', (SELECT id FROM made), pg_temp.u(4), pg_temp.u(4))), 'channel_not_manageable', 'a player adds nobody');
SELECT is(pg_temp.hint_of(format('SELECT public.remove_channel_member(%L, %L, %L)', (SELECT id FROM made), pg_temp.u(4), pg_temp.u(8))), 'channel_not_manageable', 'someone off the team removes nobody');
SELECT is(pg_temp.hint_of(format('SELECT public.create_team_channel(%L, ''topic'', ''No'', NULL, ''everyone'', ''{}'', %L)', pg_temp.team(), pg_temp.u(4))), 'channel_not_manageable', 'a player creates no channel');
SELECT public.remove_channel_member((SELECT id FROM made), pg_temp.u(2), pg_temp.u(1));
SELECT is(pg_temp.hint_of(format($$ SELECT public.update_channel_settings(%L, '{"name":"x"}', %L) $$, (SELECT id FROM made), pg_temp.u(2))), 'channel_not_manageable', 'a coach outside the channel changes nothing');
SELECT is(pg_temp.hint_of(format('SELECT public.delete_team_channel(%L, %L)', (SELECT id FROM made), pg_temp.u(2))), 'channel_not_manageable', 'nor deletes it');
SELECT is(pg_temp.hint_of(format('SELECT public.delete_team_channel(%L, %L)', pg_temp.c(3), pg_temp.u(1))), 'channel_is_direct', 'a direct channel is never deleted');
SELECT lives_ok(format('SELECT public.delete_team_channel(%L, %L)', (SELECT id FROM made), pg_temp.u(7)), 'a platform admin outside the channel deletes it');
SELECT is((SELECT count(*)::int FROM public.channels WHERE id = (SELECT id FROM made)), 0, 'and it is gone');

-- 12. Signed-in users write no channel directly, and call none of the functions.
SELECT set_config('request.jwt.claim.sub', pg_temp.u(2)::text, true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$ INSERT INTO public.channels (team_id, channel_type, name, created_by)
  VALUES ('e2000000-0000-4000-8000-000000000001', 'topic', 'Direct', 'e1000000-0000-4000-8000-000000000002') $$, '42501', NULL, 'no direct insert');
SELECT throws_ok($$ UPDATE public.channels SET name = 'x' $$, '42501', NULL, 'no direct update');
SELECT throws_ok($$ DELETE FROM public.channels $$, '42501', NULL, 'no direct delete');
RESET ROLE;
SELECT is(
  (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN ('sync_team_channel_membership', 'create_team_channel', 'add_channel_members', 'remove_channel_member', 'update_channel_settings', 'delete_team_channel')
     AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'))),
  0, 'signed-in users cannot call the membership functions');
SELECT ok(has_function_privilege('service_role', 'public.add_channel_members(uuid, uuid[], uuid)', 'EXECUTE'), 'the service role can');

SELECT * FROM finish();
ROLLBACK;
