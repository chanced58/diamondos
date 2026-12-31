BEGIN;
SELECT plan(37);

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
  -- An error with no hint is still a failure, not a success.
  RETURN coalesce(nullif(v_hint, ''), SQLSTATE || ' ' || SQLERRM);
END;
$$;

-- A create_tournament request: for a new team, or for p_team when given.
CREATE FUNCTION pg_temp.request(p_name text, p_request int, p_team uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT jsonb_build_object(
    'name', p_name, 'startDate', '2026-10-20', 'endDate', '2026-10-22',
    'requestId', '54000000-0000-4000-8000-' || lpad(p_request::text, 12, '0'),
    'team', CASE WHEN p_team IS NULL
      THEN jsonb_build_object('type', 'new', 'name', p_name || ' Team')
      ELSE jsonb_build_object('type', 'existing', 'teamId', p_team) END,
    'lineup', jsonb_build_object('allowExpanded', false, 'allowMidGameChanges', false));
$$;

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES
  ('51000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'tournament-enabled@example.test', 'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now()),
  ('51000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'tournament-disabled@example.test', 'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now()),
  ('51000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'other-coach@example.test', 'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now()),
  ('51000000-0000-4000-8000-000000000004', '00000000-0000-0000-0000-000000000000', 'platform-admin@example.test', 'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

UPDATE public.user_profiles SET is_platform_admin = true
WHERE id = '51000000-0000-4000-8000-000000000004';

UPDATE public.user_profiles SET tournament_mode_enabled = true
WHERE id = '51000000-0000-4000-8000-000000000001';
INSERT INTO public.teams (id, name, created_by)
VALUES ('52000000-0000-4000-8000-000000000001', 'Administered Lions', '51000000-0000-4000-8000-000000000001');
INSERT INTO public.team_members (team_id, user_id, role)
VALUES ('52000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000001', 'head_coach');
INSERT INTO public.seasons (id, team_id, name, start_date, end_date, is_active)
VALUES ('53000000-0000-4000-8000-000000000001', '52000000-0000-4000-8000-000000000001', 'Regular season', '2026-03-01', '2026-07-01', true);
-- Tournaments come with Starter. Team 1 and team 11, which user 2 assists, have
-- it; team 13, which user 3 heads, is on Free.
INSERT INTO public.teams (id, name, created_by) VALUES
  ('52000000-0000-4000-8000-000000000011', 'Starter Hawks', '51000000-0000-4000-8000-000000000001'),
  ('52000000-0000-4000-8000-000000000013', 'Free Foxes', '51000000-0000-4000-8000-000000000003');
INSERT INTO public.team_members (team_id, user_id, role) VALUES
  ('52000000-0000-4000-8000-000000000011', '51000000-0000-4000-8000-000000000002', 'assistant_coach'),
  ('52000000-0000-4000-8000-000000000013', '51000000-0000-4000-8000-000000000003', 'head_coach');
INSERT INTO public.subscriptions (entity_type, team_id, tier, status) VALUES
  ('team', '52000000-0000-4000-8000-000000000001', 'starter', 'active'),
  ('team', '52000000-0000-4000-8000-000000000011', 'starter', 'active');

CREATE FUNCTION pg_temp.fail_rollback_tournament_channel()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.teams WHERE id = NEW.team_id AND name = 'Rollback Test Team') THEN
    RAISE EXCEPTION 'injected announcement channel failure';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER tournament_creation_test_channel_failure
  BEFORE INSERT ON public.channels
  FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_rollback_tournament_channel();

UPDATE public.user_profiles SET tournament_mode_enabled = true
WHERE id = '51000000-0000-4000-8000-000000000003';

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000002', true);
SELECT throws_ok(
  $$ UPDATE public.user_profiles SET tournament_mode_enabled = true WHERE id = '51000000-0000-4000-8000-000000000002' $$,
  '42501', NULL, 'users cannot grant tournament mode to themselves'
);
SELECT lives_ok(
  $$ SELECT * FROM public.create_tournament('{"name":"Open Cup","startDate":"2026-10-20","endDate":"2026-10-22","requestId":"54000000-0000-4000-8000-000000000001","team":{"type":"new","name":"Open Cup Team"},"lineup":{"allowExpanded":false,"allowMidGameChanges":false}}'::jsonb) $$,
  'an assistant coach of a Starter team can create a separate tournament team without a tournament mode grant'
);

SELECT throws_ok(
  $$ SELECT * FROM public.create_tournament('{"name":"No End Date","startDate":"2026-10-20","requestId":"54000000-0000-4000-8000-000000000008","team":{"type":"new","name":"No End Date Team"},"lineup":{"allowExpanded":false,"allowMidGameChanges":false}}'::jsonb) $$,
  '22023', 'Tournament details are invalid', 'a direct request without an end date is rejected as invalid input'
);

SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$ SELECT * FROM public.create_tournament('{"name":"Foreign Team Cup","startDate":"2026-10-20","endDate":"2026-10-22","requestId":"54000000-0000-4000-8000-000000000004","team":{"type":"existing","teamId":"52000000-0000-4000-8000-000000000002"},"lineup":{"allowExpanded":false,"allowMidGameChanges":false}}'::jsonb) $$,
  '42501', NULL, 'creators still need an active admin role on the selected team'
);
SELECT isnt(
  (SELECT season_id FROM public.create_tournament('{"name":"Existing Team Cup","startDate":"2026-10-20","endDate":"2026-10-22","requestId":"54000000-0000-4000-8000-000000000002","team":{"type":"existing","teamId":"52000000-0000-4000-8000-000000000001"},"lineup":{"allowExpanded":false,"allowMidGameChanges":false}}'::jsonb)),
  '53000000-0000-4000-8000-000000000001'::uuid,
  'existing-team tournament creates a dedicated season'
);
SELECT is((SELECT count(*) FROM public.tournaments WHERE name = 'Existing Team Cup'), 1::bigint, 'existing-team branch creates one tournament');
SELECT is((SELECT status FROM public.tournaments WHERE name = 'Existing Team Cup'), 'active',
 'a new tournament starts active, not draft');
SELECT ok(NOT has_function_privilege('anon', 'public.is_tournament_member(uuid,uuid)', 'EXECUTE'),
 'anonymous callers cannot invoke the membership lookup');
SELECT ok(public.is_tournament_member((SELECT id FROM public.tournaments WHERE name = 'Existing Team Cup'),
 '51000000-0000-4000-8000-000000000001'),
 'authenticated participants can check their own membership');
SELECT set_config('test.tournament_id', (SELECT id::text FROM public.tournaments WHERE name = 'Existing Team Cup'), true);
SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000002', true);
SELECT ok(NOT public.is_tournament_member(current_setting('test.tournament_id')::uuid,
 '51000000-0000-4000-8000-000000000001'), 'authenticated callers cannot inspect another user membership');
SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000001', true);


SELECT is((SELECT count(*) FROM public.seasons WHERE team_id = '52000000-0000-4000-8000-000000000001' AND is_active), 1::bigint, 'existing-team branch preserves its active regular season');
SELECT is((SELECT count(*) FROM public.tournament_teams tt JOIN public.tournaments t ON t.id = tt.tournament_id WHERE t.name = 'Existing Team Cup' AND tt.team_id <> '52000000-0000-4000-8000-000000000001'), 0::bigint, 'existing-team branch does not create an extra team');
SELECT is((SELECT count(*) FROM public.create_tournament('{"name":"Existing Team Cup","startDate":"2026-10-20","endDate":"2026-10-22","requestId":"54000000-0000-4000-8000-000000000002","team":{"type":"existing","teamId":"52000000-0000-4000-8000-000000000001"},"lineup":{"allowExpanded":false,"allowMidGameChanges":false}}'::jsonb)), 1::bigint, 'retry with the same request ID returns the original result');
CREATE TEMP TABLE new_tournament_result AS SELECT * FROM public.create_tournament('{"name":"One Weekend Cup","startDate":"2026-10-20","endDate":"2026-10-22","requestId":"54000000-0000-4000-8000-000000000003","team":{"type":"new","name":"One Weekend Team"},"lineup":{"allowExpanded":true,"maxBatters":12,"allowMidGameChanges":true}}'::jsonb);
SELECT is(
  (SELECT count(*) FROM new_tournament_result r
   JOIN public.tournament_teams tt ON tt.tournament_id = r.tournament_id AND tt.team_id = r.team_id AND tt.season_id = r.season_id
   JOIN public.seasons s ON s.id = r.season_id AND s.team_id = r.team_id AND s.is_active
   JOIN public.team_members tm ON tm.team_id = r.team_id AND tm.user_id = auth.uid() AND tm.role = 'head_coach'
   JOIN public.channels c ON c.team_id = r.team_id AND c.name = 'Announcements'
   JOIN public.channel_members cm ON cm.channel_id = c.id AND cm.user_id = auth.uid() AND cm.can_post),
  1::bigint,
  'new-team branch creates a coach-managed tournament team and announcement channel'
);
SELECT throws_ok(
  $$ SELECT * FROM public.create_tournament('{"name":"Rollback Cup","startDate":"2026-10-20","endDate":"2026-10-22","requestId":"54000000-0000-4000-8000-000000000005","team":{"type":"new","name":"Rollback Test Team"},"lineup":{"allowExpanded":false,"allowMidGameChanges":false}}'::jsonb) $$,
  'P0001', 'injected announcement channel failure', 'channel creation failure aborts the tournament transaction'
);
SELECT is(
  (SELECT count(*) FROM public.tournaments WHERE request_id = '54000000-0000-4000-8000-000000000005')
  + (SELECT count(*) FROM public.teams WHERE name = 'Rollback Test Team'),
  0::bigint,
  'failed creation leaves no tournament or orphan team'
);

SELECT throws_ok(
 $$ SELECT public.set_tournament_mode_permission(auth.uid(), true) $$,
 '42501', NULL, 'a non-admin cannot grant permissions through the management RPC');
SELECT throws_ok(
 $$ SELECT * FROM public.create_tournament('{"name":"Different request body","startDate":"2026-10-20","endDate":"2026-10-22","requestId":"54000000-0000-4000-8000-000000000002","team":{"type":"existing","teamId":"52000000-0000-4000-8000-000000000001"},"lineup":{"allowExpanded":false,"allowMidGameChanges":false}}') $$,
 '23505', NULL, 'an idempotency key cannot be reused for different input');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);
UPDATE public.user_profiles SET tournament_mode_enabled = false WHERE id = '51000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000001', true);
SELECT lives_ok(
 $$ SELECT * FROM public.create_tournament('{"name":"Revoked grant","startDate":"2026-10-20","endDate":"2026-10-22","requestId":"54000000-0000-4000-8000-000000000006","team":{"type":"new","name":"Revoked grant team"},"lineup":{"allowExpanded":false,"allowMidGameChanges":false}}') $$,
 'the legacy tournament mode flag no longer gates creation');
SELECT is((SELECT count(*) FROM public.tournaments WHERE name = 'Existing Team Cup'), 1::bigint,
 'clearing the legacy flag preserves access to the existing tournament');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);
UPDATE public.user_profiles SET tournament_mode_enabled = true WHERE id = '51000000-0000-4000-8000-000000000001';
UPDATE public.team_members SET is_active = false WHERE team_id = '52000000-0000-4000-8000-000000000001';
SELECT is((SELECT count(*) FROM public.tournament_mode_permission_audit WHERE user_id = '51000000-0000-4000-8000-000000000001'),
 3::bigint, 'grant, revocation, and regrant each produce an audit record');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
 $$ SELECT * FROM public.create_tournament('{"name":"Inactive membership","startDate":"2026-10-20","endDate":"2026-10-22","requestId":"54000000-0000-4000-8000-000000000007","team":{"type":"existing","teamId":"52000000-0000-4000-8000-000000000001"},"lineup":{"allowExpanded":false,"allowMidGameChanges":false}}') $$,
 '42501', NULL, 'inactive team administration cannot create a tournament');

SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000004', true);
SELECT lives_ok(
 $$ SELECT * FROM public.create_tournament('{"name":"Admin Cup","startDate":"2026-10-20","endDate":"2026-10-22","requestId":"54000000-0000-4000-8000-000000000009","team":{"type":"new","name":"Admin Cup Team"},"lineup":{"allowExpanded":false,"allowMidGameChanges":false}}') $$,
 'a platform admin can create a separate tournament team');
RESET ROLE;
SELECT is(
 (SELECT count(*) FROM public.teams t
  JOIN public.tournament_teams tt ON tt.team_id = t.id AND tt.is_tournament_only
  JOIN public.team_members tm ON tm.team_id = t.id
    AND tm.user_id = '51000000-0000-4000-8000-000000000004' AND tm.role = 'head_coach' AND tm.is_active
  JOIN public.channels c ON c.team_id = t.id AND c.name = 'Announcements'
  JOIN public.channel_members cm ON cm.channel_id = c.id
    AND cm.user_id = '51000000-0000-4000-8000-000000000004' AND cm.can_post
  WHERE t.name = 'Admin Cup Team'),
 1::bigint,
 'a platform admin creator is head coach and Announcements poster of their tournament team');
SELECT throws_ok(
 $$ INSERT INTO public.team_members (team_id, user_id, role)
    VALUES ('52000000-0000-4000-8000-000000000001', '51000000-0000-4000-8000-000000000004', 'head_coach') $$,
 'P0001', 'Platform administrators cannot be members of a team',
 'platform admins still cannot hold a seat on a regular team');
RESET ROLE;

-- The plan check. User 3 heads only a Free team.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000003', true);
SELECT throws_ok(
 $$ SELECT * FROM public.create_tournament(pg_temp.request('Free Cup', 20, '52000000-0000-4000-8000-000000000013')) $$,
 'P0001', 'This team''s plan doesn''t include Tournaments.', 'a Free team cannot be entered');
SELECT is(
 pg_temp.error_hint($$ SELECT * FROM public.create_tournament(pg_temp.request('Free Cup', 20, '52000000-0000-4000-8000-000000000013')) $$),
 'tournaments_not_in_plan', 'and the refusal carries its hint');
SELECT throws_ok(
 $$ SELECT * FROM public.create_tournament(pg_temp.request('Free New Cup', 21)) $$,
 'P0001', 'Creating a tournament team needs a coaching role on a team whose plan includes Tournaments.',
 'a coach of only a Free team cannot create a tournament team');
SELECT is(
 pg_temp.error_hint($$ SELECT * FROM public.create_tournament(pg_temp.request('Free New Cup', 21)) $$),
 'tournaments_not_in_plan', 'with the same hint');

-- User 1's seat on team 1 has ended, so they head only the tournament teams
-- they created, which are on the Starter a tournament team gets.
SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000001', true);
SELECT is(
 pg_temp.error_hint($$ SELECT * FROM public.create_tournament(pg_temp.request('Chain Cup', 22)) $$),
 'tournaments_not_in_plan', 'a coach of only tournament teams cannot create another one');
SELECT is(
 pg_temp.error_hint(format('SELECT * FROM public.create_tournament(pg_temp.request(%L, 23, %L))',
   'Second Weekend Cup', (SELECT r.team_id FROM new_tournament_result r))),
 NULL, 'but can enter their tournament team in another tournament');

-- A player's seat on a team with the feature gives nothing.
RESET ROLE;
INSERT INTO public.team_members (team_id, user_id, role) VALUES
  ('52000000-0000-4000-8000-000000000011', '51000000-0000-4000-8000-000000000003', 'player');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000003', true);
SELECT is(
 pg_temp.error_hint($$ SELECT * FROM public.create_tournament(pg_temp.request('Player Cup', 24)) $$),
 'tournaments_not_in_plan', 'a player of a Starter team cannot create a tournament team');

-- Team 1's plan lapses.
RESET ROLE;
UPDATE public.team_members SET is_active = true
WHERE team_id = '52000000-0000-4000-8000-000000000001' AND user_id = '51000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '51000000-0000-4000-8000-000000000001', true);
SELECT is(
 pg_temp.error_hint($$ SELECT * FROM public.create_tournament(pg_temp.request('Starter Cup', 25, '52000000-0000-4000-8000-000000000001')) $$),
 NULL, 'a Starter team can be entered');
RESET ROLE;
UPDATE public.subscriptions SET status = 'expired' WHERE team_id = '52000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT is(
 pg_temp.error_hint($$ SELECT * FROM public.create_tournament(pg_temp.request('Lapsed Cup', 26, '52000000-0000-4000-8000-000000000001')) $$),
 'tournaments_not_in_plan', 'but not once its plan lapses');
SELECT is(
 (SELECT r.tournament_id FROM public.create_tournament(pg_temp.request('Starter Cup', 25, '52000000-0000-4000-8000-000000000001')) r),
 (SELECT t.id FROM public.tournaments t WHERE t.name = 'Starter Cup'),
 'while repeating an accepted request still returns its first result');
RESET ROLE;
SELECT is(
 (SELECT count(*) FROM public.tournaments
  WHERE name IN ('Free Cup', 'Free New Cup', 'Chain Cup', 'Player Cup', 'Lapsed Cup')),
 0::bigint, 'a refused request leaves no tournament');
SELECT throws_ok(
 $$ UPDATE public.tournaments SET status = 'draft' WHERE name = 'Existing Team Cup' $$,
 '23514', NULL, 'draft is no longer an allowed tournament status');
SELECT * FROM finish();
ROLLBACK;
