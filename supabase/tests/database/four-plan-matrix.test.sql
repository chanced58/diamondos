BEGIN;
SELECT plan(45);

-- The four plans (20270104000001): what each tier includes, enterprise read as
-- All-Star, the Starter a tournament-only team gets, private.team_has_feature
-- and the plans a lead can name (league plans from 20270105000001).

-- The plan deciding a team's tier, as private.entity_plan_tier reports it.
CREATE FUNCTION pg_temp.tier(p_id uuid) RETURNS public.subscription_tier LANGUAGE sql AS $$
  SELECT tier FROM private.entity_plan_tier('team', p_id)
$$;
CREATE FUNCTION pg_temp.source(p_id uuid) RETURNS text LANGUAGE sql AS $$
  SELECT source_entity_type || ' ' || source_name || ' ' || status::text FROM private.entity_plan_tier('team', p_id)
$$;

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('fd100000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'four-plans@example.test',
        'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

-- Team T was made for two tournaments, team L for one and plays in a league;
-- team R is a regular team entered in one. None has a plan yet.
INSERT INTO public.teams (id, name, created_by) VALUES
  ('fd400000-0000-4000-8000-000000000001', 'Four Plans Cup Team', 'fd100000-0000-4000-8000-000000000001'),
  ('fd400000-0000-4000-8000-000000000002', 'Four Plans Regular Team', 'fd100000-0000-4000-8000-000000000001'),
  ('fd400000-0000-4000-8000-000000000003', 'Four Plans League Cup Team', 'fd100000-0000-4000-8000-000000000001');
INSERT INTO public.seasons (id, team_id, name, start_date, end_date, is_active) VALUES
  ('fd500000-0000-4000-8000-000000000001', 'fd400000-0000-4000-8000-000000000001', 'Cup', '2027-06-01', '2027-08-31', true),
  ('fd500000-0000-4000-8000-000000000002', 'fd400000-0000-4000-8000-000000000002', 'Cup', '2027-06-01', '2027-08-31', false),
  ('fd500000-0000-4000-8000-000000000003', 'fd400000-0000-4000-8000-000000000003', 'Cup', '2027-06-01', '2027-08-31', true);
INSERT INTO public.tournaments (id, name, created_by, start_date, end_date, scoring_settings, request_id, request_payload)
SELECT v.id::uuid, v.name, 'fd100000-0000-4000-8000-000000000001', v.start_date::date, v.start_date::date + 2,
       '{"lineup":{"allowExpanded":false,"maxBatters":9,"allowMidGameExtension":false,"allowMidGameContraction":false}}'::jsonb,
       v.id::uuid, '{}'::jsonb
FROM (VALUES
  ('fd600000-0000-4000-8000-000000000001', 'June Cup', '2027-06-10'),
  ('fd600000-0000-4000-8000-000000000002', 'July Cup', '2027-07-10')
) AS v (id, name, start_date);
INSERT INTO public.tournament_teams (tournament_id, team_id, season_id, is_tournament_only) VALUES
  ('fd600000-0000-4000-8000-000000000002', 'fd400000-0000-4000-8000-000000000001', 'fd500000-0000-4000-8000-000000000001', true),
  ('fd600000-0000-4000-8000-000000000001', 'fd400000-0000-4000-8000-000000000001', 'fd500000-0000-4000-8000-000000000001', true),
  ('fd600000-0000-4000-8000-000000000001', 'fd400000-0000-4000-8000-000000000002', 'fd500000-0000-4000-8000-000000000002', false),
  ('fd600000-0000-4000-8000-000000000001', 'fd400000-0000-4000-8000-000000000003', 'fd500000-0000-4000-8000-000000000003', true);

-- 1. The tier map.
SELECT is_empty($$SELECT feature FROM public.plan_tier_features WHERE tier = 'free'$$, 'Free includes no feature');
SELECT results_eq(
  $$SELECT feature FROM public.plan_tier_features WHERE tier = 'starter' ORDER BY 1$$,
  $$VALUES ('facilities'), ('parent_access'), ('tournaments'), ('unlimited_games')$$,
  'Starter is the old Free, spelled out');
SELECT set_eq(
  $$SELECT feature FROM public.plan_tier_features WHERE tier = 'pro'$$,
  $$VALUES ('facilities'), ('parent_access'), ('tournaments'), ('unlimited_games'),
           ('pitch_type_location'), ('spray_charts'), ('advanced_batting_stats'), ('advanced_pitching_stats'),
           ('unlimited_staff'), ('player_documents'), ('player_development'), ('announcement_channels'),
           ('topic_channels'), ('direct_messages'), ('push_notifications'), ('practice_planning'),
           ('pitch_count_compliance'), ('maxpreps_export'), ('custom_registration_form')$$,
  'Pro is the old Starter plus the three new features');
SELECT set_eq(
  $$SELECT feature FROM public.plan_tier_features WHERE tier = 'all_star'$$,
  $$SELECT key FROM public.plan_features WHERE scope = 'team'$$,
  'All-Star is every team feature');
SELECT results_eq(
  $$SELECT action, count(*)::int FROM public.plan_feature_audit WHERE note = 'Four plans 2026-12-30' GROUP BY action ORDER BY action$$,
  $$VALUES ('tier_feature_added', 30), ('tier_feature_removed', 21)$$,
  'every change to the map is audited');

-- 2. Stored tiers and the tier map editor.
SELECT is(private.effective_tier('enterprise'), 'all_star'::public.subscription_tier, 'enterprise reads All-Star');
SELECT is(private.effective_tier('all_star'), 'all_star'::public.subscription_tier, 'All-Star reads as itself');
SELECT is(private.effective_tier('pro'), 'pro'::public.subscription_tier, 'and so does Pro');
SELECT ok('pro'::public.subscription_tier < 'all_star'::public.subscription_tier
          AND 'all_star'::public.subscription_tier < 'enterprise'::public.subscription_tier,
  'All-Star is above Pro and below enterprise');
SELECT lives_ok($$SELECT public.set_tier_feature('all_star', 'tournaments', true, NULL)$$, 'All-Star can be edited');
SELECT throws_ok(
  $$SELECT public.set_tier_feature('enterprise', 'tournaments', true, NULL)$$,
  '22023', 'Choose Free, Starter, Pro or All-Star.', 'enterprise cannot');

-- 3. A tournament-only team gets at least Starter.
SELECT is(pg_temp.tier('fd400000-0000-4000-8000-000000000001'), 'starter'::public.subscription_tier, 'a tournament team gets Starter');
SELECT is(pg_temp.source('fd400000-0000-4000-8000-000000000001'), 'tournament July Cup active',
  'and says why, naming its latest tournament');
SELECT is((SELECT source_entity_id FROM private.entity_plan_tier('team', 'fd400000-0000-4000-8000-000000000001')),
  'fd600000-0000-4000-8000-000000000002'::uuid, 'by its id');
SELECT results_eq(
  $$SELECT tier::text, source_entity_type FROM public.entity_plans('team', ARRAY['fd400000-0000-4000-8000-000000000001'::uuid])$$,
  $$VALUES ('starter', 'tournament')$$, 'entity_plans answers the same');
SELECT is(pg_temp.tier('fd400000-0000-4000-8000-000000000002'), 'free'::public.subscription_tier,
  'entering a tournament gives a regular team nothing');
SELECT is(pg_temp.source('fd400000-0000-4000-8000-000000000002'), NULL, 'so no plan is named');

INSERT INTO public.subscriptions (entity_type, team_id, tier, status) VALUES
  ('team', 'fd400000-0000-4000-8000-000000000001', 'pro', 'active');
SELECT is(pg_temp.tier('fd400000-0000-4000-8000-000000000001'), 'pro'::public.subscription_tier, 'its own higher plan wins');
SELECT is(pg_temp.source('fd400000-0000-4000-8000-000000000001'), 'team Four Plans Cup Team active', 'and is named');
UPDATE public.subscriptions SET tier = 'starter' WHERE team_id = 'fd400000-0000-4000-8000-000000000001';
SELECT is(pg_temp.source('fd400000-0000-4000-8000-000000000001'), 'team Four Plans Cup Team active',
  'an own Starter plan is named before the tournament');
UPDATE public.subscriptions SET tier = 'free' WHERE team_id = 'fd400000-0000-4000-8000-000000000001';
SELECT is(pg_temp.tier('fd400000-0000-4000-8000-000000000001'), 'starter'::public.subscription_tier,
  'its own Free record does not lower it');
SELECT is(pg_temp.source('fd400000-0000-4000-8000-000000000001'), 'tournament July Cup active', 'the tournament is named again');

-- A league's higher plan wins too, and a Free one doesn't lower it.
INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('fd300000-0000-4000-8000-000000000001', 'Four Plans League', 'four-plans-league', 'fd100000-0000-4000-8000-000000000001');
INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('fd300000-0000-4000-8000-000000000001', 'fd400000-0000-4000-8000-000000000003', true);
INSERT INTO public.subscriptions (entity_type, league_id, tier, status) VALUES
  ('league', 'fd300000-0000-4000-8000-000000000001', 'free', 'active');
SELECT is(pg_temp.source('fd400000-0000-4000-8000-000000000003'), 'tournament June Cup active',
  'a Free league does not lower a tournament team');
UPDATE public.subscriptions SET tier = 'all_star' WHERE league_id = 'fd300000-0000-4000-8000-000000000001';
SELECT is(pg_temp.tier('fd400000-0000-4000-8000-000000000003'), 'all_star'::public.subscription_tier, 'its league''s higher plan wins');
SELECT is(pg_temp.source('fd400000-0000-4000-8000-000000000003'), 'league Four Plans League active', 'and is named');
SELECT is((SELECT tier FROM private.entity_plan_tier('league', 'fd400000-0000-4000-8000-000000000001')),
  'free'::public.subscription_tier, 'only a team is raised');

-- 4. One feature of one team.
SELECT is(private.team_has_feature('fd400000-0000-4000-8000-000000000001', 'tournaments'), true, 'a tournament team has Tournaments');
SELECT is(private.team_has_feature('fd400000-0000-4000-8000-000000000001', 'spray_charts'), false, 'but not a Pro feature');
SELECT is(private.team_has_unlimited_staff('fd400000-0000-4000-8000-000000000001'), false, 'and Starter keeps the staff limit');
SELECT is(private.team_has_feature('fd400000-0000-4000-8000-000000000002', 'tournaments'), false, 'a Free team has no Tournaments');
INSERT INTO public.feature_overrides (entity_type, entity_id, feature, enabled) VALUES
  ('team', 'fd400000-0000-4000-8000-000000000002', 'tournaments', true);
SELECT is(private.team_has_feature('fd400000-0000-4000-8000-000000000002', 'tournaments'), true, 'unless an override gives it');
SELECT is(private.team_has_feature('fd400000-0000-4000-8000-000000000001', 'no_such_feature'), false, 'an unknown feature is false');
SELECT is(private.team_has_feature('fd4fffff-0000-4000-8000-000000000001', 'tournaments'), false, 'and so is an unknown team');
SELECT ok(NOT has_function_privilege('authenticated', 'private.team_has_feature(uuid, text)', 'execute'),
  'signed-in users cannot call it');

-- 5. Leads can name All-Star.
SELECT lives_ok(
  $$INSERT INTO public.leads (id, email, plan_interest)
    VALUES ('fd700000-0000-4000-8000-000000000001', 'four-plans-lead@example.test', 'all_star')$$,
  'a lead can ask about All-Star');
SELECT lives_ok(
  $$INSERT INTO public.lead_inquiries (lead_id, plan_interest) VALUES ('fd700000-0000-4000-8000-000000000001', 'all_star')$$,
  'and so can a follow-up');
SELECT throws_ok(
  $$UPDATE public.leads SET plan_interest = 'platinum' WHERE id = 'fd700000-0000-4000-8000-000000000001'$$,
  '23514', NULL, 'an unknown plan is still refused');

-- A lead can name each league plan (20270105000001).
SELECT lives_ok(
  $$UPDATE public.leads SET plan_interest = 'league_starter' WHERE id = 'fd700000-0000-4000-8000-000000000001'$$,
  'a lead can ask about League Starter');
SELECT lives_ok(
  $$UPDATE public.leads SET plan_interest = 'league_pro' WHERE id = 'fd700000-0000-4000-8000-000000000001'$$,
  'and League Pro');
SELECT lives_ok(
  $$UPDATE public.leads SET plan_interest = 'league_all_star' WHERE id = 'fd700000-0000-4000-8000-000000000001'$$,
  'and League All-Star');
SELECT lives_ok(
  $$INSERT INTO public.lead_inquiries (lead_id, plan_interest) VALUES ('fd700000-0000-4000-8000-000000000001', 'league_starter')$$,
  'a follow-up can ask about League Starter');
SELECT lives_ok(
  $$INSERT INTO public.lead_inquiries (lead_id, plan_interest) VALUES ('fd700000-0000-4000-8000-000000000001', 'league_pro')$$,
  'and League Pro');
SELECT lives_ok(
  $$INSERT INTO public.lead_inquiries (lead_id, plan_interest) VALUES ('fd700000-0000-4000-8000-000000000001', 'league_all_star')$$,
  'and League All-Star');
SELECT throws_ok(
  $$UPDATE public.leads SET plan_interest = 'gold' WHERE id = 'fd700000-0000-4000-8000-000000000001'$$,
  '23514', NULL, 'a lead cannot name a plan there is no such thing as');
SELECT throws_ok(
  $$INSERT INTO public.lead_inquiries (lead_id, plan_interest) VALUES ('fd700000-0000-4000-8000-000000000001', 'gold')$$,
  '23514', NULL, 'nor can a follow-up');

SELECT * FROM finish();
ROLLBACK;
