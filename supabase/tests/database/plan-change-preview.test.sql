BEGIN;
SELECT plan(52);

-- Previewing a plan change and counting the teams a bill covers (20261231200000).

-- Every subscription record and Player Pro grace stamp, as one hash.
CREATE FUNCTION pg_temp.subscriptions_hash() RETURNS text LANGUAGE sql AS $$
  SELECT md5(string_agg(s::text, '' ORDER BY s.id))
         || (SELECT coalesce(md5(string_agg(g::text, '' ORDER BY g.user_id)), '') FROM public.player_pro_coverage g)
         || (SELECT coalesce(md5(string_agg(c::text, '' ORDER BY c.user_id, c.team_id)), '') FROM public.player_pro_coverage_sources c)
  FROM public.subscriptions s
$$;

-- Runs one preview and keeps its answer, with the records' hash on both sides of it.
CREATE TEMP TABLE previews (label text PRIMARY KEY, result jsonb, hash_before text, hash_after text);
CREATE FUNCTION pg_temp.preview(p_label text, p_type text, p_id uuid, p_tier public.subscription_tier, p_player_pro boolean)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_before text := pg_temp.subscriptions_hash();
  v_result jsonb;
BEGIN
  v_result := public.preview_plan_change(p_type, p_id, p_tier, p_player_pro);
  INSERT INTO previews VALUES (p_label, v_result, v_before, pg_temp.subscriptions_hash());
END $$;
CREATE FUNCTION pg_temp.answer(p_label text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT result FROM previews WHERE label = p_label
$$;
CREATE FUNCTION pg_temp.change(p_label text, p_id uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT c FROM previews p, jsonb_array_elements(p.result->'changes') c
  WHERE p.label = p_label AND c->>'entity_id' = p_id::text
$$;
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
SELECT ('bd100000-0000-4000-8000-0000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'plan-preview-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM unnest(ARRAY['01','02','03','11','12','13','14','15','16']) AS n
ON CONFLICT (id) DO NOTHING;

-- Multi Org is on All-Star with leagues A and B; Solo League is on All-Star in its own
-- automatic organization; Empty Org has no leagues.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('bd200000-0000-4000-8000-000000000001', 'Preview Multi Org', 'bd100000-0000-4000-8000-000000000001'),
  ('bd200000-0000-4000-8000-000000000002', 'Preview Empty Org', 'bd100000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('bd300000-0000-4000-8000-000000000001', 'Preview A', 'preview-a', 'bd100000-0000-4000-8000-000000000001', 'bd200000-0000-4000-8000-000000000001'),
  ('bd300000-0000-4000-8000-000000000002', 'Preview B', 'preview-b', 'bd100000-0000-4000-8000-000000000001', 'bd200000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by) VALUES
  ('bd300000-0000-4000-8000-000000000003', 'Preview Solo', 'preview-solo', 'bd100000-0000-4000-8000-000000000001');
CREATE TEMP TABLE solo_org AS
  SELECT organization_id AS id FROM public.leagues WHERE id = 'bd300000-0000-4000-8000-000000000003';

-- Team 3 has its own Free record; team 5 is an inactive member of league A.
INSERT INTO public.teams (id, name, created_by) VALUES
  ('bd400000-0000-4000-8000-000000000001', 'Preview Team A', 'bd100000-0000-4000-8000-000000000001'),
  ('bd400000-0000-4000-8000-000000000002', 'Preview Team B', 'bd100000-0000-4000-8000-000000000001'),
  ('bd400000-0000-4000-8000-000000000003', 'Preview Team Own Free', 'bd100000-0000-4000-8000-000000000001'),
  ('bd400000-0000-4000-8000-000000000004', 'Preview Team Solo', 'bd100000-0000-4000-8000-000000000001'),
  ('bd400000-0000-4000-8000-000000000005', 'Preview Team Left', 'bd100000-0000-4000-8000-000000000001'),
  ('bd400000-0000-4000-8000-000000000006', 'Preview Team Own Pro', 'bd100000-0000-4000-8000-000000000001'),
  ('bd400000-0000-4000-8000-000000000007', 'Preview Team Both', 'bd100000-0000-4000-8000-000000000001');
INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('bd300000-0000-4000-8000-000000000001', 'bd400000-0000-4000-8000-000000000001', true),
  ('bd300000-0000-4000-8000-000000000002', 'bd400000-0000-4000-8000-000000000002', true),
  ('bd300000-0000-4000-8000-000000000001', 'bd400000-0000-4000-8000-000000000003', true),
  ('bd300000-0000-4000-8000-000000000003', 'bd400000-0000-4000-8000-000000000004', true),
  ('bd300000-0000-4000-8000-000000000001', 'bd400000-0000-4000-8000-000000000005', false);
INSERT INTO public.subscriptions (entity_type, team_id, league_id, organization_id, tier, status) VALUES
  ('organization', NULL, NULL, 'bd200000-0000-4000-8000-000000000001', 'all_star', 'active'),
  ('league', NULL, 'bd300000-0000-4000-8000-000000000003', NULL, 'all_star', 'active'),
  ('team', 'bd400000-0000-4000-8000-000000000003', NULL, NULL, 'free', 'active');

-- 1. An organization going down a tier takes its leagues and covered teams along.
SELECT pg_temp.preview('multi pro', 'organization', 'bd200000-0000-4000-8000-000000000001', 'pro', false);
SELECT is(pg_temp.answer('multi pro')->'refusal', 'null'::jsonb, 'an allowed change has no refusal');
SELECT results_eq(
  $$SELECT c->>'entity_type', c->>'name', c->>'tier_before', c->>'tier_after'
    FROM jsonb_array_elements(pg_temp.answer('multi pro')->'changes') WITH ORDINALITY AS x (c, n) ORDER BY n$$,
  $$VALUES ('organization', 'Preview Multi Org', 'all_star', 'pro'),
           ('league', 'Preview A', 'all_star', 'pro'), ('league', 'Preview B', 'all_star', 'pro'),
           ('team', 'Preview Team A', 'all_star', 'pro'), ('team', 'Preview Team B', 'all_star', 'pro')$$,
  'the organization, its leagues and their covered teams change, in that order');
SELECT is(
  (SELECT count(*)::int FROM jsonb_array_elements(pg_temp.answer('multi pro')->'changes') c
   WHERE c->'lost' = '["opponent_tracking", "league_wide_stats", "ai_practice", "custom_branding", "league_management"]'::jsonb),
  5, 'each loses exactly the five All-Star features');
SELECT is(
  (SELECT count(*)::int FROM jsonb_array_elements(pg_temp.answer('multi pro')->'changes') c WHERE c->'gained' = '[]'::jsonb),
  5, 'and gains nothing');
SELECT is(pg_temp.change('multi pro', 'bd400000-0000-4000-8000-000000000003'), NULL::jsonb,
  'a team with its own record is not affected');
SELECT is(pg_temp.change('multi pro', 'bd400000-0000-4000-8000-000000000005'), NULL::jsonb,
  'an inactive member team is not affected');
SELECT is(pg_temp.answer('multi pro')->'kept', '[]'::jsonb, 'nothing is kept without an override');

-- 2. A one-league organization's plan is its league's.
SELECT pg_temp.preview('solo free', 'organization', (SELECT id FROM solo_org), 'free', false);
SELECT is(pg_temp.change('solo free', 'bd300000-0000-4000-8000-000000000003')->>'tier_after', 'free',
  'ending a one-league organization''s plan ends its league''s');
SELECT ok(pg_temp.change('solo free', 'bd300000-0000-4000-8000-000000000003')->'lost' ? 'league_management',
  'the solo league loses league management');
SELECT ok(pg_temp.change('solo free', 'bd300000-0000-4000-8000-000000000003')->'lost' ? 'parent_access',
  'and parent access, which Free does not include');
SELECT is(pg_temp.change('solo free', (SELECT id FROM solo_org))->>'tier_after', 'free',
  'the organization itself changes too');

-- 3. An override keeps a feature the new tier lacks.
INSERT INTO public.feature_overrides (entity_type, entity_id, feature, enabled) VALUES
  ('organization', 'bd200000-0000-4000-8000-000000000001', 'custom_branding', true);
SELECT pg_temp.preview('multi override', 'organization', 'bd200000-0000-4000-8000-000000000001', 'pro', false);
SELECT is(
  pg_temp.change('multi override', 'bd200000-0000-4000-8000-000000000001')->'lost',
  '["opponent_tracking", "league_wide_stats", "ai_practice", "league_management"]'::jsonb,
  'an overridden feature is not lost');
SELECT is(pg_temp.answer('multi override')->'kept', '["custom_branding"]'::jsonb, 'it is listed as kept');
SELECT pg_temp.preview('team inherits override', 'team', 'bd400000-0000-4000-8000-000000000001', 'pro', false);
SELECT is(pg_temp.answer('team inherits override')->'kept', '["custom_branding"]'::jsonb,
  'a team keeps a feature its organization''s override gives it');
DELETE FROM public.feature_overrides WHERE entity_id = 'bd200000-0000-4000-8000-000000000001';

-- A one-league organization's plan is its league's, so the league's overrides
-- count too, except on the registration form, which follows the organization.
INSERT INTO public.feature_overrides (entity_type, entity_id, feature, enabled) VALUES
  ('league', 'bd300000-0000-4000-8000-000000000003', 'custom_branding', true),
  ('league', 'bd300000-0000-4000-8000-000000000003', 'custom_registration_form', true);
INSERT INTO public.feature_overrides (entity_type, entity_id, feature, enabled)
SELECT 'organization', id, 'ai_practice', true FROM solo_org;
SELECT pg_temp.preview('solo override', 'organization', (SELECT id FROM solo_org), 'pro', false);
SELECT is(pg_temp.answer('solo override')->'kept', '["ai_practice", "custom_branding"]'::jsonb,
  'the organization''s and its only league''s overrides are both kept, each once');
SELECT results_eq(
  $$SELECT c->>'entity_type', c->'lost'
    FROM jsonb_array_elements(pg_temp.answer('solo override')->'changes') WITH ORDINALITY AS x (c, n) ORDER BY n$$,
  $$VALUES ('organization', '["opponent_tracking", "league_wide_stats", "custom_branding", "league_management"]'::jsonb),
           ('league', '["opponent_tracking", "league_wide_stats", "league_management"]'::jsonb),
           ('team', '["opponent_tracking", "league_wide_stats", "league_management"]'::jsonb)$$,
  'the league and its team don''t lose the overridden feature; the organization''s own row reads as it resolves');
DELETE FROM public.feature_overrides
WHERE entity_id = 'bd300000-0000-4000-8000-000000000003' OR entity_id = (SELECT id FROM solo_org);

-- A league's own plan reaches the league and its active teams only.
UPDATE public.subscriptions SET tier = 'pro' WHERE organization_id = 'bd200000-0000-4000-8000-000000000001';
SELECT pg_temp.preview('league raised', 'league', 'bd300000-0000-4000-8000-000000000001', 'all_star', false);
SELECT results_eq(
  $$SELECT c->>'entity_type', c->>'name', c->>'tier_before', c->>'tier_after', c->'gained', c->'lost'
    FROM jsonb_array_elements(pg_temp.answer('league raised')->'changes') WITH ORDINALITY AS x (c, n) ORDER BY n$$,
  $$SELECT v.entity_type, v.name, 'pro', 'all_star',
           '["opponent_tracking", "league_wide_stats", "ai_practice", "custom_branding", "league_management"]'::jsonb, '[]'::jsonb
    FROM (VALUES ('league', 'Preview A'), ('team', 'Preview Team A')) AS v (entity_type, name)$$,
  'raising a league changes it and its covered team, nothing else');
UPDATE public.subscriptions SET tier = 'all_star' WHERE organization_id = 'bd200000-0000-4000-8000-000000000001';

-- 4. Dropping the Player Pro add-on. Player 3 has no account.
INSERT INTO public.players (id, team_id, user_id, first_name, last_name) VALUES
  ('bd500000-0000-4000-8000-000000000001', 'bd400000-0000-4000-8000-000000000001', 'bd100000-0000-4000-8000-000000000002', 'Preview', 'One'),
  ('bd500000-0000-4000-8000-000000000002', 'bd400000-0000-4000-8000-000000000002', 'bd100000-0000-4000-8000-000000000003', 'Preview', 'Two'),
  ('bd500000-0000-4000-8000-000000000003', 'bd400000-0000-4000-8000-000000000002', NULL, 'Preview', 'Three');
INSERT INTO public.player_team_memberships (player_id, team_id, is_active) VALUES
  ('bd500000-0000-4000-8000-000000000001', 'bd400000-0000-4000-8000-000000000001', true),
  ('bd500000-0000-4000-8000-000000000002', 'bd400000-0000-4000-8000-000000000002', true),
  ('bd500000-0000-4000-8000-000000000003', 'bd400000-0000-4000-8000-000000000002', true);
UPDATE public.subscriptions SET includes_player_pro = true
WHERE organization_id = 'bd200000-0000-4000-8000-000000000001';
SELECT pg_temp.preview('drop add-on', 'organization', 'bd200000-0000-4000-8000-000000000001', 'all_star', false);
SELECT is(pg_temp.answer('drop add-on')->'players_before', '2'::jsonb, 'two linked players are covered now');
SELECT is(pg_temp.answer('drop add-on')->'players_after', '0'::jsonb, 'none are after the add-on goes');
SELECT is(pg_temp.answer('drop add-on')->'players_losing', '2'::jsonb, 'both lose Player Pro');
SELECT results_eq(
  $$SELECT DISTINCT c->>'tier_before' = c->>'tier_after', c->'gained', c->'lost'
    FROM jsonb_array_elements(pg_temp.answer('drop add-on')->'changes') c$$,
  $$VALUES (true, '[]'::jsonb, '["player_pro"]'::jsonb)$$,
  'dropping the add-on alone changes no tier and loses only Player Pro');
SELECT pg_temp.preview('keep add-on', 'organization', 'bd200000-0000-4000-8000-000000000001', 'pro', true);
SELECT is(pg_temp.answer('keep add-on')->'players_losing', '0'::jsonb, 'keeping the add-on loses nobody');

-- Who really loses it. Teams 11 to 16 each pay for the add-on themselves and
-- roster one player: 11 has nothing else, 12 also plays for team 21, which
-- pays for it too, 13 has their own subscription, 14 and 15 have a player
-- override on and off, and 16 has grace to run.
INSERT INTO public.teams (id, name, created_by)
SELECT ('bd400000-0000-4000-8000-0000000000' || n)::uuid, 'Preview All-Star Team ' || n, 'bd100000-0000-4000-8000-000000000001'
FROM unnest(ARRAY['11','12','13','14','15','16','21']) AS n;
INSERT INTO public.subscriptions (entity_type, team_id, tier, status, includes_player_pro)
SELECT 'team', ('bd400000-0000-4000-8000-0000000000' || n)::uuid, 'all_star', 'active', true
FROM unnest(ARRAY['11','12','13','14','15','16','21']) AS n;
INSERT INTO public.players (id, team_id, user_id, first_name, last_name)
SELECT ('bd500000-0000-4000-8000-0000000000' || team)::uuid, ('bd400000-0000-4000-8000-0000000000' || team)::uuid,
       ('bd100000-0000-4000-8000-0000000000' || account)::uuid, 'Preview', team
FROM (VALUES ('11','11'), ('12','12'), ('21','12'), ('13','13'), ('14','14'), ('15','15'), ('16','16')) AS v (team, account);
INSERT INTO public.player_team_memberships (player_id, team_id, is_active)
SELECT p.id, p.team_id, true
FROM public.players p
WHERE p.id >= 'bd500000-0000-4000-8000-000000000011' AND p.id <= 'bd500000-0000-4000-8000-000000000021';
INSERT INTO public.subscriptions (entity_type, user_id, tier, status) VALUES
  ('player', 'bd100000-0000-4000-8000-000000000013', 'all_star', 'active');
INSERT INTO public.feature_overrides (entity_type, entity_id, feature, enabled) VALUES
  ('player', 'bd100000-0000-4000-8000-000000000014', 'player_pro', true),
  ('player', 'bd100000-0000-4000-8000-000000000015', 'player_pro', false);
INSERT INTO public.player_pro_coverage (user_id, covered_until) VALUES
  ('bd100000-0000-4000-8000-000000000016', now() + interval '30 days');
SELECT pg_temp.preview('players ' || n, 'team', ('bd400000-0000-4000-8000-0000000000' || n)::uuid, 'all_star', false)
FROM unnest(ARRAY['11','12','13','14','15','16']) AS n;
SELECT is(
  (SELECT count(*)::int FROM previews
   WHERE label LIKE 'players %' AND result->'players_before' = '1' AND result->'players_after' = '0'),
  6, 'each team covers its player before and not after');
SELECT is(pg_temp.answer('players 11')->'players_losing', '1'::jsonb, 'a player with nothing else loses Player Pro');
SELECT is(pg_temp.answer('players 12')->'players_losing', '0'::jsonb, 'one another team covers does not');
SELECT is(pg_temp.answer('players 13')->'players_losing', '0'::jsonb, 'nor one with their own subscription');
SELECT is(pg_temp.answer('players 14')->'players_losing', '0'::jsonb, 'nor one with an override on');
SELECT is(pg_temp.answer('players 15')->'players_losing', '0'::jsonb, 'nor one whose override already has it off');
SELECT is(pg_temp.answer('players 16')->'players_losing', '1'::jsonb, 'one left with only grace does');

-- 5. A team giving up its own lower plan falls back to its league's.
INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('bd300000-0000-4000-8000-000000000001', 'bd400000-0000-4000-8000-000000000006', true);
INSERT INTO public.subscriptions (entity_type, team_id, tier, status) VALUES
  ('team', 'bd400000-0000-4000-8000-000000000006', 'pro', 'active');
SELECT pg_temp.preview('team free', 'team', 'bd400000-0000-4000-8000-000000000006', 'free', false);
SELECT is(pg_temp.change('team free', 'bd400000-0000-4000-8000-000000000006')->>'tier_after', 'all_star',
  'the team reads its league''s tier');
SELECT ok(pg_temp.change('team free', 'bd400000-0000-4000-8000-000000000006')->'gained' ? 'custom_branding',
  'it gains the league plan''s features');
SELECT is(pg_temp.change('team free', 'bd400000-0000-4000-8000-000000000006')->'lost', '[]'::jsonb, 'and loses nothing');

-- 6. A change the plan rules refuse says why and lists nothing.
SELECT public.set_subscription_plan('league', 'bd300000-0000-4000-8000-000000000002', 'all_star', 'active');
SELECT pg_temp.preview('multi free', 'organization', 'bd200000-0000-4000-8000-000000000001', 'free', false);
SELECT is(pg_temp.answer('multi free')->'refusal', '{"hint": "leagues_have_paid_plans", "detail": "Preview B"}'::jsonb,
  'the refusal names the league with its own paid plan');
SELECT is(pg_temp.answer('multi free')->'changes', '[]'::jsonb, 'a refused change changes nothing');
SELECT is(pg_temp.answer('multi free')->'kept', '[]'::jsonb, 'and keeps nothing');
SELECT is(
  (SELECT (r->>'players_before') || '/' || (r->>'players_after') || '/' || (r->>'players_losing')
   FROM pg_temp.answer('multi free') r),
  '2/2/0', 'no player loses anything');

-- 7. Bad calls and access.
SELECT throws_ok(
  $$SELECT public.preview_plan_change('organization', 'bd200000-0000-4000-8000-0000000000ff', 'all_star', false)$$,
  'P0001', 'Not found.', 'an unknown entity is an error');
SELECT is(
  pg_temp.error_hint($$SELECT public.preview_plan_change('team', 'bd400000-0000-4000-8000-0000000000ff', 'all_star', false)$$),
  'plan_entity_not_found', 'with the plan writer''s hint');
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$SELECT public.preview_plan_change('organization', 'bd200000-0000-4000-8000-000000000001', 'pro', false)$$,
  '42501', NULL, 'signed-in users cannot preview a plan change');
SELECT throws_ok(
  $$SELECT * FROM public.billable_teams('bd200000-0000-4000-8000-000000000001')$$,
  '42501', NULL, 'signed-in users cannot list billable teams');
RESET ROLE;
SELECT ok(
  has_function_privilege('service_role', 'public.preview_plan_change(text, uuid, public.subscription_tier, boolean)', 'execute')
  AND has_function_privilege('service_role', 'public.billable_teams(uuid)', 'execute'),
  'the service role can execute both');

-- 8. Billable teams. League B is still on its own All-Star plan.
INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('bd300000-0000-4000-8000-000000000001', 'bd400000-0000-4000-8000-000000000007', true),
  ('bd300000-0000-4000-8000-000000000002', 'bd400000-0000-4000-8000-000000000007', true);
SELECT results_eq(
  $$SELECT team_name, league_name, counted, reason FROM public.billable_teams('bd200000-0000-4000-8000-000000000001')$$,
  $$VALUES ('Preview Team A', 'Preview A', true, NULL),
           ('Preview Team Both', 'Preview A', true, NULL),
           ('Preview Team Own Free', 'Preview A', false, 'own_plan'),
           ('Preview Team Own Pro', 'Preview A', false, 'own_plan'),
           ('Preview Team B', 'Preview B', false, 'league_plan')$$,
  'each active team once, under a league the bill covers, with the reason it is not counted');
UPDATE public.subscriptions SET status = 'past_due'
WHERE league_id = 'bd300000-0000-4000-8000-000000000002';
SELECT is(
  (SELECT reason FROM public.billable_teams('bd200000-0000-4000-8000-000000000001')
   WHERE team_id = 'bd400000-0000-4000-8000-000000000002'),
  NULL, 'a league plan that does not count leaves its teams on the organization''s bill');
SELECT is(
  (SELECT count(*)::int FROM public.billable_teams('bd200000-0000-4000-8000-000000000001')
   WHERE team_id = 'bd400000-0000-4000-8000-000000000007'),
  1, 'a team in two of the leagues appears once');
SELECT results_eq(
  $$SELECT team_id, league_id, counted, reason FROM public.billable_teams((SELECT id FROM solo_org))$$,
  $$VALUES ('bd400000-0000-4000-8000-000000000004'::uuid, 'bd300000-0000-4000-8000-000000000003'::uuid, true, NULL::text)$$,
  'a one-league organization''s teams are counted, though its plan is stored on the league');
SELECT is_empty($$SELECT * FROM public.billable_teams('bd200000-0000-4000-8000-000000000002')$$,
  'an organization with no leagues has no billable teams');

-- 9. A preview says what the real change then does.
SELECT pg_temp.preview('before the real change', 'organization', 'bd200000-0000-4000-8000-000000000001', 'free', false);
SELECT ok(jsonb_array_length(pg_temp.answer('before the real change')->'changes') > 0, 'the change is allowed now');
CREATE TEMP TABLE features_before AS
  SELECT c->>'entity_type' AS entity_type, (c->>'entity_id')::uuid AS entity_id, f.feature
  FROM jsonb_array_elements(pg_temp.answer('before the real change')->'changes') c,
       public.resolve_entity_features(c->>'entity_type', ARRAY[(c->>'entity_id')::uuid]) f
  WHERE f.enabled;
SELECT public.set_subscription_plan('organization', 'bd200000-0000-4000-8000-000000000001', 'free', 'cancelled');
SELECT is_empty(
  $$SELECT c->>'name'
    FROM jsonb_array_elements(pg_temp.answer('before the real change')->'changes') c
    CROSS JOIN LATERAL private.entity_plan_tier(c->>'entity_type', (c->>'entity_id')::uuid) t
    WHERE t.tier::text <> c->>'tier_after'$$,
  'every entity has the tier the preview gave');
SELECT set_eq(
  $$SELECT c->>'entity_id', l.feature
    FROM jsonb_array_elements(pg_temp.answer('before the real change')->'changes') c,
         jsonb_array_elements_text(c->'lost') AS l (feature)$$,
  $$SELECT b.entity_id::text, b.feature
    FROM features_before b
    WHERE NOT EXISTS (
      SELECT 1 FROM public.resolve_entity_features(b.entity_type, ARRAY[b.entity_id]) f
      WHERE f.feature = b.feature AND f.enabled)$$,
  'and lost exactly the features the preview listed');

-- 10. A league can't be made paid in an organization that no longer is.
SELECT pg_temp.preview('league all-star', 'league', 'bd300000-0000-4000-8000-000000000001', 'all_star', false);
SELECT is(pg_temp.answer('league all-star')->'refusal', '{"hint": "organization_plan_required", "detail": null}'::jsonb,
  'the organization has to be paid first, a refusal with no detail');

-- 11. Nothing a preview does is kept.
SELECT is((SELECT count(*)::int FROM previews), 18, 'eighteen previews ran');
SELECT is_empty($$SELECT label FROM previews WHERE hash_before IS DISTINCT FROM hash_after$$,
  'no preview changes a subscription record or a grace stamp');

SELECT * FROM finish();
ROLLBACK;
