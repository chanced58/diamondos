BEGIN;
SELECT plan(67);

-- Plan features (20261221000000): the feature catalog, the tier → feature
-- map, per-entity overrides, the resolver and the audited write functions.

-- Effective state of one feature for one entity, as resolve_entity_features reports it.
CREATE FUNCTION pg_temp.has(p_type text, p_id uuid, p_feature text) RETURNS boolean LANGUAGE sql AS $$
  SELECT enabled FROM public.resolve_entity_features(p_type, ARRAY[p_id]) WHERE feature = p_feature
$$;
CREATE FUNCTION pg_temp.src(p_type text, p_id uuid, p_feature text) RETURNS text LANGUAGE sql AS $$
  SELECT source FROM public.resolve_entity_features(p_type, ARRAY[p_id]) WHERE feature = p_feature
$$;
CREATE FUNCTION pg_temp.src_id(p_type text, p_id uuid, p_feature text) RETURNS uuid LANGUAGE sql AS $$
  SELECT source_entity_id FROM public.resolve_entity_features(p_type, ARRAY[p_id]) WHERE feature = p_feature
$$;
CREATE FUNCTION pg_temp.tier(p_type text, p_id uuid) RETURNS public.subscription_tier LANGUAGE sql AS $$
  SELECT tier FROM private.entity_plan_tier(p_type, p_id)
$$;
-- Sets an override as the test actor.
CREATE FUNCTION pg_temp.force(p_type text, p_id uuid, p_feature text, p_enabled boolean) RETURNS void LANGUAGE sql AS $$
  SELECT FROM public.set_feature_override(p_type, p_id, p_feature, p_enabled, NULL, 'fa100000-0000-4000-8000-000000000001')
$$;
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
  RETURN v_hint;
END;
$$;

-- Users: fa1…01 is the admin acting; fa1…02 a player; fa1…03 a user deleted below.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('fa100000-0000-4000-8000-0000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'plan-features-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM unnest(ARRAY['01','02','03']) AS n
ON CONFLICT (id) DO NOTHING;

-- Organizations: A has no plan; P is on All-Star; S has one league on All-Star and no
-- plan of its own; V is where a force-off is set; D is deleted below.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('fa200000-0000-4000-8000-000000000001', 'Features Org A', 'fa100000-0000-4000-8000-000000000001'),
  ('fa200000-0000-4000-8000-000000000002', 'Features Org All-Star', 'fa100000-0000-4000-8000-000000000001'),
  ('fa200000-0000-4000-8000-000000000003', 'Features Org Single', 'fa100000-0000-4000-8000-000000000001'),
  ('fa200000-0000-4000-8000-000000000004', 'Features Org Override', 'fa100000-0000-4000-8000-000000000001'),
  ('fa200000-0000-4000-8000-000000000005', 'Features Org Deleted', 'fa100000-0000-4000-8000-000000000001');

INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('fa300000-0000-4000-8000-000000000001', 'Features All-Star League', 'features-pro-league', 'fa100000-0000-4000-8000-000000000001', 'fa200000-0000-4000-8000-000000000001'),
  ('fa300000-0000-4000-8000-000000000002', 'Features Pro League', 'features-starter-league', 'fa100000-0000-4000-8000-000000000001', 'fa200000-0000-4000-8000-000000000001'),
  ('fa300000-0000-4000-8000-000000000003', 'Features Free League', 'features-free-league', 'fa100000-0000-4000-8000-000000000001', 'fa200000-0000-4000-8000-000000000002'),
  ('fa300000-0000-4000-8000-000000000004', 'Features Second League', 'features-second-league', 'fa100000-0000-4000-8000-000000000001', 'fa200000-0000-4000-8000-000000000002'),
  ('fa300000-0000-4000-8000-000000000005', 'Features Single League', 'features-single-league', 'fa100000-0000-4000-8000-000000000001', 'fa200000-0000-4000-8000-000000000003'),
  ('fa300000-0000-4000-8000-000000000006', 'Features Override League', 'features-override-league', 'fa100000-0000-4000-8000-000000000001', 'fa200000-0000-4000-8000-000000000004'),
  ('fa300000-0000-4000-8000-000000000007', 'Features League X', 'features-league-x', 'fa100000-0000-4000-8000-000000000001', 'fa200000-0000-4000-8000-000000000001'),
  ('fa300000-0000-4000-8000-000000000008', 'Features League Y', 'features-league-y', 'fa100000-0000-4000-8000-000000000001', 'fa200000-0000-4000-8000-000000000001'),
  ('fa300000-0000-4000-8000-000000000009', 'Features Deleted League', 'features-deleted-league', 'fa100000-0000-4000-8000-000000000001', 'fa200000-0000-4000-8000-000000000001');

INSERT INTO public.teams (id, name, created_by) VALUES
  ('fa400000-0000-4000-8000-000000000001', 'Features Pro Team', 'fa100000-0000-4000-8000-000000000001'),
  ('fa400000-0000-4000-8000-000000000002', 'Features League Team', 'fa100000-0000-4000-8000-000000000001'),
  ('fa400000-0000-4000-8000-000000000003', 'Features Two League Team', 'fa100000-0000-4000-8000-000000000001'),
  ('fa400000-0000-4000-8000-000000000004', 'Features Enterprise Team', 'fa100000-0000-4000-8000-000000000001'),
  ('fa400000-0000-4000-8000-000000000005', 'Features Past Due Team', 'fa100000-0000-4000-8000-000000000001'),
  ('fa400000-0000-4000-8000-000000000006', 'Features Override Team', 'fa100000-0000-4000-8000-000000000001'),
  ('fa400000-0000-4000-8000-000000000007', 'Features XY Team', 'fa100000-0000-4000-8000-000000000001'),
  ('fa400000-0000-4000-8000-000000000008', 'Features X Team', 'fa100000-0000-4000-8000-000000000001'),
  ('fa400000-0000-4000-8000-000000000009', 'Features Deleted Team', 'fa100000-0000-4000-8000-000000000001');

INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('fa300000-0000-4000-8000-000000000001', 'fa400000-0000-4000-8000-000000000002', true),
  ('fa300000-0000-4000-8000-000000000001', 'fa400000-0000-4000-8000-000000000003', true),
  ('fa300000-0000-4000-8000-000000000002', 'fa400000-0000-4000-8000-000000000003', true),
  ('fa300000-0000-4000-8000-000000000006', 'fa400000-0000-4000-8000-000000000006', true),
  ('fa300000-0000-4000-8000-000000000007', 'fa400000-0000-4000-8000-000000000007', true),
  ('fa300000-0000-4000-8000-000000000008', 'fa400000-0000-4000-8000-000000000007', true),
  ('fa300000-0000-4000-8000-000000000007', 'fa400000-0000-4000-8000-000000000008', true);

-- Plans (inserted after the leagues, so no single-league merge moves them).
INSERT INTO public.subscriptions (entity_type, team_id, league_id, organization_id, tier, status) VALUES
  ('team', 'fa400000-0000-4000-8000-000000000001', NULL, NULL, 'pro', 'active'),
  ('team', 'fa400000-0000-4000-8000-000000000004', NULL, NULL, 'enterprise', 'active'),
  ('team', 'fa400000-0000-4000-8000-000000000005', NULL, NULL, 'all_star', 'past_due'),
  ('team', 'fa400000-0000-4000-8000-000000000006', NULL, NULL, 'all_star', 'active'),
  ('league', NULL, 'fa300000-0000-4000-8000-000000000001', NULL, 'all_star', 'active'),
  ('league', NULL, 'fa300000-0000-4000-8000-000000000002', NULL, 'pro', 'trial'),
  ('league', NULL, 'fa300000-0000-4000-8000-000000000003', NULL, 'free', 'active'),
  ('league', NULL, 'fa300000-0000-4000-8000-000000000005', NULL, 'all_star', 'active'),
  ('organization', NULL, NULL, 'fa200000-0000-4000-8000-000000000002', 'all_star', 'active');

-- 1. The catalog matches FEATURE_CATALOG (20270104000001_four_plan_matrix.sql;
--    the tier map is in four-plan-matrix.test.sql).
SELECT is((SELECT count(*)::int FROM public.plan_features), 25, 'the catalog has 25 features');
SELECT results_eq(
  $$SELECT key, category, scope, sort_order FROM public.plan_features ORDER BY sort_order$$,
  $$VALUES ('unlimited_games', 'schedule', 'team', 10), ('tournaments', 'schedule', 'team', 20),
           ('facilities', 'schedule', 'team', 30),
           ('pitch_type_location', 'scoring', 'team', 40), ('spray_charts', 'scoring', 'team', 50),
           ('advanced_batting_stats', 'stats', 'team', 60), ('advanced_pitching_stats', 'stats', 'team', 70),
           ('opponent_tracking', 'stats', 'team', 80), ('league_wide_stats', 'league', 'team', 90),
           ('unlimited_staff', 'roster', 'team', 100), ('parent_access', 'roster', 'team', 110),
           ('player_documents', 'roster', 'team', 120), ('player_development', 'roster', 'team', 130),
           ('announcement_channels', 'communication', 'team', 140), ('topic_channels', 'communication', 'team', 150),
           ('direct_messages', 'communication', 'team', 160), ('push_notifications', 'communication', 'team', 170),
           ('practice_planning', 'practice', 'team', 180), ('ai_practice', 'practice', 'team', 190),
           ('pitch_count_compliance', 'compliance', 'team', 200), ('maxpreps_export', 'compliance', 'team', 210),
           ('custom_branding', 'roster', 'team', 220), ('league_management', 'league', 'team', 230),
           ('custom_registration_form', 'league', 'team', 240), ('player_pro', 'player', 'user', 250)$$,
  'the catalog matches FEATURE_CATALOG');
SELECT is((SELECT count(*)::int FROM public.plan_tier_features WHERE tier = 'pro'), 19, 'Pro has 19 features');
SELECT is((SELECT count(*)::int FROM public.plan_tier_features WHERE tier = 'all_star'), 24, 'All-Star has 24 features');
SELECT is((SELECT count(*)::int FROM public.plan_tier_features WHERE tier = 'free'), 0, 'Free has none');
SELECT is((SELECT count(*)::int FROM public.plan_tier_features WHERE feature = 'player_pro'), 0, 'no tier includes Player Pro');
SELECT results_eq(
  $$SELECT feature FROM public.plan_tier_features WHERE tier = 'all_star'
    EXCEPT SELECT feature FROM public.plan_tier_features WHERE tier = 'pro' ORDER BY 1$$,
  $$VALUES ('ai_practice'), ('custom_branding'), ('league_management'), ('league_wide_stats'), ('opponent_tracking')$$,
  'All-Star adds five features to Pro');

-- 2. A team's own plan decides its features.
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000001', 'practice_planning'), true, 'a Pro team plans practices');
SELECT is(pg_temp.src('team', 'fa400000-0000-4000-8000-000000000001', 'practice_planning'), 'tier', 'from its tier');
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000001', 'opponent_tracking'), false, 'a Pro team has no opponent tracking');
SELECT is(pg_temp.src('team', 'fa400000-0000-4000-8000-000000000001', 'opponent_tracking'), 'none', 'and nothing gives it');
SELECT is((SELECT count(*)::int FROM public.resolve_entity_features('team', ARRAY['fa400000-0000-4000-8000-000000000001'::uuid])),
  25, 'a team resolves every catalog feature');
SELECT is((SELECT count(*)::int FROM public.resolve_entity_features('team', ARRAY['fa4fffff-0000-4000-8000-000000000001'::uuid])),
  0, 'an unknown team resolves nothing');

-- 3. A team without a plan of its own gets its active leagues' plan.
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000002', 'opponent_tracking'), true, 'a team in an All-Star league tracks opponents');
SELECT is(pg_temp.tier('team', 'fa400000-0000-4000-8000-000000000003'), 'all_star'::public.subscription_tier,
  'a team in a Pro and an All-Star league reads the higher');

UPDATE public.league_members SET is_active = false
WHERE team_id = 'fa400000-0000-4000-8000-000000000002';
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000002', 'opponent_tracking'), false,
  'an inactive membership gives no league plan');
SELECT pg_temp.force('league', 'fa300000-0000-4000-8000-000000000001', 'topic_channels', true);
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000002', 'topic_channels'), false,
  'nor the league''s overrides');
SELECT is(pg_temp.src('team', 'fa400000-0000-4000-8000-000000000003', 'topic_channels'), 'inherited_override',
  'which an active member does inherit');
SELECT pg_temp.force('league', 'fa300000-0000-4000-8000-000000000001', 'topic_channels', NULL);

-- 4. Leagues and organizations.
SELECT is(pg_temp.tier('league', 'fa300000-0000-4000-8000-000000000003'), 'all_star'::public.subscription_tier,
  'a Free league in an All-Star organization reads All-Star');
SELECT is((SELECT source_entity_type FROM private.entity_plan_tier('league', 'fa300000-0000-4000-8000-000000000003')),
  'organization', 'from the organization''s plan');
SELECT is(pg_temp.tier('organization', 'fa200000-0000-4000-8000-000000000003'), 'all_star'::public.subscription_tier,
  'a one-league organization with no plan reads its league''s');
SELECT is(pg_temp.tier('organization', 'fa200000-0000-4000-8000-000000000001'), 'free'::public.subscription_tier,
  'a multi-league organization does not read its leagues'' plans');
SELECT results_eq(
  $$SELECT entity_id, tier::text, status::text, source_entity_type, source_name
    FROM public.entity_plans('team', ARRAY['fa400000-0000-4000-8000-000000000003', 'fa400000-0000-4000-8000-000000000002',
                                           'fa4fffff-0000-4000-8000-000000000001']::uuid[])$$,
  $$VALUES ('fa400000-0000-4000-8000-000000000002'::uuid, 'free', NULL::text, NULL::text, NULL::text),
           ('fa400000-0000-4000-8000-000000000003'::uuid, 'all_star', 'active', 'league', 'Features All-Star League')$$,
  'entity_plans names each team''s deciding plan and owner (free with none) and skips unknown ids');
SELECT throws_ok(
  $$SELECT * FROM public.entity_plans('player', ARRAY['fa100000-0000-4000-8000-000000000002'::uuid])$$,
  '22023', NULL, 'entity_plans refuses a player, who holds no plan');

-- 5. Enterprise reads All-Star; a past due plan doesn't count.
SELECT is(pg_temp.tier('team', 'fa400000-0000-4000-8000-000000000004'), 'all_star'::public.subscription_tier, 'enterprise reads All-Star');
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000004', 'league_management'), true, 'with All-Star''s features');
SELECT is(pg_temp.tier('team', 'fa400000-0000-4000-8000-000000000005'), 'free'::public.subscription_tier, 'a past due plan does not count');

-- 6. Overrides flow down; the most specific level decides; on wins within a level.
SELECT pg_temp.force('organization', 'fa200000-0000-4000-8000-000000000004', 'direct_messages', false);
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000006', 'direct_messages'), false,
  'an organization force-off reaches its leagues'' All-Star teams');
SELECT is(pg_temp.src('team', 'fa400000-0000-4000-8000-000000000006', 'direct_messages'), 'inherited_override', 'as an inherited override');
SELECT is(pg_temp.src_id('team', 'fa400000-0000-4000-8000-000000000006', 'direct_messages'),
  'fa200000-0000-4000-8000-000000000004'::uuid, 'naming the organization');

SELECT pg_temp.force('league', 'fa300000-0000-4000-8000-000000000007', 'opponent_tracking', false);
SELECT is(pg_temp.src('team', 'fa400000-0000-4000-8000-000000000008', 'opponent_tracking'), 'inherited_override',
  'a league force-off reaches its team');
SELECT pg_temp.force('team', 'fa400000-0000-4000-8000-000000000008', 'opponent_tracking', true);
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000008', 'opponent_tracking'), true, 'a team force-on beats its league''s force-off');
SELECT is(pg_temp.src('team', 'fa400000-0000-4000-8000-000000000008', 'opponent_tracking'), 'override', 'as its own override');

SELECT pg_temp.force('league', 'fa300000-0000-4000-8000-000000000008', 'opponent_tracking', true);
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000007', 'opponent_tracking'), true, 'when two leagues disagree, on wins');
SELECT is(pg_temp.src_id('team', 'fa400000-0000-4000-8000-000000000007', 'opponent_tracking'),
  'fa300000-0000-4000-8000-000000000008'::uuid, 'naming the league that turns it on');

-- The most specific level decides even when it turns a feature off (team 6
-- is on All-Star, so its tier would turn these on).
SELECT pg_temp.force('league', 'fa300000-0000-4000-8000-000000000006', 'spray_charts', false);
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000006', 'spray_charts'), false,
  'a league force-off beats the team''s tier');
SELECT is(pg_temp.src_id('team', 'fa400000-0000-4000-8000-000000000006', 'spray_charts'),
  'fa300000-0000-4000-8000-000000000006'::uuid, 'naming the league');
SELECT pg_temp.force('organization', 'fa200000-0000-4000-8000-000000000004', 'spray_charts', true);
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000006', 'spray_charts'), false,
  'a league force-off beats its organization''s force-on');
SELECT pg_temp.force('league', 'fa300000-0000-4000-8000-000000000006', 'maxpreps_export', true);
SELECT pg_temp.force('team', 'fa400000-0000-4000-8000-000000000006', 'maxpreps_export', false);
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000006', 'maxpreps_export'), false,
  'a team force-off beats its league''s force-on');
SELECT is(pg_temp.src('team', 'fa400000-0000-4000-8000-000000000006', 'maxpreps_export'), 'override', 'as its own override');

-- 7. Player overrides: only user-scoped features.
SELECT is(pg_temp.error_hint($$SELECT pg_temp.force('player', 'fa100000-0000-4000-8000-000000000002', 'practice_planning', true)$$),
  'feature_not_user_scoped', 'a player cannot get a team feature');
SELECT is(pg_temp.error_hint($$SELECT pg_temp.force('player', 'fa100000-0000-4000-8000-000000000002', 'player_pro', true)$$),
  NULL, 'a player can get Player Pro');
SELECT results_eq(
  $$SELECT feature, enabled, source FROM public.resolve_entity_features('player', ARRAY['fa100000-0000-4000-8000-000000000002'::uuid])$$,
  $$VALUES ('player_pro', true, 'override')$$,
  'a player resolves only user-scoped features, from their own overrides');
SELECT is(pg_temp.error_hint($$SELECT pg_temp.force('team', 'fa400000-0000-4000-8000-000000000001', 'no_such_feature', true)$$),
  'unknown_feature', 'an unknown feature is refused');
SELECT is(pg_temp.error_hint($$SELECT pg_temp.force('team', 'fa4fffff-0000-4000-8000-000000000001', 'parent_access', true)$$),
  'override_entity_not_found', 'an unknown team is refused');

-- 8. Stale edits are refused; clearing removes the override and is audited.
SELECT pg_temp.force('team', 'fa400000-0000-4000-8000-000000000001', 'direct_messages', false);
SELECT is(pg_temp.error_hint($$
  SELECT public.set_feature_override('team', 'fa400000-0000-4000-8000-000000000001', 'direct_messages', true, NULL,
    'fa100000-0000-4000-8000-000000000001', now() - interval '1 minute')$$),
  'override_changed', 'an edit of a changed override is refused');
SELECT is(pg_temp.has('team', 'fa400000-0000-4000-8000-000000000001', 'direct_messages'), false, 'and changes nothing');
SELECT is((SELECT updated_at FROM public.set_feature_override('team', 'fa400000-0000-4000-8000-000000000001', 'direct_messages', NULL,
             'Resolved', 'fa100000-0000-4000-8000-000000000001',
             (SELECT updated_at FROM public.feature_overrides
              WHERE entity_type = 'team' AND entity_id = 'fa400000-0000-4000-8000-000000000001' AND feature = 'direct_messages'))),
  NULL, 'an edit from the current version clears it');
SELECT is((SELECT count(*)::int FROM public.feature_overrides
           WHERE entity_type = 'team' AND entity_id = 'fa400000-0000-4000-8000-000000000001'), 0, 'the override is gone');
SELECT is((SELECT count(*)::int FROM public.plan_feature_audit
           WHERE action = 'override_cleared' AND entity_id = 'fa400000-0000-4000-8000-000000000001'
             AND feature = 'direct_messages' AND note = 'Resolved' AND actor = 'fa100000-0000-4000-8000-000000000001'), 1,
  'clearing is audited');

-- Every write is its own version, even inside one transaction.
CREATE TEMP TABLE first_version AS
  SELECT updated_at FROM public.set_feature_override('team', 'fa400000-0000-4000-8000-000000000001', 'direct_messages', true,
    NULL, 'fa100000-0000-4000-8000-000000000001');
SELECT pg_temp.force('team', 'fa400000-0000-4000-8000-000000000001', 'direct_messages', false);
SELECT isnt((SELECT updated_at FROM public.feature_overrides
             WHERE entity_type = 'team' AND entity_id = 'fa400000-0000-4000-8000-000000000001' AND feature = 'direct_messages'),
  (SELECT updated_at FROM first_version), 'a change in the same transaction gets a new version');
SELECT is(pg_temp.error_hint($$
  SELECT public.set_feature_override('team', 'fa400000-0000-4000-8000-000000000001', 'direct_messages', true, NULL,
    'fa100000-0000-4000-8000-000000000001', (SELECT updated_at FROM first_version))$$),
  'override_changed', 'so an edit from the earlier version is refused');

-- An editor that showed no override is refused once another admin added one.
SELECT is(pg_temp.error_hint($$
  SELECT public.set_feature_override('team', 'fa400000-0000-4000-8000-000000000001', 'direct_messages', true, NULL,
    'fa100000-0000-4000-8000-000000000001', NULL, true)$$),
  'override_changed', 'a first override is refused when one was added meanwhile');
SELECT isnt((SELECT updated_at FROM public.set_feature_override('team', 'fa400000-0000-4000-8000-000000000001', 'parent_access',
             true, NULL, 'fa100000-0000-4000-8000-000000000001', NULL, true)),
  NULL, 'a first override is saved when there is none');
SELECT throws_ok(
  $$SELECT * FROM public.set_feature_override('team', 'fa400000-0000-4000-8000-000000000001', 'parent_access', false, NULL,
    'fa100000-0000-4000-8000-000000000001', now(), true)$$,
  '22023', NULL, 'a version and "no override shown" at once are refused');

-- 9. Tier cells: audited only when they change.
SELECT is(public.set_tier_feature('all_star', 'direct_messages', false, 'fa100000-0000-4000-8000-000000000001'), true, 'removing a feature changes the tier');
SELECT is((SELECT count(*)::int FROM public.plan_feature_audit
           WHERE action = 'tier_feature_removed' AND tier = 'all_star' AND feature = 'direct_messages'), 1, 'and is audited');
SELECT is(public.set_tier_feature('all_star', 'direct_messages', false, 'fa100000-0000-4000-8000-000000000001'), false, 'removing it again changes nothing');
SELECT is((SELECT count(*)::int FROM public.plan_feature_audit
           WHERE action = 'tier_feature_removed' AND tier = 'all_star' AND feature = 'direct_messages'), 1, 'and is not audited');

-- 10. Deleting an entity deletes its overrides.
SELECT pg_temp.force('team', 'fa400000-0000-4000-8000-000000000009', 'spray_charts', true);
SELECT pg_temp.force('league', 'fa300000-0000-4000-8000-000000000009', 'spray_charts', true);
SELECT pg_temp.force('organization', 'fa200000-0000-4000-8000-000000000005', 'spray_charts', true);
SELECT pg_temp.force('player', 'fa100000-0000-4000-8000-000000000003', 'player_pro', true);
DELETE FROM public.teams WHERE id = 'fa400000-0000-4000-8000-000000000009';
DELETE FROM public.leagues WHERE id = 'fa300000-0000-4000-8000-000000000009';
DELETE FROM public.organizations WHERE id = 'fa200000-0000-4000-8000-000000000005';
DELETE FROM auth.users WHERE id = 'fa100000-0000-4000-8000-000000000003';
SELECT is((SELECT count(*)::int FROM public.feature_overrides WHERE entity_id = 'fa400000-0000-4000-8000-000000000009'), 0,
  'a deleted team leaves no overrides');
SELECT is((SELECT count(*)::int FROM public.feature_overrides WHERE entity_id = 'fa300000-0000-4000-8000-000000000009'), 0,
  'a deleted league leaves no overrides');
SELECT is((SELECT count(*)::int FROM public.feature_overrides WHERE entity_id = 'fa200000-0000-4000-8000-000000000005'), 0,
  'a deleted organization leaves no overrides');
SELECT is((SELECT count(*)::int FROM public.feature_overrides WHERE entity_id = 'fa100000-0000-4000-8000-000000000003'), 0,
  'a deleted user leaves no overrides');

-- 11. Service role only.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'fa100000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$SELECT * FROM public.resolve_entity_features('team', ARRAY['fa400000-0000-4000-8000-000000000001'::uuid])$$,
  '42501', NULL, 'a signed-in user cannot resolve features');
SELECT throws_ok(
  $$SELECT * FROM public.set_feature_override('team', 'fa400000-0000-4000-8000-000000000001', 'spray_charts', false, NULL,
    'fa100000-0000-4000-8000-000000000001')$$,
  '42501', NULL, 'a signed-in user cannot set an override');
SELECT throws_ok('SELECT * FROM public.feature_overrides', '42501', NULL, 'a signed-in user cannot read overrides');
SELECT throws_ok(
  $$SELECT * FROM public.entity_plans('team', ARRAY['fa400000-0000-4000-8000-000000000001'::uuid])$$,
  '42501', NULL, 'a signed-in user cannot read plans');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
