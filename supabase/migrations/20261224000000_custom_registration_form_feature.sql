-- Rec league registration: the custom_registration_form plan feature
-- (docs/superpowers/specs: rec league registration design). Starter and Pro.
--
-- The catalog and DEFAULT_TIER_FEATURES in @baseball/shared mirror this file;
-- packages/shared/src/constants/__tests__/feature-catalog.test.ts holds them equal.

-- 1) The catalog; player_pro moves to the end ---------------------------------------
insert into public.plan_features (key, label, category, scope, description, sort_order) values
  ('custom_registration_form', 'Custom registration form', 'league', 'team', 'Add your own questions to the registration form.', 210),
  ('player_pro',               'Player Pro',                'player', 'user', 'A player''s recruiting profile, highlights and photo gallery.', 220)
on conflict (key) do update
  set label = excluded.label,
      category = excluded.category,
      scope = excluded.scope,
      description = excluded.description,
      sort_order = excluded.sort_order;

-- 2) Audit the tier additions, as an admin edit at /admin/plans would ----------------
insert into public.plan_feature_audit (actor, action, tier, feature, note)
select null, 'tier_feature_added', t.tier::public.subscription_tier, 'custom_registration_form',
       'Rec league registration 2026-12-11'
from (values ('starter'), ('pro')) as t(tier)
where not exists (
  select 1 from public.plan_tier_features p
  where p.tier = t.tier::public.subscription_tier and p.feature = 'custom_registration_form'
);

-- 3) The tier map --------------------------------------------------------------------
insert into public.plan_tier_features (tier, feature) values
  ('starter', 'custom_registration_form'),
  ('pro',     'custom_registration_form')
on conflict do nothing;
