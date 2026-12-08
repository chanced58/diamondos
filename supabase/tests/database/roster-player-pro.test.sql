BEGIN;
SELECT plan(39);

-- Roster Player Pro (20261215000000): a team, league or organization plan with
-- includes_player_pro gives every active rostered player with an account
-- Player Pro; the hourly stamp keeps it for the plan's grace days afterwards.

-- Source, source name and grace end of one user, as player_pro_status reports them.
CREATE FUNCTION pg_temp.src(p_user uuid) RETURNS text LANGUAGE sql AS $$
  SELECT source FROM public.player_pro_status(ARRAY[p_user])
$$;
CREATE FUNCTION pg_temp.src_name(p_user uuid) RETURNS text LANGUAGE sql AS $$
  SELECT source_name FROM public.player_pro_status(ARRAY[p_user])
$$;
CREATE FUNCTION pg_temp.grace(p_user uuid) RETURNS timestamptz LANGUAGE sql AS $$
  SELECT grace_until FROM public.player_pro_status(ARRAY[p_user])
$$;

-- Users: e1…01 creates everything; e1…11 to e1…20 are players.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('e1000000-0000-4000-8000-0000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'roster-pro-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM unnest(ARRAY['01','11','12','13','14','15','16','17','18','19','20']) AS n
ON CONFLICT (id) DO NOTHING;

-- Organization with one league L; T1 is an active member, T2 an inactive one,
-- T3 belongs to no league.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('e2000000-0000-4000-8000-000000000001', 'Coverage Org', 'e1000000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('e3000000-0000-4000-8000-000000000001', 'Coverage League', 'coverage-league', 'e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001');
INSERT INTO public.teams (id, name, created_by) VALUES
  ('e4000000-0000-4000-8000-000000000001', 'Coverage T1', 'e1000000-0000-4000-8000-000000000001'),
  ('e4000000-0000-4000-8000-000000000002', 'Coverage T2', 'e1000000-0000-4000-8000-000000000001'),
  ('e4000000-0000-4000-8000-000000000003', 'Coverage T3', 'e1000000-0000-4000-8000-000000000001');
INSERT INTO public.league_members (league_id, team_id, is_active) VALUES
  ('e3000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000001', true),
  ('e3000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000002', false);

-- Players (id e5…NN belongs to user e1…NN unless noted).
INSERT INTO public.players (id, team_id, user_id, first_name, last_name, is_active, is_guest_only) VALUES
  ('e5000000-0000-4000-8000-000000000011', 'e4000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000011', 'Team', 'Covered', true, false),
  ('e5000000-0000-4000-8000-000000000012', 'e4000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000012', 'League', 'Covered', true, false),
  ('e5000000-0000-4000-8000-000000000013', 'e4000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000013', 'Inactive', 'Member', true, false),
  ('e5000000-0000-4000-8000-000000000014', 'e4000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000014', 'Left', 'Team', true, false),
  ('e5000000-0000-4000-8000-000000000015', 'e4000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000015', 'Deactivated', 'Player', false, false),
  ('e5000000-0000-4000-8000-000000000016', 'e4000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000016', 'Guest', 'Only', true, true),
  ('e5000000-0000-4000-8000-000000000017', 'e4000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000017', 'Pays', 'Themself', true, false),
  ('e5000000-0000-4000-8000-000000000018', 'e4000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000018', 'Two', 'Teams', true, false),
  ('e5000000-0000-4000-8000-000000000019', 'e4000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000019', 'Two', 'Grace', true, false),
  ('e5000000-0000-4000-8000-000000000020', 'e4000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000020', 'Zero', 'Grace', true, false),
  ('e5000000-0000-4000-8000-000000000099', 'e4000000-0000-4000-8000-000000000003', NULL, 'No', 'Account', true, false);
-- Second roster spots: user 18 on T3 too, user 19 on T3 too (one player record each, as a transfer would leave).
INSERT INTO public.players (id, team_id, user_id, first_name, last_name) VALUES
  ('e5000000-0000-4000-8000-000000000118', 'e4000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000018', 'Two', 'Teams'),
  ('e5000000-0000-4000-8000-000000000119', 'e4000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000019', 'Two', 'Grace');
INSERT INTO public.player_team_memberships (player_id, team_id, is_active)
SELECT p.id, p.team_id, p.id NOT IN ('e5000000-0000-4000-8000-000000000014', 'e5000000-0000-4000-8000-000000000020')
FROM public.players p
WHERE p.id::text LIKE 'e5000000-%';

-- 1. A team plan that includes Player Pro covers its active roster.
INSERT INTO public.subscriptions (id, entity_type, team_id, tier, status, includes_player_pro, player_pro_grace_days) VALUES
  ('e6000000-0000-4000-8000-000000000003', 'team', 'e4000000-0000-4000-8000-000000000003', 'free', 'active', true, 10);
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000011'), 'roster', 'a team plan covers its rostered player');
SELECT is(pg_temp.src_name('e1000000-0000-4000-8000-000000000011'), 'Coverage T3', 'the source is named');
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000014'), 'none', 'an inactive roster spot is not covered');
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000015'), 'none', 'a deactivated player record is not covered');
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000016'), 'none', 'a guest-only player is not covered');
SELECT results_eq(
  $$SELECT DISTINCT user_id FROM private.player_pro_covered_users()
    WHERE source_id = 'e4000000-0000-4000-8000-000000000003' ORDER BY user_id$$,
  $$VALUES ('e1000000-0000-4000-8000-000000000011'::uuid), ('e1000000-0000-4000-8000-000000000017'::uuid),
           ('e1000000-0000-4000-8000-000000000018'::uuid), ('e1000000-0000-4000-8000-000000000019'::uuid)$$,
  'only active, non-guest players with an account are covered');

-- 2. A player's own subscription wins; when it ends, the roster covers them.
INSERT INTO public.subscriptions (id, entity_type, user_id, tier, status) VALUES
  ('e6000000-0000-4000-8000-000000000017', 'player', 'e1000000-0000-4000-8000-000000000017', 'pro', 'active');
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000017'), 'own', 'a player who pays reads own');
UPDATE public.subscriptions SET status = 'cancelled' WHERE id = 'e6000000-0000-4000-8000-000000000017';
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000017'), 'roster', 'after cancelling, the roster covers them');

-- 3. A league plan covers its active member teams only.
INSERT INTO public.subscriptions (id, entity_type, league_id, tier, status, includes_player_pro, player_pro_grace_days) VALUES
  ('e6000000-0000-4000-8000-000000000001', 'league', 'e3000000-0000-4000-8000-000000000001', 'free', 'active', true, 20);
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000012'), 'roster', 'a league plan covers an active member team');
SELECT is(pg_temp.src_name('e1000000-0000-4000-8000-000000000012'), 'Coverage League', 'named after the league');
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000013'), 'none', 'an inactive member team is not covered');
SELECT is(pg_temp.src_name('e1000000-0000-4000-8000-000000000018'), 'Coverage T3', 'a team source is named before a league');

-- 4. The add-on off, or a plan that does not count, covers nobody.
UPDATE public.subscriptions SET includes_player_pro = false WHERE id = 'e6000000-0000-4000-8000-000000000001';
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000012'), 'none', 'a plan without the add-on covers nobody');
UPDATE public.subscriptions SET includes_player_pro = true, status = 'past_due' WHERE id = 'e6000000-0000-4000-8000-000000000001';
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000012'), 'none', 'a past due plan covers nobody');
UPDATE public.subscriptions SET status = 'trial' WHERE id = 'e6000000-0000-4000-8000-000000000001';
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000012'), 'roster', 'a trial plan covers');
DELETE FROM public.subscriptions WHERE id = 'e6000000-0000-4000-8000-000000000001';

-- 5. An organization plan covers its leagues' active member teams.
INSERT INTO public.subscriptions (id, entity_type, organization_id, tier, status, includes_player_pro, player_pro_grace_days) VALUES
  ('e6000000-0000-4000-8000-000000000002', 'organization', 'e2000000-0000-4000-8000-000000000001', 'free', 'active', true, 20);
SELECT is(pg_temp.src_name('e1000000-0000-4000-8000-000000000012'), 'Coverage Org', 'an organization plan covers its leagues');
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000013'), 'none', 'not an inactive member team');

-- 6. Coverage is the union: leaving one covered team keeps the other.
UPDATE public.player_team_memberships SET is_active = false WHERE player_id = 'e5000000-0000-4000-8000-000000000118';
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000018'), 'roster', 'still covered by the other team');
SELECT is(pg_temp.src_name('e1000000-0000-4000-8000-000000000018'), 'Coverage Org', 'now through the organization');

-- 7. The stamp: grace runs the largest grace days of the covering plans.
SELECT ok(private.stamp_player_pro_coverage() >= 4, 'the stamp records the covered players');
SELECT is((SELECT covered_until FROM public.player_pro_coverage WHERE user_id = 'e1000000-0000-4000-8000-000000000011'),
          now() + interval '10 days', 'a team-covered player gets the team plan''s grace');
SELECT is((SELECT covered_until FROM public.player_pro_coverage WHERE user_id = 'e1000000-0000-4000-8000-000000000019'),
          now() + interval '20 days', 'two covering plans give the larger grace');

-- 8. After coverage ends, grace keeps Pro.
UPDATE public.player_team_memberships SET is_active = false WHERE player_id = 'e5000000-0000-4000-8000-000000000011';
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000011'), 'grace', 'leaving the roster starts the grace');
SELECT is(pg_temp.grace('e1000000-0000-4000-8000-000000000011'), now() + interval '10 days', 'until the stamped date');
SELECT ok(public.is_player_pro('e1000000-0000-4000-8000-000000000011'), 'is_player_pro agrees');
UPDATE public.players SET is_active = false WHERE id = 'e5000000-0000-4000-8000-000000000012';
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000012'), 'grace', 'a deactivated player record keeps grace');
UPDATE public.league_members SET is_active = false
WHERE team_id = 'e4000000-0000-4000-8000-000000000001';
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000018'), 'grace', 'a team leaving the league keeps its players'' grace');

-- 9. Grace earned is never shortened by a lower grace later.
UPDATE public.subscriptions SET player_pro_grace_days = 2 WHERE id = 'e6000000-0000-4000-8000-000000000003';
SELECT private.stamp_player_pro_coverage();
SELECT is((SELECT covered_until FROM public.player_pro_coverage WHERE user_id = 'e1000000-0000-4000-8000-000000000019'),
          now() + interval '20 days', 'the stamp never moves grace earlier');

-- 10. Zero grace ends Pro with the coverage.
-- User 20 joins only now, so no grace was earned before.
UPDATE public.subscriptions SET player_pro_grace_days = 0 WHERE id = 'e6000000-0000-4000-8000-000000000003';
UPDATE public.player_team_memberships SET is_active = true WHERE player_id = 'e5000000-0000-4000-8000-000000000020';
SELECT private.stamp_player_pro_coverage();
UPDATE public.player_team_memberships SET is_active = false WHERE player_id = 'e5000000-0000-4000-8000-000000000020';
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000020'), 'none', 'zero grace days end Pro at once');

-- 11. Turning the add-on off, or the plan lapsing, also leaves the earned grace.
UPDATE public.subscriptions SET includes_player_pro = false WHERE id = 'e6000000-0000-4000-8000-000000000003';
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000017'), 'grace', 'turning the add-on off keeps earned grace');
UPDATE public.subscriptions SET includes_player_pro = true, status = 'cancelled' WHERE id = 'e6000000-0000-4000-8000-000000000003';
SELECT is(pg_temp.src('e1000000-0000-4000-8000-000000000017'), 'grace', 'a lapsed plan keeps earned grace');
UPDATE public.subscriptions SET status = 'active' WHERE id = 'e6000000-0000-4000-8000-000000000003';

-- 12. Records and access.
SELECT throws_ok(
  $$INSERT INTO public.subscriptions (entity_type, user_id, tier, status, includes_player_pro)
    VALUES ('player', 'e1000000-0000-4000-8000-000000000016', 'pro', 'active', true)$$,
  '23514', NULL, 'a player subscription cannot include Player Pro for rosters');
SELECT throws_ok(
  $$UPDATE public.subscriptions SET player_pro_grace_days = 366 WHERE id = 'e6000000-0000-4000-8000-000000000003'$$,
  '23514', NULL, 'grace days stop at 365');
SELECT ok(NOT has_function_privilege('authenticated', 'public.player_pro_status(uuid[])', 'execute'),
  'signed-in users cannot read Pro status');
SELECT is((SELECT schedule FROM cron.job WHERE jobname = 'stamp-player-pro-coverage'), '7 * * * *',
  'the stamp runs hourly');

SELECT is((SELECT command FROM cron.job WHERE jobname = 'stamp-player-pro-coverage'),
  'select private.run_stamp_player_pro_coverage()', 'the job runs the recorded stamp');

-- 13. The stamp reports to the Jobs panel (20261215000002).
SELECT private.run_stamp_player_pro_coverage();
SELECT is((SELECT last_ok FROM public.admin_job_health() WHERE job = 'stamp-player-pro-coverage'), true,
  'a stamp run shows as ok in job health');
CREATE OR REPLACE FUNCTION private.stamp_player_pro_coverage() RETURNS integer LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'stamp broke';
END;
$$;
SELECT private.run_stamp_player_pro_coverage();
SELECT is((SELECT last_ok FROM public.admin_job_health() WHERE job = 'stamp-player-pro-coverage'), false,
  'a failed stamp shows as failed in job health');
SELECT is((SELECT count(*)::int FROM public.app_error_log
           WHERE area = 'job.stamp-player-pro-coverage' AND message LIKE '%stamp broke%'), 1,
  'a failed stamp is in the error log');

SELECT * FROM finish();
ROLLBACK;
