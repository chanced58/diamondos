-- Four plans: Free, Starter, Pro, All-Star
-- (docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md).
--
-- Every stored plan moves up one name and keeps its contents: today's Pro
-- becomes All-Star, today's Starter becomes Pro, and what Free gave becomes
-- Starter. Free keeps no feature of its own. In one transaction:
--
--   1. the catalog gains unlimited_games, tournaments and facilities, in a new
--      'schedule' category;
--   2. stored plans move up (enterprise, which read as Pro, included);
--   3. the tier map is reset to the new matrix, audited;
--   4. enterprise reads as All-Star, set_tier_feature takes All-Star, and
--      private.team_has_feature answers one feature for one team;
--   5. a tournament-only team gets at least Starter;
--   6. the staff limit's refusal speaks of "this plan" (Free and Starter);
--   7. leads move up with the plans.
--
-- The enum value all_star was added in 20270104000000. The catalog and
-- DEFAULT_TIER_FEATURES in @baseball/shared mirror this file;
-- packages/shared/src/constants/__tests__/feature-catalog.test.ts holds them equal.

-- 1) The catalog -----------------------------------------------------------------
alter table public.plan_features drop constraint plan_features_category_check;
alter table public.plan_features add constraint plan_features_category_check
  check (category in ('schedule', 'scoring', 'stats', 'roster', 'communication', 'practice', 'compliance', 'league', 'player'));

insert into public.plan_features (key, label, category, scope, description, sort_order) values
  ('unlimited_games',          'Unlimited games',                 'schedule',      'team', 'Schedule any number of games (Free teams have up to 10 a year).', 10),
  ('tournaments',              'Tournaments',                     'schedule',      'team', 'Tournament teams, games and stats.', 20),
  ('facilities',               'Facilities',                      'schedule',      'team', 'Book cages, fields and bullpens.', 30),
  ('pitch_type_location',      'Pitch type & location',           'scoring',       'team', 'Record pitch type and location on every pitch.', 40),
  ('spray_charts',             'Spray charts',                    'scoring',       'team', 'Record and view where each ball was hit.', 50),
  ('advanced_batting_stats',   'Advanced batting stats',          'stats',         'team', 'Advanced batting statistics beyond the basic line.', 60),
  ('advanced_pitching_stats',  'Advanced pitching stats',         'stats',         'team', 'Advanced pitching statistics beyond the basic line.', 70),
  ('opponent_tracking',        'Opponent tracking',               'stats',         'team', 'Track opponent players and tendencies across games, with AI scouting cards.', 80),
  ('league_wide_stats',        'League-wide stats',               'league',        'team', 'League stats and team comparisons across every team in the league.', 90),
  ('unlimited_staff',          'Unlimited staff',                 'roster',        'team', 'Add any number of coaching staff to a team (Free and Starter teams have up to 3).', 100),
  ('parent_access',            'Parent access',                   'roster',        'team', 'Invite parents and link them to their children.', 110),
  ('player_documents',         'Player documents & availability', 'roster',        'team', 'Waivers, medical releases, and injury and availability flags for each player.', 120),
  ('player_development',       'Goals & notes',                   'roster',        'team', 'Season goals, personal goals, and player and coach notes.', 130),
  ('announcement_channels',    'Team announcements',              'communication', 'team', 'Post announcements to everyone on the team.', 140),
  ('topic_channels',           'Topic channels',                  'communication', 'team', 'Create threaded topic channels for a team.', 150),
  ('direct_messages',          'Direct messages',                 'communication', 'team', 'One-to-one messages between team members.', 160),
  ('push_notifications',       'Push notifications',              'communication', 'team', 'Push notifications for games, messages and practices.', 170),
  ('practice_planning',        'Practice planning',               'practice',      'team', 'Plan and run practices with drills and templates.', 180),
  ('ai_practice',              'AI practice tools',               'practice',      'team', 'AI-drafted practices, next-game prep plans and post-practice summaries.', 190),
  ('pitch_count_compliance',   'Pitch count compliance',          'compliance',    'team', 'Pitch count limits, required rest tracking and the bullpen planner.', 200),
  ('maxpreps_export',          'MaxPreps export',                 'compliance',    'team', 'Export game data for MaxPreps.', 210),
  ('custom_branding',          'Custom branding',                 'roster',        'team', 'Use the team or organization logo and colors.', 220),
  ('league_management',        'League management',               'league',        'team', 'Run a league: teams, schedules, standings and promotions.', 230),
  ('custom_registration_form', 'Custom registration form',        'league',        'team', 'Add your own questions to the registration form.', 240),
  ('player_pro',               'Player Pro',                      'player',        'user', 'A player''s recruiting profile, highlights and photo gallery.', 250)
on conflict (key) do update
  set label = excluded.label,
      category = excluded.category,
      scope = excluded.scope,
      description = excluded.description,
      sort_order = excluded.sort_order;

-- 2) Stored plans move up ----------------------------------------------------------
-- Every status, so a lapsed plan that is reopened keeps its contents. Pro goes
-- first: the other way round, Starter plans would end up on All-Star. A
-- player's record is their own Player Pro purchase, not a team plan, and is
-- always written as pro, so it stays.
update public.subscriptions set tier = 'all_star'
where tier in ('pro', 'enterprise') and entity_type <> 'player';
update public.subscriptions set tier = 'pro'
where tier = 'starter' and entity_type <> 'player';

-- 3) The tier map ----------------------------------------------------------------
create temporary table four_plan_tiers (
  tier    public.subscription_tier not null,
  feature text not null,
  primary key (tier, feature)
);

-- Free has none.
insert into four_plan_tiers (tier, feature)
select t.tier::public.subscription_tier, f.feature
from (values ('starter'), ('pro'), ('all_star')) as t(tier)
cross join (values
  ('unlimited_games'), ('tournaments'), ('facilities'), ('parent_access')
) as f(feature)
union all
select t.tier::public.subscription_tier, f.feature
from (values ('pro'), ('all_star')) as t(tier)
cross join (values
  ('pitch_type_location'), ('spray_charts'), ('advanced_batting_stats'), ('advanced_pitching_stats'),
  ('unlimited_staff'), ('player_documents'), ('player_development'), ('announcement_channels'),
  ('topic_channels'), ('direct_messages'), ('push_notifications'), ('practice_planning'),
  ('pitch_count_compliance'), ('maxpreps_export'), ('custom_registration_form')
) as f(feature)
union all
select t.tier::public.subscription_tier, f.feature
from (values ('all_star')) as t(tier)
cross join (values
  ('opponent_tracking'), ('league_wide_stats'), ('ai_practice'), ('custom_branding'), ('league_management')
) as f(feature);

insert into public.plan_feature_audit (actor, action, tier, feature, note)
select null, 'tier_feature_removed', t.tier, t.feature, 'Four plans 2026-12-30'
from public.plan_tier_features t
where not exists (select 1 from four_plan_tiers m where m.tier = t.tier and m.feature = t.feature);

delete from public.plan_tier_features t
where not exists (select 1 from four_plan_tiers m where m.tier = t.tier and m.feature = t.feature);

insert into public.plan_feature_audit (actor, action, tier, feature, note)
select null, 'tier_feature_added', m.tier, m.feature, 'Four plans 2026-12-30'
from four_plan_tiers m
where not exists (select 1 from public.plan_tier_features t where t.tier = m.tier and t.feature = m.feature);

insert into public.plan_tier_features (tier, feature)
select m.tier, m.feature
from four_plan_tiers m
on conflict (tier, feature) do nothing;

drop table four_plan_tiers;

comment on table public.plan_tier_features is
  'Which features each tier includes. Tiers are independent (a higher tier does not include a lower one''s features by itself); enterprise reads as all_star and is never stored. Service role only.';

-- 4) Reading and editing tiers -----------------------------------------------------
create or replace function private.effective_tier(t public.subscription_tier)
returns public.subscription_tier
language sql
immutable
security definer
set search_path = ''
as $$
  select case when t = 'enterprise' then 'all_star'::public.subscription_tier else t end;
$$;

comment on function private.effective_tier(public.subscription_tier) is
  'The tier a stored tier reads as: enterprise is all_star.';

revoke execute on function private.effective_tier(public.subscription_tier) from public, anon, authenticated;
grant execute on function private.effective_tier(public.subscription_tier) to service_role;

-- Adds or removes one cell of the tier map. Returns true when it changed
-- something; only a change is audited.
create or replace function public.set_tier_feature(
  p_tier      public.subscription_tier,
  p_feature   text,
  p_included  boolean,
  p_actor     uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed integer;
begin
  if p_tier is null or p_tier = 'enterprise' then
    raise exception 'Choose Free, Starter, Pro or All-Star.' using errcode = '22023';
  end if;
  if p_included is null then
    raise exception 'Say whether the tier includes the feature.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.plan_features f where f.key = p_feature) then
    raise exception 'Unknown feature %.', p_feature using errcode = '22023', hint = 'unknown_feature';
  end if;

  if p_included then
    insert into public.plan_tier_features (tier, feature)
    values (p_tier, p_feature)
    on conflict do nothing;
  else
    delete from public.plan_tier_features t
    where t.tier = p_tier and t.feature = p_feature;
  end if;
  get diagnostics v_changed = row_count;

  if v_changed = 0 then
    return false;
  end if;

  insert into public.plan_feature_audit (actor, action, tier, feature)
  values (p_actor, case when p_included then 'tier_feature_added' else 'tier_feature_removed' end, p_tier, p_feature);
  return true;
end;
$$;

comment on function public.set_tier_feature(public.subscription_tier, text, boolean, uuid) is
  'Adds (p_included) or removes one feature of a tier; true when that changed the map, audited only then. Service role only.';

revoke execute on function public.set_tier_feature(public.subscription_tier, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.set_tier_feature(public.subscription_tier, text, boolean, uuid) to service_role;

create or replace function private.team_has_feature(p_team_id uuid, p_feature text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select f.enabled
     from public.resolve_entity_features('team', array[p_team_id]) f
     where f.feature = p_feature),
    false
  );
$$;

comment on function private.team_has_feature(uuid, text) is
  'Whether the team''s effective features (tier map plus overrides) include p_feature; false for an unknown team or feature.';

revoke execute on function private.team_has_feature(uuid, text) from public, anon, authenticated;

-- 5) A tournament-only team gets at least Starter ------------------------------------
-- The plan that decides an entity's tier (a plan counts while active or trial):
--   team          its own plan when it has one (whatever its tier), else the
--                 highest of its active leagues' plans, each league reading
--                 the higher of its own and its organization's; a team made
--                 for a tournament (tournament_teams.is_tournament_only) is
--                 raised to Starter, sourced from its latest tournament
--   league        the higher of its own plan and its organization's
--   organization  its own plan, raised to its league's when it has exactly one
--                 league (a one-league organization's plan is stored on it)
--   player        not tiered
-- Ties go to the more specific plan, then by name. With no plan the row reads
-- free with every other field null.
create or replace function private.entity_plan_tier(p_entity_type text, p_entity_id uuid)
returns table (
  tier                public.subscription_tier,
  status              public.subscription_status,
  source_entity_type  text,
  source_entity_id    uuid,
  source_name         text
)
language sql
stable
security definer
set search_path = ''
as $$
  with team_own as (
    select private.effective_tier(s.tier) as plan_tier, s.status as plan_status,
           'team'::text as owner_type, t.id as owner_id, t.name as owner_name, 0 as specificity
    from public.subscriptions s
    join public.teams t on t.id = s.team_id
    where p_entity_type = 'team'
      and s.entity_type = 'team'
      and s.team_id = p_entity_id
      and s.status in ('active', 'trial')
  ),
  -- The leagues whose plans reach the entity: a team's active leagues (only
  -- when it has no plan of its own), or the league itself.
  reaching_leagues as (
    select l.id, l.name, l.organization_id
    from public.league_members lm
    join public.leagues l on l.id = lm.league_id
    where p_entity_type = 'team'
      and lm.team_id = p_entity_id
      and lm.is_active
      and not exists (select 1 from team_own)
    union
    select l.id, l.name, l.organization_id
    from public.leagues l
    where p_entity_type = 'league'
      and l.id = p_entity_id
  ),
  candidates as (
    select * from team_own
    union all
    select private.effective_tier(s.tier), s.status, 'league', rl.id, rl.name, 1
    from reaching_leagues rl
    join public.subscriptions s
      on s.entity_type = 'league' and s.league_id = rl.id and s.status in ('active', 'trial')
    union all
    select private.effective_tier(s.tier), s.status, 'organization', o.id, o.name, 2
    from (select distinct rl.organization_id from reaching_leagues rl) ro
    join public.organizations o on o.id = ro.organization_id
    join public.subscriptions s
      on s.entity_type = 'organization' and s.organization_id = o.id and s.status in ('active', 'trial')
    union all
    select private.effective_tier(s.tier), s.status, 'organization', o.id, o.name, 0
    from public.organizations o
    join public.subscriptions s
      on s.entity_type = 'organization' and s.organization_id = o.id and s.status in ('active', 'trial')
    where p_entity_type = 'organization'
      and o.id = p_entity_id
    union all
    select private.effective_tier(s.tier), s.status, 'league', l.id, l.name, 1
    from public.leagues l
    join public.subscriptions s
      on s.entity_type = 'league' and s.league_id = l.id and s.status in ('active', 'trial')
    where p_entity_type = 'organization'
      and l.organization_id = p_entity_id
      and (select count(*) from public.leagues l2 where l2.organization_id = p_entity_id) = 1
    union all
    select 'starter'::public.subscription_tier, 'active'::public.subscription_status, 'tournament', tn.id, tn.name, 3
    from (
      select tr.id, tr.name
      from public.tournament_teams tt
      join public.tournaments tr on tr.id = tt.tournament_id
      where p_entity_type = 'team'
        and tt.team_id = p_entity_id
        and tt.is_tournament_only
      order by tr.start_date desc, tr.id
      limit 1
    ) tn
  ),
  deciding as (
    select c.*
    from candidates c
    order by c.plan_tier desc, c.specificity, c.owner_name, c.owner_id
    limit 1
  )
  select coalesce(d.plan_tier, 'free'::public.subscription_tier), d.plan_status, d.owner_type, d.owner_id, d.owner_name
  from (values (1)) as one (n)
  left join deciding d on true;
$$;

comment on function private.entity_plan_tier(text, uuid) is
  'The plan that decides an entity''s tier (enterprise read as all_star), with its owner; a tournament-only team reads at least starter, sourced from the tournament; tier free and nulls when no plan counts.';

revoke execute on function private.entity_plan_tier(text, uuid) from public, anon, authenticated;
grant execute on function private.entity_plan_tier(text, uuid) to service_role;

comment on function public.entity_plans(text, uuid[]) is
  'The plan deciding the tier of each existing team, league or organization (private.entity_plan_tier): tier (enterprise read as all_star), status and the plan owner (a tournament for a tournament-only team on the Starter it gives); tier free and nulls when no plan counts. Service role only.';

-- 6) The staff limit -----------------------------------------------------------------
create or replace function private.refuse_staff_seat_over_limit(p_team_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- STAFF_LIMIT in @baseball/shared (packages/shared/src/constants/tiers.ts).
  v_limit constant integer := 3;
begin
  if private.team_staff_seat_count(p_team_id) >= v_limit then
    raise exception 'Teams on this plan can have up to 3 coaching staff. Upgrade the team''s plan to add more.'
      using errcode = 'P0001', hint = 'staff_limit_reached';
  end if;
end;
$$;

revoke execute on function private.refuse_staff_seat_over_limit(uuid) from public, anon, authenticated;

-- 7) Leads ---------------------------------------------------------------------------
-- leads.updated_at is a lead's latest activity and no trigger moves it, so
-- these updates leave it alone.
alter table public.leads drop constraint leads_plan_interest_check;
alter table public.lead_inquiries drop constraint lead_inquiries_plan_interest_check;

update public.leads set plan_interest = 'all_star' where plan_interest = 'pro';
update public.leads set plan_interest = 'pro' where plan_interest = 'starter';
update public.lead_inquiries set plan_interest = 'all_star' where plan_interest = 'pro';
update public.lead_inquiries set plan_interest = 'pro' where plan_interest = 'starter';

alter table public.leads add constraint leads_plan_interest_check
  check (plan_interest in ('free', 'starter', 'pro', 'all_star', 'league', 'other'));
alter table public.lead_inquiries add constraint lead_inquiries_plan_interest_check
  check (plan_interest in ('free', 'starter', 'pro', 'all_star', 'league', 'other'));
