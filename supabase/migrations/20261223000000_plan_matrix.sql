-- The plan matrix (docs/superpowers/specs/2026-12-11-plan-matrix-and-pricing-design.md).
--
-- Brings the feature catalog and the tier map to the agreed matrix:
--   * new features: announcement_channels, player_documents, player_development
--     (Starter and Pro) and ai_practice (Pro);
--   * parent_access joins Free, so every plan can invite parents;
--   * practice_planning and ai_practice get their own 'practice' category;
--   * multi_team_billing leaves the catalog (it is a billing arrangement, not a
--     feature): its tier rows and overrides go with it;
--   * the tier map is reset to the matrix. Every change to a tier row is written
--     to plan_feature_audit (actor null), as an admin edit at /admin/plans is.
--
-- The catalog and DEFAULT_TIER_FEATURES in @baseball/shared mirror this file;
-- packages/shared/src/constants/__tests__/feature-catalog.test.ts holds them equal.

-- 1) Categories ------------------------------------------------------------------
alter table public.plan_features drop constraint plan_features_category_check;
alter table public.plan_features add constraint plan_features_category_check
  check (category in ('scoring', 'stats', 'roster', 'communication', 'practice', 'compliance', 'league', 'player'));

-- 2) The catalog -----------------------------------------------------------------
insert into public.plan_features (key, label, category, scope, description, sort_order) values
  ('pitch_type_location',     'Pitch type & location',           'scoring',       'team', 'Record pitch type and location on every pitch.', 10),
  ('spray_charts',            'Spray charts',                    'scoring',       'team', 'Record and view where each ball was hit.', 20),
  ('advanced_batting_stats',  'Advanced batting stats',          'stats',         'team', 'Advanced batting statistics beyond the basic line.', 30),
  ('advanced_pitching_stats', 'Advanced pitching stats',         'stats',         'team', 'Advanced pitching statistics beyond the basic line.', 40),
  ('opponent_tracking',       'Opponent tracking',               'stats',         'team', 'Track opponent players and tendencies across games, with AI scouting cards.', 50),
  ('league_wide_stats',       'League-wide stats',               'league',        'team', 'League stats and team comparisons across every team in the league.', 60),
  ('unlimited_staff',         'Unlimited staff',                 'roster',        'team', 'Add any number of coaching staff to a team (Free teams have up to 3).', 70),
  ('parent_access',           'Parent access',                   'roster',        'team', 'Invite parents and link them to their children.', 80),
  ('player_documents',        'Player documents & availability', 'roster',        'team', 'Waivers, medical releases, and injury and availability flags for each player.', 90),
  ('player_development',      'Goals & notes',                   'roster',        'team', 'Season goals, personal goals, and player and coach notes.', 100),
  ('announcement_channels',   'Team announcements',              'communication', 'team', 'Post announcements to everyone on the team.', 110),
  ('topic_channels',          'Topic channels',                  'communication', 'team', 'Create threaded topic channels for a team.', 120),
  ('direct_messages',         'Direct messages',                 'communication', 'team', 'One-to-one messages between team members.', 130),
  ('push_notifications',      'Push notifications',              'communication', 'team', 'Push notifications for games, messages and practices.', 140),
  ('practice_planning',       'Practice planning',               'practice',      'team', 'Plan and run practices with drills and templates.', 150),
  ('ai_practice',             'AI practice tools',               'practice',      'team', 'AI-drafted practices, next-game prep plans and post-practice summaries.', 160),
  ('pitch_count_compliance',  'Pitch count compliance',          'compliance',    'team', 'Pitch count limits, required rest tracking and the bullpen planner.', 170),
  ('maxpreps_export',         'MaxPreps export',                 'compliance',    'team', 'Export game data for MaxPreps.', 180),
  ('custom_branding',         'Custom branding',                 'roster',        'team', 'Use the team or organization logo and colors.', 190),
  ('league_management',       'League management',               'league',        'team', 'Run a league: teams, schedules, standings and promotions.', 200),
  ('player_pro',              'Player Pro',                      'player',        'user', 'A player''s recruiting profile, highlights and photo gallery.', 210)
on conflict (key) do update
  set label = excluded.label,
      category = excluded.category,
      scope = excluded.scope,
      description = excluded.description,
      sort_order = excluded.sort_order;

-- 3) multi_team_billing leaves the catalog -----------------------------------------
insert into public.plan_feature_audit (actor, action, entity_type, entity_id, feature, enabled, note)
select null, 'override_cleared', o.entity_type, o.entity_id, o.feature, o.enabled,
       'Plan matrix 2026-12-11: multi_team_billing removed from the catalog'
from public.feature_overrides o
where o.feature = 'multi_team_billing';

insert into public.plan_feature_audit (actor, action, tier, feature, note)
select null, 'tier_feature_removed', t.tier, t.feature,
       'Plan matrix 2026-12-11: multi_team_billing removed from the catalog'
from public.plan_tier_features t
where t.feature = 'multi_team_billing';

-- Cascades to plan_tier_features and feature_overrides.
delete from public.plan_features where key = 'multi_team_billing';

-- 4) The tier map ----------------------------------------------------------------
create temporary table plan_matrix_tiers (
  tier    public.subscription_tier not null,
  feature text not null,
  primary key (tier, feature)
);

insert into plan_matrix_tiers (tier, feature)
select 'free'::public.subscription_tier, f.feature
from (values ('parent_access')) as f(feature)
union all
select t.tier::public.subscription_tier, f.feature
from (values ('starter'), ('pro')) as t(tier)
cross join (values
  ('parent_access'), ('pitch_type_location'), ('spray_charts'), ('advanced_batting_stats'),
  ('advanced_pitching_stats'), ('unlimited_staff'), ('player_documents'), ('player_development'),
  ('announcement_channels'), ('topic_channels'), ('direct_messages'), ('push_notifications'),
  ('practice_planning'), ('pitch_count_compliance'), ('maxpreps_export')
) as f(feature)
union all
select 'pro'::public.subscription_tier, f.feature
from (values
  ('opponent_tracking'), ('league_wide_stats'), ('ai_practice'), ('custom_branding'), ('league_management')
) as f(feature);

insert into public.plan_feature_audit (actor, action, tier, feature, note)
select null, 'tier_feature_removed', t.tier, t.feature, 'Plan matrix 2026-12-11'
from public.plan_tier_features t
where not exists (select 1 from plan_matrix_tiers m where m.tier = t.tier and m.feature = t.feature);

delete from public.plan_tier_features t
where not exists (select 1 from plan_matrix_tiers m where m.tier = t.tier and m.feature = t.feature);

insert into public.plan_feature_audit (actor, action, tier, feature, note)
select null, 'tier_feature_added', m.tier, m.feature, 'Plan matrix 2026-12-11'
from plan_matrix_tiers m
where not exists (select 1 from public.plan_tier_features t where t.tier = m.tier and t.feature = m.feature);

insert into public.plan_tier_features (tier, feature)
select m.tier, m.feature
from plan_matrix_tiers m
on conflict (tier, feature) do nothing;

drop table plan_matrix_tiers;
