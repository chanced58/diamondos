BEGIN;
SELECT plan(17);

-- Plan writes, merges and league moves carry the Player Pro add-on
-- (20261215000001_plan_rules_player_pro.sql, 20261215000002_player_pro_review_fixes.sql).

-- The open record of a league as tier/includes_player_pro/grace days.
CREATE FUNCTION pg_temp.league_plan(p_league uuid) RETURNS text LANGUAGE sql AS $$
  SELECT tier::text || '/' || includes_player_pro::text || '/' || player_pro_grace_days::text
  FROM public.subscriptions
  WHERE league_id = p_league AND status NOT IN ('cancelled', 'expired')
$$;

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES
  ('f1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'plan-rules-pro-1@example.test',
   'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now()),
  ('f1000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'plan-rules-pro-2@example.test',
   'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.teams (id, name, created_by) VALUES
  ('f4000000-0000-4000-8000-000000000001', 'Rules Team', 'f1000000-0000-4000-8000-000000000001'),
  ('f4000000-0000-4000-8000-000000000002', 'Rules Mover Team', 'f1000000-0000-4000-8000-000000000001');

-- 1. set_subscription_plan writes the add-on, leaves it when not named, and a null resets it.
SELECT public.set_subscription_plan('team', 'f4000000-0000-4000-8000-000000000001', 'free', 'active',
  '{"includes_player_pro": true, "player_pro_grace_days": 45}');
SELECT is(
  (SELECT includes_player_pro::text || '/' || player_pro_grace_days::text FROM public.subscriptions
   WHERE team_id = 'f4000000-0000-4000-8000-000000000001' AND status = 'active'),
  'true/45', 'the plan write sets the add-on and its grace days');
SELECT public.set_subscription_plan('team', 'f4000000-0000-4000-8000-000000000001', 'starter', 'active', '{}');
SELECT is(
  (SELECT includes_player_pro::text || '/' || player_pro_grace_days::text FROM public.subscriptions
   WHERE team_id = 'f4000000-0000-4000-8000-000000000001' AND status = 'active'),
  'true/45', 'a write that does not name them leaves them');
SELECT public.set_subscription_plan('team', 'f4000000-0000-4000-8000-000000000001', 'starter', 'active',
  '{"includes_player_pro": null}');
SELECT is(
  (SELECT includes_player_pro::text FROM public.subscriptions
   WHERE team_id = 'f4000000-0000-4000-8000-000000000001' AND status = 'active'),
  'false', 'a null add-on turns it off');
SELECT public.set_subscription_plan('team', 'f4000000-0000-4000-8000-000000000001', 'starter', 'active',
  '{"player_pro_grace_days": null}');
SELECT is(
  (SELECT player_pro_grace_days FROM public.subscriptions
   WHERE team_id = 'f4000000-0000-4000-8000-000000000001' AND status = 'active'),
  30::smallint, 'a null grace resets to 30 days');

-- Organizations and leagues for the merge and moves.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('f2000000-0000-4000-8000-000000000001', 'Rules Solo Org', 'f1000000-0000-4000-8000-000000000001'),
  ('f2000000-0000-4000-8000-000000000002', 'Rules Free Pro Org', 'f1000000-0000-4000-8000-000000000001'),
  ('f2000000-0000-4000-8000-000000000003', 'Rules Pro Org', 'f1000000-0000-4000-8000-000000000001'),
  ('f2000000-0000-4000-8000-000000000004', 'Rules Pro No Add-on Org', 'f1000000-0000-4000-8000-000000000001'),
  ('f2000000-0000-4000-8000-000000000005', 'Rules Own Plan Org', 'f1000000-0000-4000-8000-000000000001'),
  ('f2000000-0000-4000-8000-000000000006', 'Rules Both Org A', 'f1000000-0000-4000-8000-000000000001'),
  ('f2000000-0000-4000-8000-000000000007', 'Rules Both Org B', 'f1000000-0000-4000-8000-000000000001'),
  ('f2000000-0000-4000-8000-000000000008', 'Rules Lapsed Org', 'f1000000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id)
SELECT ('f3000000-0000-4000-8000-0000000000' || l.n)::uuid, 'Rules League ' || l.n, 'rules-league-' || l.n,
       'f1000000-0000-4000-8000-000000000001', ('f2000000-0000-4000-8000-00000000000' || l.o)::uuid
FROM (VALUES ('11', '1'), ('21', '2'), ('22', '2'), ('31', '3'), ('32', '3'), ('41', '4'), ('42', '4'),
             ('51', '5'), ('52', '5'), ('61', '6'), ('62', '6'), ('71', '7'), ('72', '7'), ('81', '8')) AS l(n, o);

-- 2. A single-league organization's record merged into its league's keeps the add-on.
INSERT INTO public.subscriptions (entity_type, league_id, tier, status, player_pro_grace_days)
VALUES ('league', 'f3000000-0000-4000-8000-000000000011', 'starter', 'active', 30);
INSERT INTO public.subscriptions (entity_type, organization_id, tier, status, includes_player_pro, player_pro_grace_days)
VALUES ('organization', 'f2000000-0000-4000-8000-000000000001', 'starter', 'active', true, 40);
SELECT public.set_subscription_plan('league', 'f3000000-0000-4000-8000-000000000011', 'starter', 'active');
SELECT is(pg_temp.league_plan('f3000000-0000-4000-8000-000000000011'), 'starter/true/40',
  'the merged plan includes Player Pro with the larger grace');

-- 2b. A past due organization record merged into an active league plan adds no Player Pro.
INSERT INTO public.subscriptions (entity_type, league_id, tier, status)
VALUES ('league', 'f3000000-0000-4000-8000-000000000081', 'starter', 'active');
INSERT INTO public.subscriptions (entity_type, organization_id, tier, status, includes_player_pro, player_pro_grace_days)
VALUES ('organization', 'f2000000-0000-4000-8000-000000000008', 'starter', 'past_due', true, 40);
SELECT public.set_subscription_plan('league', 'f3000000-0000-4000-8000-000000000081', 'starter', 'active');
SELECT is(pg_temp.league_plan('f3000000-0000-4000-8000-000000000081'), 'starter/false/30',
  'a past due organization record gives no Player Pro');

-- 3. Leaving a Free organization plan with the add-on keeps the add-on.
SELECT public.set_subscription_plan('organization', 'f2000000-0000-4000-8000-000000000002', 'free', 'active',
  '{"includes_player_pro": true, "player_pro_grace_days": 15}');
INSERT INTO public.league_members (league_id, team_id) VALUES
  ('f3000000-0000-4000-8000-000000000021', 'f4000000-0000-4000-8000-000000000002');
INSERT INTO public.players (id, team_id, user_id, first_name, last_name) VALUES
  ('f5000000-0000-4000-8000-000000000002', 'f4000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000002', 'Moves', 'Along');
INSERT INTO public.player_team_memberships (player_id, team_id, is_active) VALUES
  ('f5000000-0000-4000-8000-000000000002', 'f4000000-0000-4000-8000-000000000002', true);
SELECT public.move_league_to_organization('f3000000-0000-4000-8000-000000000021', NULL);
SELECT is(pg_temp.league_plan('f3000000-0000-4000-8000-000000000021'), 'free/true/15',
  'a league leaving a Free organization plan with the add-on keeps the add-on');
SELECT is((SELECT source FROM public.player_pro_status(ARRAY['f1000000-0000-4000-8000-000000000002'::uuid])), 'roster',
  'its rostered players stay covered');

-- 4. Joining an organization that gives the tier but not the add-on still keeps the add-on.
SELECT public.set_subscription_plan('organization', 'f2000000-0000-4000-8000-000000000003', 'pro', 'trial',
  '{"includes_player_pro": true, "player_pro_grace_days": 25, "trial_ends_at": "2027-03-31T00:00:00Z"}');
SELECT public.set_subscription_plan('organization', 'f2000000-0000-4000-8000-000000000004', 'pro', 'active');
SELECT public.move_league_to_organization('f3000000-0000-4000-8000-000000000031', 'f2000000-0000-4000-8000-000000000004');
SELECT is(pg_temp.league_plan('f3000000-0000-4000-8000-000000000031'), 'free/true/25',
  'the league gets a record for the add-on alone');
SELECT is(
  (SELECT status::text || '/' || to_char(trial_ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') FROM public.subscriptions
   WHERE league_id = 'f3000000-0000-4000-8000-000000000031' AND status NOT IN ('cancelled', 'expired')),
  'trial/2027-03-31', 'a trial kept for the add-on keeps its end date');

-- 5. A league whose own plan already has the tier gains the add-on.
SELECT public.set_subscription_plan('organization', 'f2000000-0000-4000-8000-000000000005', 'pro', 'active',
  '{"includes_player_pro": true, "player_pro_grace_days": 50}');
SELECT public.set_subscription_plan('league', 'f3000000-0000-4000-8000-000000000051', 'pro', 'active');
SELECT public.move_league_to_organization('f3000000-0000-4000-8000-000000000051', NULL);
SELECT is(pg_temp.league_plan('f3000000-0000-4000-8000-000000000051'), 'pro/true/50',
  'its own plan keeps its tier and gains the add-on');

-- 6. Joining an organization whose plan includes the add-on adds nothing.
SELECT public.set_subscription_plan('organization', 'f2000000-0000-4000-8000-000000000006', 'pro', 'active',
  '{"includes_player_pro": true, "player_pro_grace_days": 10}');
SELECT public.set_subscription_plan('organization', 'f2000000-0000-4000-8000-000000000007', 'pro', 'active',
  '{"includes_player_pro": true, "player_pro_grace_days": 10}');
SELECT public.move_league_to_organization('f3000000-0000-4000-8000-000000000061', 'f2000000-0000-4000-8000-000000000007');
SELECT is(
  (SELECT count(*)::int FROM public.subscriptions
   WHERE league_id = 'f3000000-0000-4000-8000-000000000061' AND status NOT IN ('cancelled', 'expired')),
  0, 'a league joining an organization that includes the add-on gets no record');

-- Orgs and leagues for the review fixes (20261215000002).
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('f1000000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000000', 'plan-rules-pro-3@example.test',
        'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.teams (id, name, created_by) VALUES
  ('f4000000-0000-4000-8000-000000000003', 'Rules Past Due Team', 'f1000000-0000-4000-8000-000000000001');
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('f2000000-0000-4000-8000-000000000009', 'Rules Dormant Merge Org', 'f1000000-0000-4000-8000-000000000001'),
  ('f2000000-0000-4000-8000-000000000010', 'Rules Past Due Mover Org', 'f1000000-0000-4000-8000-000000000001'),
  ('f2000000-0000-4000-8000-000000000011', 'Rules Dormant Mover Org', 'f1000000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id)
SELECT ('f3000000-0000-4000-8000-0000000000' || l.n)::uuid, 'Rules League ' || l.n, 'rules-league-' || l.n,
       'f1000000-0000-4000-8000-000000000001', l.o::uuid
FROM (VALUES ('91', 'f2000000-0000-4000-8000-000000000009'),
             ('a1', 'f2000000-0000-4000-8000-000000000010'), ('a2', 'f2000000-0000-4000-8000-000000000010'),
             ('b1', 'f2000000-0000-4000-8000-000000000011'), ('b2', 'f2000000-0000-4000-8000-000000000011')) AS l(n, o);

-- 7. A merge taking the organization's active status doesn't revive a past due league's add-on.
INSERT INTO public.subscriptions (entity_type, league_id, tier, status, includes_player_pro, player_pro_grace_days)
VALUES ('league', 'f3000000-0000-4000-8000-000000000091', 'starter', 'past_due', true, 20);
INSERT INTO public.subscriptions (entity_type, organization_id, tier, status)
VALUES ('organization', 'f2000000-0000-4000-8000-000000000009', 'starter', 'active');
SELECT public.set_subscription_plan('league', 'f3000000-0000-4000-8000-000000000091', 'starter', 'active');
SELECT is(pg_temp.league_plan('f3000000-0000-4000-8000-000000000091'), 'starter/false/20',
  'a past due league add-on stays off when the merge makes the plan active');

-- 8. A league with its own past due record keeps live Player Pro when it leaves.
INSERT INTO public.subscriptions (entity_type, organization_id, tier, status, includes_player_pro, player_pro_grace_days)
VALUES ('organization', 'f2000000-0000-4000-8000-000000000010', 'free', 'active', true, 12);
INSERT INTO public.subscriptions (entity_type, league_id, tier, status)
VALUES ('league', 'f3000000-0000-4000-8000-0000000000a1', 'free', 'past_due');
INSERT INTO public.league_members (league_id, team_id) VALUES
  ('f3000000-0000-4000-8000-0000000000a1', 'f4000000-0000-4000-8000-000000000003');
INSERT INTO public.players (id, team_id, user_id, first_name, last_name) VALUES
  ('f5000000-0000-4000-8000-000000000003', 'f4000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000003', 'Past', 'Due');
INSERT INTO public.player_team_memberships (player_id, team_id, is_active) VALUES
  ('f5000000-0000-4000-8000-000000000003', 'f4000000-0000-4000-8000-000000000003', true);
SELECT public.move_league_to_organization('f3000000-0000-4000-8000-0000000000a1', NULL);
SELECT is(pg_temp.league_plan('f3000000-0000-4000-8000-0000000000a1'), 'free/true/12',
  'the past due record takes the add-on it had from the organization');
SELECT is(
  (SELECT status::text FROM public.subscriptions
   WHERE league_id = 'f3000000-0000-4000-8000-0000000000a1' AND status NOT IN ('cancelled', 'expired')),
  'active', 'and the status that made it count');
SELECT is((SELECT source FROM public.player_pro_status(ARRAY['f1000000-0000-4000-8000-000000000003'::uuid])), 'roster',
  'so its rostered players stay covered');

-- 9. A past due league add-on stays off when the move gives the league an active tier.
INSERT INTO public.subscriptions (entity_type, organization_id, tier, status)
VALUES ('organization', 'f2000000-0000-4000-8000-000000000011', 'starter', 'active');
INSERT INTO public.subscriptions (entity_type, league_id, tier, status, includes_player_pro, player_pro_grace_days)
VALUES ('league', 'f3000000-0000-4000-8000-0000000000b1', 'free', 'past_due', true, 99);
SELECT public.move_league_to_organization('f3000000-0000-4000-8000-0000000000b1', NULL);
SELECT is(pg_temp.league_plan('f3000000-0000-4000-8000-0000000000b1'), 'starter/false/99',
  'a move that keeps the tier does not revive a past due add-on');

SELECT * FROM finish();
ROLLBACK;
