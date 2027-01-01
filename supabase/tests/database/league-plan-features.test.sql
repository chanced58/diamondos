BEGIN;
SELECT plan(30);

-- League tools on every paid league plan (20270105000000): a paid league or
-- organization plan adds the features in plan_league_features to whatever its
-- tier includes; a team's own plan and a tournament's Starter don't.

-- One feature of one entity, as resolve_entity_features reports it: "enabled source".
CREATE FUNCTION pg_temp.state(p_type text, p_id uuid, p_feature text DEFAULT 'league_management')
RETURNS text LANGUAGE sql AS $$
  SELECT enabled::text || ' ' || source FROM public.resolve_entity_features(p_type, ARRAY[p_id]) WHERE feature = p_feature
$$;
-- The plan or override owner it names: "type name".
CREATE FUNCTION pg_temp.owner(p_type text, p_id uuid, p_feature text DEFAULT 'league_management')
RETURNS text LANGUAGE sql AS $$
  SELECT source_entity_type || ' ' || source_name
  FROM public.resolve_entity_features(p_type, ARRAY[p_id]) WHERE feature = p_feature
$$;

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('cf100000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'league-plans@example.test',
        'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

-- Organizations 1 to 3 run two leagues on Starter, Pro and All-Star; 4 has one
-- league, whose plan is stored on it; 5 is on a Free record; 6 is past due.
INSERT INTO public.organizations (id, name, created_by)
SELECT ('cf200000-0000-4000-8000-00000000000' || n)::uuid, 'League Plans Org ' || n, 'cf100000-0000-4000-8000-000000000001'
FROM unnest(ARRAY['1','2','3','4','5','6']) AS n;

INSERT INTO public.leagues (id, name, slug, created_by, organization_id)
SELECT ('cf300000-0000-4000-8000-0000000000' || v.org || v.n)::uuid, 'League Plans ' || v.org || v.n,
       'league-plans-' || v.org || v.n, 'cf100000-0000-4000-8000-000000000001',
       ('cf200000-0000-4000-8000-00000000000' || v.org)::uuid
FROM (VALUES ('1','1'), ('1','2'), ('2','1'), ('2','2'), ('3','1'), ('3','2'), ('4','1'),
             ('5','1'), ('5','2'), ('6','1'), ('6','2')) AS v (org, n);

-- Teams 11, 41, 51 and 61 play in their organization's first league with no plan
-- of their own; 21 has its own Starter plan in organization 2's; 91 has its own
-- All-Star plan in no league; 92 was made for a tournament.
INSERT INTO public.teams (id, name, created_by)
SELECT ('cf400000-0000-4000-8000-0000000000' || n)::uuid, 'League Plans Team ' || n, 'cf100000-0000-4000-8000-000000000001'
FROM unnest(ARRAY['11','21','41','51','61','91','92']) AS n;
INSERT INTO public.league_members (league_id, team_id, is_active)
SELECT ('cf300000-0000-4000-8000-0000000000' || org || '1')::uuid,
       ('cf400000-0000-4000-8000-0000000000' || org || '1')::uuid, true
FROM unnest(ARRAY['1','2','4','5','6']) AS org;

INSERT INTO public.seasons (id, team_id, name, start_date, end_date, is_active) VALUES
  ('cf500000-0000-4000-8000-000000000001', 'cf400000-0000-4000-8000-000000000092', 'Cup', '2027-06-01', '2027-08-31', true);
INSERT INTO public.tournaments (id, name, created_by, start_date, end_date, scoring_settings, request_id, request_payload) VALUES
  ('cf600000-0000-4000-8000-000000000001', 'League Plans Cup', 'cf100000-0000-4000-8000-000000000001', '2027-06-10', '2027-06-12',
   '{"lineup":{"allowExpanded":false,"maxBatters":9,"allowMidGameExtension":false,"allowMidGameContraction":false}}'::jsonb,
   'cf600000-0000-4000-8000-000000000001', '{}'::jsonb);
INSERT INTO public.tournament_teams (tournament_id, team_id, season_id, is_tournament_only) VALUES
  ('cf600000-0000-4000-8000-000000000001', 'cf400000-0000-4000-8000-000000000092', 'cf500000-0000-4000-8000-000000000001', true);

-- Plans (inserted after the leagues, so no single-league merge moves them).
INSERT INTO public.subscriptions (entity_type, team_id, league_id, organization_id, tier, status) VALUES
  ('organization', NULL, NULL, 'cf200000-0000-4000-8000-000000000001', 'starter', 'active'),
  ('organization', NULL, NULL, 'cf200000-0000-4000-8000-000000000002', 'pro', 'active'),
  ('organization', NULL, NULL, 'cf200000-0000-4000-8000-000000000003', 'all_star', 'active'),
  ('league', NULL, 'cf300000-0000-4000-8000-000000000041', NULL, 'starter', 'active'),
  ('organization', NULL, NULL, 'cf200000-0000-4000-8000-000000000005', 'free', 'active'),
  ('organization', NULL, NULL, 'cf200000-0000-4000-8000-000000000006', 'pro', 'past_due'),
  ('team', 'cf400000-0000-4000-8000-000000000021', NULL, NULL, 'starter', 'active'),
  ('team', 'cf400000-0000-4000-8000-000000000091', NULL, NULL, 'all_star', 'active');

-- 1. A Starter organization.
SELECT is(pg_temp.state('organization', 'cf200000-0000-4000-8000-000000000001'), 'true league_plan',
  'a Starter organization has the league tools');
SELECT is(pg_temp.state('league', 'cf300000-0000-4000-8000-000000000011'), 'true league_plan', 'so does its league');
SELECT is(pg_temp.state('team', 'cf400000-0000-4000-8000-000000000011'), 'true league_plan',
  'and a team in it with no plan of its own');
SELECT is(pg_temp.owner('team', 'cf400000-0000-4000-8000-000000000011'), 'organization League Plans Org 1',
  'naming the organization');
SELECT is(pg_temp.state('team', 'cf400000-0000-4000-8000-000000000011', 'league_wide_stats'), 'false none',
  'league plans add no league-wide stats');
SELECT is(pg_temp.state('team', 'cf400000-0000-4000-8000-000000000011', 'custom_registration_form'), 'false none',
  'nor the registration form');

-- 2. What a tier includes is still the tier's; what both give is the league plan's.
SELECT is(pg_temp.state('organization', 'cf200000-0000-4000-8000-000000000002', 'custom_registration_form'), 'true tier',
  'a Pro organization gets the registration form from its tier');
SELECT is(pg_temp.state('league', 'cf300000-0000-4000-8000-000000000031'), 'true league_plan',
  'an All-Star league keeps the tools whatever its tier includes');

-- 3. A one-league organization's plan is stored on its league.
SELECT is(pg_temp.state('organization', 'cf200000-0000-4000-8000-000000000004'), 'true league_plan', 'the organization has them');
SELECT is(pg_temp.state('league', 'cf300000-0000-4000-8000-000000000041'), 'true league_plan', 'the league has them');
SELECT is(pg_temp.state('team', 'cf400000-0000-4000-8000-000000000041'), 'true league_plan', 'its team has them');
SELECT is(
  ARRAY[pg_temp.owner('organization', 'cf200000-0000-4000-8000-000000000004'),
        pg_temp.owner('league', 'cf300000-0000-4000-8000-000000000041'),
        pg_temp.owner('team', 'cf400000-0000-4000-8000-000000000041')],
  ARRAY['league League Plans 41', 'league League Plans 41', 'league League Plans 41'],
  'each naming the league');

-- 4. A team's own plan and a tournament's Starter add nothing.
SELECT is(pg_temp.state('team', 'cf400000-0000-4000-8000-000000000021'), 'false none',
  'a team on its own Starter plan does not gain its league''s tools');
SELECT is(pg_temp.state('league', 'cf300000-0000-4000-8000-000000000021'), 'true league_plan', 'though the league has them');
SELECT is(pg_temp.state('team', 'cf400000-0000-4000-8000-000000000091'), 'true tier',
  'a team''s own All-Star plan still includes them');
SELECT is(pg_temp.state('team', 'cf400000-0000-4000-8000-000000000092'), 'false none', 'a tournament team does not get them');

-- 5. No counting paid plan, no tools.
SELECT is(pg_temp.state('organization', 'cf200000-0000-4000-8000-000000000005'), 'false none', 'a Free organization has none');
SELECT is(pg_temp.state('league', 'cf300000-0000-4000-8000-000000000051'), 'false none', 'nor its league');
SELECT is(pg_temp.state('team', 'cf400000-0000-4000-8000-000000000051'), 'false none', 'nor its team');
SELECT is(pg_temp.state('organization', 'cf200000-0000-4000-8000-000000000006'), 'false none', 'a past due plan does not count');
SELECT is(pg_temp.state('league', 'cf300000-0000-4000-8000-000000000061'), 'false none', 'for its league either');

-- 6. An override still beats every plan.
SELECT FROM public.set_feature_override('league', 'cf300000-0000-4000-8000-000000000011', 'league_management', false, NULL,
  'cf100000-0000-4000-8000-000000000001');
SELECT is(pg_temp.state('league', 'cf300000-0000-4000-8000-000000000011'), 'false override', 'a force-off turns them off');
SELECT is(pg_temp.state('team', 'cf400000-0000-4000-8000-000000000011'), 'false inherited_override', 'and for its team');
SELECT is(pg_temp.state('organization', 'cf200000-0000-4000-8000-000000000001'), 'true league_plan', 'but not the organization');

-- 7. The table, readable by the service role only.
SELECT results_eq('SELECT feature FROM public.plan_league_features', $$VALUES ('league_management')$$,
  'league plans add league management and nothing else');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.plan_league_features'::regclass), 'with RLS on');
SELECT is_empty($$SELECT polname FROM pg_policy WHERE polrelid = 'public.plan_league_features'::regclass$$, 'and no policies');
SELECT ok(NOT has_function_privilege('authenticated', 'public.resolve_entity_features(text, uuid[])', 'execute'),
  're-creating the resolver keeps it from signed-in users');
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT * FROM public.plan_league_features', '42501', NULL, 'anonymous visitors cannot read it');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT throws_ok('SELECT * FROM public.plan_league_features', '42501', NULL, 'nor can signed-in users');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
