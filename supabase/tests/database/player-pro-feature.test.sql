BEGIN;
SELECT plan(35);

-- Player Pro on the plan feature resolver (20261221000001): a tier that
-- includes player_pro covers like the add-on, across the whole chain; the
-- override chain decides first (a force-off blocks every source, a force-on
-- covers with no grace); a player-level override decides before everything.
-- A team force-off also ends grace earned through that team, but not grace
-- earned through another team.

-- Source, source name and Pro of one user, as player_pro_status reports them.
CREATE FUNCTION pg_temp.src(p_user uuid) RETURNS text LANGUAGE sql AS $$
  SELECT source FROM public.player_pro_status(ARRAY[p_user])
$$;
CREATE FUNCTION pg_temp.src_name(p_user uuid) RETURNS text LANGUAGE sql AS $$
  SELECT source_name FROM public.player_pro_status(ARRAY[p_user])
$$;
CREATE FUNCTION pg_temp.pro(p_user uuid) RETURNS boolean LANGUAGE sql AS $$
  SELECT is_pro FROM public.player_pro_status(ARRAY[p_user])
$$;
CREATE FUNCTION pg_temp.grace(p_user uuid) RETURNS timestamptz LANGUAGE sql AS $$
  SELECT grace_until FROM public.player_pro_status(ARRAY[p_user])
$$;
-- Sets (true / false) or clears (null) a player_pro override as the test actor.
CREATE FUNCTION pg_temp.force(p_type text, p_id uuid, p_enabled boolean) RETURNS void LANGUAGE sql AS $$
  SELECT FROM public.set_feature_override(p_type, p_id, 'player_pro', p_enabled, NULL, 'fb100000-0000-4000-8000-000000000001')
$$;

-- Users: fb1…01 creates everything and acts as the admin; fb1…11 to fb1…19 are players.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('fb100000-0000-4000-8000-0000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'pro-feature-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM unnest(ARRAY['01','11','12','13','14','15','16','17','18','19']) AS n
ON CONFLICT (id) DO NOTHING;

-- One organization (no plan) with three leagues: Pro (a Pro plan), Add-on (a
-- Free plan with the add-on) and Bare (no plan).
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('fb200000-0000-4000-8000-000000000001', 'PF Org', 'fb100000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('fb300000-0000-4000-8000-000000000001', 'PF Pro League', 'pf-pro-league', 'fb100000-0000-4000-8000-000000000001', 'fb200000-0000-4000-8000-000000000001'),
  ('fb300000-0000-4000-8000-000000000002', 'PF Add-on League', 'pf-add-on-league', 'fb100000-0000-4000-8000-000000000001', 'fb200000-0000-4000-8000-000000000001'),
  ('fb300000-0000-4000-8000-000000000003', 'PF Bare League', 'pf-bare-league', 'fb100000-0000-4000-8000-000000000001', 'fb200000-0000-4000-8000-000000000001');

-- Teams: Pro Team (its own Pro plan, no league), Starter Team (its own Starter
-- plan, in the Pro league), Off Team (in the Add-on league, forced off below),
-- Bare Team (in the Bare league, forced on below through the league), Grace
-- Team (its own Pro plan, 10 grace days, no league) and Add-on Team (its own
-- Free plan with the add-on, 5 grace days, no league).
INSERT INTO public.teams (id, name, created_by) VALUES
  ('fb400000-0000-4000-8000-000000000001', 'PF Pro Team', 'fb100000-0000-4000-8000-000000000001'),
  ('fb400000-0000-4000-8000-000000000002', 'PF Starter Team', 'fb100000-0000-4000-8000-000000000001'),
  ('fb400000-0000-4000-8000-000000000003', 'PF Off Team', 'fb100000-0000-4000-8000-000000000001'),
  ('fb400000-0000-4000-8000-000000000004', 'PF Bare Team', 'fb100000-0000-4000-8000-000000000001'),
  ('fb400000-0000-4000-8000-000000000005', 'PF Grace Team', 'fb100000-0000-4000-8000-000000000001'),
  ('fb400000-0000-4000-8000-000000000006', 'PF Add-on Team', 'fb100000-0000-4000-8000-000000000001');
INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('fb300000-0000-4000-8000-000000000001', 'fb400000-0000-4000-8000-000000000002', true),
  ('fb300000-0000-4000-8000-000000000002', 'fb400000-0000-4000-8000-000000000003', true),
  ('fb300000-0000-4000-8000-000000000003', 'fb400000-0000-4000-8000-000000000004', true);

INSERT INTO public.subscriptions (id, entity_type, team_id, league_id, user_id, tier, status, includes_player_pro, player_pro_grace_days) VALUES
  ('fb600000-0000-4000-8000-000000000001', 'team', 'fb400000-0000-4000-8000-000000000001', NULL, NULL, 'pro', 'active', false, 12),
  ('fb600000-0000-4000-8000-000000000002', 'team', 'fb400000-0000-4000-8000-000000000002', NULL, NULL, 'starter', 'active', false, 30),
  ('fb600000-0000-4000-8000-000000000003', 'league', NULL, 'fb300000-0000-4000-8000-000000000001', NULL, 'pro', 'active', false, 30),
  ('fb600000-0000-4000-8000-000000000004', 'league', NULL, 'fb300000-0000-4000-8000-000000000002', NULL, 'free', 'active', true, 15),
  ('fb600000-0000-4000-8000-000000000005', 'team', 'fb400000-0000-4000-8000-000000000005', NULL, NULL, 'pro', 'active', false, 10),
  ('fb600000-0000-4000-8000-000000000006', 'team', 'fb400000-0000-4000-8000-000000000006', NULL, NULL, 'free', 'active', true, 5),
  ('fb600000-0000-4000-8000-000000000016', 'player', NULL, NULL, 'fb100000-0000-4000-8000-000000000016', 'pro', 'active', false, 30);

-- Players (id fb5…NN belongs to user fb1…NN): 11 on Pro Team, 12 on Starter
-- Team, 13 on Off Team, 14 on Bare Team, 15 on Off Team and Pro Team, 16 and
-- 17 on no team, 18 on Grace Team, 19 on Grace Team and Add-on Team.
INSERT INTO public.players (id, team_id, user_id, first_name, last_name, is_active, is_guest_only) VALUES
  ('fb500000-0000-4000-8000-000000000011', 'fb400000-0000-4000-8000-000000000001', 'fb100000-0000-4000-8000-000000000011', 'Tier', 'Team', true, false),
  ('fb500000-0000-4000-8000-000000000012', 'fb400000-0000-4000-8000-000000000002', 'fb100000-0000-4000-8000-000000000012', 'Tier', 'League', true, false),
  ('fb500000-0000-4000-8000-000000000013', 'fb400000-0000-4000-8000-000000000003', 'fb100000-0000-4000-8000-000000000013', 'Forced', 'Off', true, false),
  ('fb500000-0000-4000-8000-000000000014', 'fb400000-0000-4000-8000-000000000004', 'fb100000-0000-4000-8000-000000000014', 'Forced', 'On', true, false),
  ('fb500000-0000-4000-8000-000000000015', 'fb400000-0000-4000-8000-000000000003', 'fb100000-0000-4000-8000-000000000015', 'Two', 'Teams', true, false),
  ('fb500000-0000-4000-8000-000000000115', 'fb400000-0000-4000-8000-000000000001', 'fb100000-0000-4000-8000-000000000015', 'Two', 'Teams', true, false),
  ('fb500000-0000-4000-8000-000000000018', 'fb400000-0000-4000-8000-000000000005', 'fb100000-0000-4000-8000-000000000018', 'Grace', 'Only', true, false),
  ('fb500000-0000-4000-8000-000000000019', 'fb400000-0000-4000-8000-000000000005', 'fb100000-0000-4000-8000-000000000019', 'Grace', 'Twice', true, false),
  ('fb500000-0000-4000-8000-000000000119', 'fb400000-0000-4000-8000-000000000006', 'fb100000-0000-4000-8000-000000000019', 'Grace', 'Twice', true, false);
INSERT INTO public.player_team_memberships (player_id, team_id, is_active)
SELECT p.id, p.team_id, true
FROM public.players p
WHERE p.id::text LIKE 'fb500000-%';

-- 1. A tier covers only once it includes player_pro (none does at launch).
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000011'), 'none',
  'a Pro plan covers nobody while the Pro tier lacks Player Pro');
SELECT ok(public.set_tier_feature('pro', 'player_pro', true, 'fb100000-0000-4000-8000-000000000001'),
  'the Pro tier gets Player Pro');
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000011'), 'roster', 'a team''s own Pro plan covers its roster');
SELECT is(pg_temp.src_name('fb100000-0000-4000-8000-000000000011'), 'PF Pro Team', 'named after the team');

-- 2. Reach like the add-on: any plan in the chain, even above the team's own.
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000012'), 'roster',
  'a team with its own Starter plan in a Pro league is covered');
SELECT is(pg_temp.src_name('fb100000-0000-4000-8000-000000000012'), 'PF Pro League', 'named after the league');

-- 3. A team force-off blocks every source, the add-on included.
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000013'), 'roster', 'the add-on league covers the team');
SELECT pg_temp.force('team', 'fb400000-0000-4000-8000-000000000003', false);
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000013'), 'none', 'a team force-off blocks the add-on');
SELECT is((SELECT count(*)::int FROM private.player_pro_covered_users(ARRAY['fb100000-0000-4000-8000-000000000013'::uuid])), 0,
  'a forced-off team covers nobody');
SELECT pg_temp.force('league', 'fb300000-0000-4000-8000-000000000002', true);
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000013'), 'none', 'the team force-off outranks a league force-on');

-- 4. A union across teams: one forced-off team doesn't take Pro from another's.
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000015'), 'roster', 'a player on a covered team stays covered');
SELECT is(pg_temp.src_name('fb100000-0000-4000-8000-000000000015'), 'PF Pro Team', 'through the covered team');

-- 5. A league force-on covers a team with no plan, with no grace.
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000014'), 'none', 'a team with no plan is not covered');
SELECT pg_temp.force('league', 'fb300000-0000-4000-8000-000000000003', true);
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000014'), 'roster', 'a league force-on covers its team');
SELECT is(pg_temp.src_name('fb100000-0000-4000-8000-000000000014'), 'PF Bare League', 'named after the overriding league');
SELECT results_eq(
  $$SELECT grace_days, source_type, source_id FROM private.player_pro_covered_users(ARRAY['fb100000-0000-4000-8000-000000000014'::uuid])$$,
  $$VALUES (NULL::smallint, 'override'::text, 'fb300000-0000-4000-8000-000000000003'::uuid)$$,
  'override coverage carries no grace days');

-- 6. The stamp: tier coverage earns the plan's grace; override coverage none.
SELECT private.stamp_player_pro_coverage();
SELECT is((SELECT covered_until FROM public.player_pro_coverage WHERE user_id = 'fb100000-0000-4000-8000-000000000011'),
  now() + interval '12 days', 'tier coverage stamps the plan''s grace days');
SELECT is((SELECT count(*)::int FROM public.player_pro_coverage WHERE user_id = 'fb100000-0000-4000-8000-000000000014'), 0,
  'override coverage is never stamped');
SELECT pg_temp.force('league', 'fb300000-0000-4000-8000-000000000003', NULL);
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000014'), 'none', 'clearing a force-on ends Pro at once');

-- 7. A player override decides first, either way.
SELECT pg_temp.force('player', 'fb100000-0000-4000-8000-000000000016', false);
SELECT is(pg_temp.pro('fb100000-0000-4000-8000-000000000016'), false, 'a player force-off beats their own subscription');
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000016'), 'override', 'reported as an override');
SELECT ok(NOT public.is_player_pro('fb100000-0000-4000-8000-000000000016'), 'is_player_pro agrees');
SELECT pg_temp.force('player', 'fb100000-0000-4000-8000-000000000017', true);
SELECT is(pg_temp.pro('fb100000-0000-4000-8000-000000000017'), true, 'a player force-on gives Pro with nothing else');
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000017'), 'override', 'reported as an override');
SELECT pg_temp.force('player', 'fb100000-0000-4000-8000-000000000011', false);
SELECT is(pg_temp.pro('fb100000-0000-4000-8000-000000000011'), false, 'a player force-off beats roster coverage and grace');

-- 8. A team force-off ends grace earned through that team at once; grace
-- earned through another team survives. Grace Team covers 18 and 19 (the Pro
-- tier, 10 days); Add-on Team covers 19 too (the add-on, 5 days).
SELECT private.stamp_player_pro_coverage();
SELECT results_eq(
  $$SELECT team_id, covered_until FROM public.player_pro_coverage_sources
    WHERE user_id = 'fb100000-0000-4000-8000-000000000019' ORDER BY team_id$$,
  $$VALUES ('fb400000-0000-4000-8000-000000000005'::uuid, now() + interval '10 days'),
           ('fb400000-0000-4000-8000-000000000006'::uuid, now() + interval '5 days')$$,
  'the stamp records the grace each team earned');
SELECT pg_temp.force('team', 'fb400000-0000-4000-8000-000000000005', false);
SELECT is(pg_temp.pro('fb100000-0000-4000-8000-000000000018'), false,
  'a team force-off after the stamp ends Pro at once, grace earned through the team included');
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000018'), 'none', 'reported as none, not grace');
SELECT is((SELECT covered_until FROM public.player_pro_coverage WHERE user_id = 'fb100000-0000-4000-8000-000000000018'),
  now() + interval '10 days', 'the per-user stamp itself is unchanged');
UPDATE public.player_team_memberships SET is_active = false
WHERE player_id = 'fb500000-0000-4000-8000-000000000119';
SELECT is(pg_temp.src('fb100000-0000-4000-8000-000000000019'), 'grace',
  'grace earned through another team survives the force-off');
SELECT is(pg_temp.grace('fb100000-0000-4000-8000-000000000019'), now() + interval '5 days',
  'until that team''s grace, not the forced-off team''s');
SELECT pg_temp.force('team', 'fb400000-0000-4000-8000-000000000005', NULL);
UPDATE public.player_team_memberships SET is_active = false
WHERE player_id = 'fb500000-0000-4000-8000-000000000018';
SELECT is(pg_temp.grace('fb100000-0000-4000-8000-000000000018'), now() + interval '10 days',
  'clearing the force-off lets the team''s grace count again');

-- 9. Access.
SELECT ok(NOT has_function_privilege('authenticated', 'private.player_pro_covered_users(uuid[])', 'execute'),
  'signed-in users cannot read coverage');
SELECT ok(NOT has_table_privilege('authenticated', 'public.player_pro_coverage_sources', 'select'),
  'signed-in users cannot read grace per team');
SELECT ok(NOT has_function_privilege('authenticated', 'private.player_pro_forced_off_teams(uuid[])', 'execute'),
  'signed-in users cannot read forced-off teams');

SELECT * FROM finish();
ROLLBACK;
