BEGIN;
SELECT plan(23);

-- The league plan switch checked under the row lock, the players a plan change
-- bills for, and who loses Player Pro right away (20261231200001).

-- The HINT of the error a statement raises, null when it succeeds.
CREATE FUNCTION pg_temp.error_hint(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_hint text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN others THEN
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  RETURN v_hint;
END $$;

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('be100000-0000-4000-8000-0000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'review-fixes-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM unnest(ARRAY['01','11','12','21','22','31','32']) AS n
ON CONFLICT (id) DO NOTHING;

-- Fix Org is on Pro with leagues A and B. Team Held is in league A, held back
-- by its own Free record; Team Billed and Team Own are in league B, Team Own
-- with a Starter record of its own. Team Alone is in no league.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('be200000-0000-4000-8000-000000000001', 'Fix Org', 'be100000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('be300000-0000-4000-8000-000000000001', 'Fix A', 'fix-a', 'be100000-0000-4000-8000-000000000001', 'be200000-0000-4000-8000-000000000001'),
  ('be300000-0000-4000-8000-000000000002', 'Fix B', 'fix-b', 'be100000-0000-4000-8000-000000000001', 'be200000-0000-4000-8000-000000000001');
INSERT INTO public.teams (id, name, created_by) VALUES
  ('be400000-0000-4000-8000-000000000001', 'Fix Team Held', 'be100000-0000-4000-8000-000000000001'),
  ('be400000-0000-4000-8000-000000000002', 'Fix Team Other', 'be100000-0000-4000-8000-000000000001'),
  ('be400000-0000-4000-8000-000000000003', 'Fix Team Alone', 'be100000-0000-4000-8000-000000000001'),
  ('be400000-0000-4000-8000-000000000004', 'Fix Team Billed', 'be100000-0000-4000-8000-000000000001'),
  ('be400000-0000-4000-8000-000000000005', 'Fix Team Own', 'be100000-0000-4000-8000-000000000001'),
  ('be400000-0000-4000-8000-000000000006', 'Fix Team Grace', 'be100000-0000-4000-8000-000000000001');
INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('be300000-0000-4000-8000-000000000001', 'be400000-0000-4000-8000-000000000001', true),
  ('be300000-0000-4000-8000-000000000001', 'be400000-0000-4000-8000-000000000002', true),
  ('be300000-0000-4000-8000-000000000002', 'be400000-0000-4000-8000-000000000004', true),
  ('be300000-0000-4000-8000-000000000002', 'be400000-0000-4000-8000-000000000005', true);
INSERT INTO public.subscriptions (id, entity_type, team_id, organization_id, tier, status) VALUES
  ('be600000-0000-4000-8000-000000000001', 'organization', NULL, 'be200000-0000-4000-8000-000000000001', 'pro', 'active'),
  ('be600000-0000-4000-8000-000000000002', 'team', 'be400000-0000-4000-8000-000000000001', NULL, 'free', 'active'),
  ('be600000-0000-4000-8000-000000000003', 'team', 'be400000-0000-4000-8000-000000000003', NULL, 'free', 'active'),
  ('be600000-0000-4000-8000-000000000004', 'team', 'be400000-0000-4000-8000-000000000005', NULL, 'starter', 'active');

-- now() is the same all through one transaction, so the updated_at trigger is
-- off here and each edit sets the time another transaction's write would get.
ALTER TABLE public.subscriptions DISABLE TRIGGER set_subscriptions_updated_at;
UPDATE public.subscriptions SET updated_at = '2026-12-01 10:00:00.123456+00'
WHERE id = 'be600000-0000-4000-8000-000000000002';
CREATE TEMP TABLE held AS
  SELECT id, updated_at FROM public.subscriptions WHERE id = 'be600000-0000-4000-8000-000000000002';

-- 1. The league plan switch refuses anything but the Free record the coach reviewed.
SELECT is(
  pg_temp.error_hint($$SELECT public.use_league_plan('be400000-0000-4000-8000-000000000001',
    'be600000-0000-4000-8000-000000000002', (SELECT updated_at - interval '1 second' FROM held))$$),
  'plan_changed', 'a record changed since the review is refused');
SELECT is(
  pg_temp.error_hint($$SELECT public.use_league_plan('be400000-0000-4000-8000-000000000002',
    'be600000-0000-4000-8000-000000000002', (SELECT updated_at FROM held))$$),
  'plan_changed', 'another team''s record is refused');
SELECT is(
  pg_temp.error_hint($$SELECT public.use_league_plan('be400000-0000-4000-8000-000000000001',
    'be600000-0000-4000-8000-0000000000ff', (SELECT updated_at FROM held))$$),
  'plan_changed', 'an unknown record is refused');

-- A platform admin raises it to Starter after the review, in a write that kept
-- the time (the lock's check doesn't rest on updated_at alone).
UPDATE public.subscriptions SET tier = 'starter'
WHERE id = 'be600000-0000-4000-8000-000000000002';
SELECT is(
  pg_temp.error_hint($$SELECT public.use_league_plan('be400000-0000-4000-8000-000000000001',
    'be600000-0000-4000-8000-000000000002', (SELECT updated_at FROM held))$$),
  'plan_changed', 'a record no longer Free is refused, even with the reviewed updated_at');
SELECT is((SELECT tier::text || '/' || status::text FROM public.subscriptions WHERE id = 'be600000-0000-4000-8000-000000000002'),
  'starter/active', 'and is left as it is');
UPDATE public.subscriptions SET tier = 'free'
WHERE id = 'be600000-0000-4000-8000-000000000002';

UPDATE public.subscriptions SET status = 'past_due'
WHERE id = 'be600000-0000-4000-8000-000000000002';
SELECT is(
  pg_temp.error_hint($$SELECT public.use_league_plan('be400000-0000-4000-8000-000000000001',
    'be600000-0000-4000-8000-000000000002', (SELECT updated_at FROM held))$$),
  'plan_changed', 'a record that no longer counts is refused');
UPDATE public.subscriptions SET status = 'active'
WHERE id = 'be600000-0000-4000-8000-000000000002';

-- An admin adds Player Pro to the Free record after the review: it moves updated_at.
UPDATE public.subscriptions SET includes_player_pro = true, updated_at = '2026-12-01 10:05:00+00'
WHERE id = 'be600000-0000-4000-8000-000000000002';
SELECT is(
  pg_temp.error_hint($$SELECT public.use_league_plan('be400000-0000-4000-8000-000000000001',
    'be600000-0000-4000-8000-000000000002', (SELECT updated_at FROM held))$$),
  'plan_changed', 'a record edited since the review, Player Pro added, is refused');
UPDATE public.subscriptions SET includes_player_pro = false, updated_at = (SELECT updated_at FROM held)
WHERE id = 'be600000-0000-4000-8000-000000000002';

SELECT is(
  pg_temp.error_hint($$SELECT public.use_league_plan('be400000-0000-4000-8000-000000000001',
    'be600000-0000-4000-8000-000000000002', (SELECT updated_at FROM held))$$),
  NULL, 'the reviewed Free record is switched');
ALTER TABLE public.subscriptions ENABLE TRIGGER set_subscriptions_updated_at;
SELECT is((SELECT status::text FROM public.subscriptions WHERE id = 'be600000-0000-4000-8000-000000000002'),
  'cancelled', 'by closing it');
SELECT is((SELECT tier::text FROM private.entity_plan_tier('team', 'be400000-0000-4000-8000-000000000001')),
  'pro', 'so the team reads its league''s plan');
SELECT is(
  pg_temp.error_hint($$SELECT public.use_league_plan('be400000-0000-4000-8000-000000000001',
    'be600000-0000-4000-8000-000000000002', (SELECT updated_at FROM public.subscriptions
      WHERE id = 'be600000-0000-4000-8000-000000000002'))$$),
  'plan_changed', 'a record already closed is refused');

SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT public.use_league_plan('be400000-0000-4000-8000-000000000003', 'be600000-0000-4000-8000-000000000003', now())$$,
  '42501', NULL, 'signed-in users cannot switch a plan');
RESET ROLE;
SELECT ok(has_function_privilege('service_role', 'public.use_league_plan(uuid, uuid, timestamptz)', 'execute'),
  'the service role can');

-- 2. The players a plan change bills for. Team Alone rosters one linked player.
INSERT INTO public.players (id, team_id, user_id, first_name, last_name) VALUES
  ('be500000-0000-4000-8000-000000000011', 'be400000-0000-4000-8000-000000000003', 'be100000-0000-4000-8000-000000000011', 'Fix', 'Alone'),
  ('be500000-0000-4000-8000-000000000012', 'be400000-0000-4000-8000-000000000003', NULL, 'Fix', 'No Login'),
  ('be500000-0000-4000-8000-000000000021', 'be400000-0000-4000-8000-000000000004', 'be100000-0000-4000-8000-000000000021', 'Fix', 'Billed'),
  ('be500000-0000-4000-8000-000000000022', 'be400000-0000-4000-8000-000000000005', 'be100000-0000-4000-8000-000000000022', 'Fix', 'Own'),
  ('be500000-0000-4000-8000-000000000031', 'be400000-0000-4000-8000-000000000006', 'be100000-0000-4000-8000-000000000031', 'Fix', 'Stamped'),
  ('be500000-0000-4000-8000-000000000032', 'be400000-0000-4000-8000-000000000006', 'be100000-0000-4000-8000-000000000032', 'Fix', 'New');
INSERT INTO public.player_team_memberships (player_id, team_id, is_active)
SELECT id, team_id, true FROM public.players WHERE id::text LIKE 'be500000-%';

SELECT is((public.preview_plan_change('team', 'be400000-0000-4000-8000-000000000003', 'pro', true))->'players_billed',
  '1'::jsonb, 'Pro with player profiles bills the one linked player');
SELECT is((public.preview_plan_change('team', 'be400000-0000-4000-8000-000000000003', 'pro', false))->'players_billed',
  '0'::jsonb, 'without player profiles, nobody');

INSERT INTO public.feature_overrides (entity_type, entity_id, feature, enabled) VALUES
  ('team', 'be400000-0000-4000-8000-000000000003', 'player_pro', false);
SELECT is(
  (SELECT r->>'players_billed' || '/' || (r->>'players_after')
   FROM public.preview_plan_change('team', 'be400000-0000-4000-8000-000000000003', 'pro', true) r),
  '0/0', 'a team override keeping Player Pro off leaves nobody to bill');
DELETE FROM public.feature_overrides WHERE entity_id = 'be400000-0000-4000-8000-000000000003';

-- An organization bills the players of the teams its bill counts: not Team Own, on a plan of its own.
SELECT is((public.preview_plan_change('organization', 'be200000-0000-4000-8000-000000000001', 'pro', true))->'players_billed',
  '1'::jsonb, 'an organization bills only the players on its counted teams');

-- 3. Who loses Player Pro right away. Team Grace pays for the add-on; one player
-- has a grace stamp, the other was never stamped.
INSERT INTO public.subscriptions (entity_type, team_id, tier, status, includes_player_pro) VALUES
  ('team', 'be400000-0000-4000-8000-000000000006', 'pro', 'active', true);
INSERT INTO public.player_pro_coverage (user_id, covered_until) VALUES
  ('be100000-0000-4000-8000-000000000031', now() + interval '30 days');
CREATE TEMP TABLE grace_answer AS
  SELECT public.preview_plan_change('team', 'be400000-0000-4000-8000-000000000006', 'pro', false) AS r;
SELECT is((SELECT r->'players_losing' FROM grace_answer), '2'::jsonb, 'both players lose Player Pro');
SELECT is((SELECT r->'players_losing_now' FROM grace_answer), '1'::jsonb, 'the one never stamped loses it right away');
SELECT is((SELECT r->'players_in_grace' FROM grace_answer), '1'::jsonb, 'the stamped one keeps grace');
SELECT is((SELECT (r->>'grace_until_earliest')::timestamptz FROM grace_answer), now() + interval '30 days',
  'until the stamp');
SELECT is((SELECT (r->>'grace_until_latest')::timestamptz FROM grace_answer), now() + interval '30 days',
  'which is also the latest');
SELECT is(
  (SELECT r->'players_losing_now' FROM public.preview_plan_change('team', 'be400000-0000-4000-8000-000000000006', 'pro', true) r),
  '0'::jsonb, 'keeping the add-on loses nobody');

SELECT * FROM finish();
ROLLBACK;
