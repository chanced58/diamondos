BEGIN;
SELECT plan(16);

-- resolve_entity_features for person-level features (20261221000002): with no
-- deciding override, Player Pro is on for a team, league or organization when
-- any plan that reaches it covers its rosters (a tier that includes it, or the
-- includes_player_pro add-on), exactly as private.player_pro_covered_users
-- counts coverage, named after the covering plan's owner. Team-level features
-- still follow the entity's own tier.

-- One feature of one entity as 'enabled source source_name'.
CREATE FUNCTION pg_temp.feat(p_type text, p_id uuid, p_feature text) RETURNS text LANGUAGE sql AS $$
  SELECT r.enabled::text || ' ' || r.source || ' ' || coalesce(r.source_name, '-')
  FROM public.resolve_entity_features(p_type, ARRAY[p_id]) r
  WHERE r.feature = p_feature
$$;

-- Users: fe1…01 creates everything and acts as the admin; fe1…11 plays for Add-on Team.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('fe100000-0000-4000-8000-0000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'user-scope-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM unnest(ARRAY['01', '11']) AS n
ON CONFLICT (id) DO NOTHING;

-- Organization US Org (no plan) with three leagues: Add-on (a Free plan with
-- the add-on), All-Star (an All-Star plan) and Bare (no plan). Organization US Solo has
-- one league, Solo League, whose Free plan has the add-on.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('fe200000-0000-4000-8000-000000000001', 'US Org', 'fe100000-0000-4000-8000-000000000001'),
  ('fe200000-0000-4000-8000-000000000002', 'US Solo', 'fe100000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('fe300000-0000-4000-8000-000000000001', 'US Add-on League', 'us-add-on-league', 'fe100000-0000-4000-8000-000000000001', 'fe200000-0000-4000-8000-000000000001'),
  ('fe300000-0000-4000-8000-000000000002', 'US Top League', 'us-top-league', 'fe100000-0000-4000-8000-000000000001', 'fe200000-0000-4000-8000-000000000001'),
  ('fe300000-0000-4000-8000-000000000003', 'US Bare League', 'us-bare-league', 'fe100000-0000-4000-8000-000000000001', 'fe200000-0000-4000-8000-000000000001'),
  ('fe300000-0000-4000-8000-000000000004', 'US Solo League', 'us-solo-league', 'fe100000-0000-4000-8000-000000000001', 'fe200000-0000-4000-8000-000000000002');

-- Teams, each with its own Pro plan: Add-on Team (in the Add-on league),
-- Pro Team (in the All-Star league), Off Team (in the Add-on league, forced off),
-- Both Team (its plan has the add-on too, in the All-Star league) and Left Team (no
-- plan, its All-Star league membership inactive).
INSERT INTO public.teams (id, name, created_by) VALUES
  ('fe400000-0000-4000-8000-000000000001', 'US Add-on Team', 'fe100000-0000-4000-8000-000000000001'),
  ('fe400000-0000-4000-8000-000000000002', 'US Pro Team', 'fe100000-0000-4000-8000-000000000001'),
  ('fe400000-0000-4000-8000-000000000003', 'US Off Team', 'fe100000-0000-4000-8000-000000000001'),
  ('fe400000-0000-4000-8000-000000000004', 'US Both Team', 'fe100000-0000-4000-8000-000000000001'),
  ('fe400000-0000-4000-8000-000000000005', 'US Left Team', 'fe100000-0000-4000-8000-000000000001');
INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('fe300000-0000-4000-8000-000000000001', 'fe400000-0000-4000-8000-000000000001', true),
  ('fe300000-0000-4000-8000-000000000002', 'fe400000-0000-4000-8000-000000000002', true),
  ('fe300000-0000-4000-8000-000000000001', 'fe400000-0000-4000-8000-000000000003', true),
  ('fe300000-0000-4000-8000-000000000002', 'fe400000-0000-4000-8000-000000000004', true),
  ('fe300000-0000-4000-8000-000000000002', 'fe400000-0000-4000-8000-000000000005', false);

INSERT INTO public.subscriptions (id, entity_type, team_id, league_id, tier, status, includes_player_pro, player_pro_grace_days) VALUES
  ('fe600000-0000-4000-8000-000000000001', 'team', 'fe400000-0000-4000-8000-000000000001', NULL, 'pro', 'active', false, 30),
  ('fe600000-0000-4000-8000-000000000002', 'team', 'fe400000-0000-4000-8000-000000000002', NULL, 'pro', 'active', false, 30),
  ('fe600000-0000-4000-8000-000000000003', 'team', 'fe400000-0000-4000-8000-000000000003', NULL, 'pro', 'active', false, 30),
  ('fe600000-0000-4000-8000-000000000004', 'team', 'fe400000-0000-4000-8000-000000000004', NULL, 'pro', 'active', true, 30),
  ('fe600000-0000-4000-8000-000000000011', 'league', NULL, 'fe300000-0000-4000-8000-000000000001', 'free', 'active', true, 21),
  ('fe600000-0000-4000-8000-000000000012', 'league', NULL, 'fe300000-0000-4000-8000-000000000002', 'all_star', 'active', false, 30),
  ('fe600000-0000-4000-8000-000000000014', 'league', NULL, 'fe300000-0000-4000-8000-000000000004', 'free', 'active', true, 30);

INSERT INTO public.players (id, team_id, user_id, first_name, last_name, is_active, is_guest_only) VALUES
  ('fe500000-0000-4000-8000-000000000011', 'fe400000-0000-4000-8000-000000000001', 'fe100000-0000-4000-8000-000000000011', 'Add', 'On', true, false);
INSERT INTO public.player_team_memberships (player_id, team_id, is_active) VALUES
  ('fe500000-0000-4000-8000-000000000011', 'fe400000-0000-4000-8000-000000000001', true);

-- 1. The add-on reaches a team through its league, whatever the team's own plan.
SELECT is(pg_temp.feat('team', 'fe400000-0000-4000-8000-000000000001', 'player_pro'), 'true addon US Add-on League',
  'a Pro team in an add-on league has Player Pro from the league''s add-on');
SELECT is((SELECT source_entity_type FROM public.resolve_entity_features('team', ARRAY['fe400000-0000-4000-8000-000000000001'::uuid])
           WHERE feature = 'player_pro'), 'league', 'the source is the league');
SELECT is((SELECT tier::text FROM public.resolve_entity_features('team', ARRAY['fe400000-0000-4000-8000-000000000001'::uuid])
           WHERE feature = 'player_pro'), 'pro', 'the tier is still the team''s own');
SELECT results_eq(
  $$SELECT grace_days, source_type, source_id FROM private.player_pro_covered_users(ARRAY['fe100000-0000-4000-8000-000000000011'::uuid])$$,
  $$VALUES (21::smallint, 'league'::text, 'fe300000-0000-4000-8000-000000000001'::uuid)$$,
  'coverage agrees: the add-on league covers the roster with its grace days');
SELECT is(pg_temp.feat('team', 'fe400000-0000-4000-8000-000000000002', 'player_pro'), 'false none -',
  'an All-Star league covers nobody while the All-Star tier lacks Player Pro');

-- 2. A tier that includes Player Pro reaches the same way.
SELECT ok(public.set_tier_feature('all_star', 'player_pro', true, 'fe100000-0000-4000-8000-000000000001'),
  'the All-Star tier gets Player Pro');
SELECT is(pg_temp.feat('team', 'fe400000-0000-4000-8000-000000000002', 'player_pro'), 'true tier US Top League',
  'a Pro team in an All-Star league has Player Pro from the league''s tier');
SELECT is(pg_temp.feat('team', 'fe400000-0000-4000-8000-000000000004', 'player_pro'), 'true tier US Top League',
  'a covering tier is named before an add-on, even a more specific one');
SELECT is(pg_temp.feat('team', 'fe400000-0000-4000-8000-000000000005', 'player_pro'), 'false none -',
  'an inactive league membership covers nothing');
SELECT results_eq(
  $$SELECT owner_name, tier::text, grace_days, by_tier, by_addon
    FROM public.entity_feature_covering_plans('team', ARRAY['fe400000-0000-4000-8000-000000000004'::uuid], 'player_pro')
    ORDER BY owner_name$$,
  $$VALUES ('US Both Team', 'pro', 30::smallint, false, true), ('US Top League', 'all_star', 30::smallint, true, false)$$,
  'entity_feature_covering_plans lists every covering plan, with its tier and whether the tier or the add-on covers');
SELECT throws_ok(
  $$SELECT * FROM public.entity_feature_covering_plans('player', ARRAY['fe100000-0000-4000-8000-000000000011'::uuid], 'player_pro')$$,
  '22023', NULL, 'a player has no covering plans to list');

-- 3. Leagues and organizations.
SELECT is(pg_temp.feat('league', 'fe300000-0000-4000-8000-000000000001', 'player_pro'), 'true addon US Add-on League',
  'a league''s own add-on covers it');
SELECT is(pg_temp.feat('organization', 'fe200000-0000-4000-8000-000000000002', 'player_pro'), 'true addon US Solo League',
  'a one-league organization is covered by its league''s plan');

-- 4. Overrides still decide first.
SELECT FROM public.set_feature_override('team', 'fe400000-0000-4000-8000-000000000003', 'player_pro', false, NULL, 'fe100000-0000-4000-8000-000000000001');
SELECT is(pg_temp.feat('team', 'fe400000-0000-4000-8000-000000000003', 'player_pro'), 'false override US Off Team',
  'a team force-off turns Player Pro off despite the add-on');

-- 5. Team-level features are unchanged: only the entity's own tier counts.
SELECT is(pg_temp.feat('team', 'fe400000-0000-4000-8000-000000000002', 'opponent_tracking'), 'false none -',
  'an All-Star-only feature stays off for a Pro team in an All-Star league');
SELECT is(pg_temp.feat('team', 'fe400000-0000-4000-8000-000000000002', 'spray_charts'), 'true tier US Pro Team',
  'a Pro feature comes from the team''s own plan');

SELECT * FROM finish();
ROLLBACK;
