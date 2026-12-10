-- Plan features: the tier → feature map and per-entity feature overrides move
-- into the database, with one resolver that says what every team, league,
-- organization and player gets (docs/superpowers/specs/2026-12-10-plan-features-and-overrides-design.md).
--
-- plan_features        the feature catalog, one row per Feature
--                      (FEATURE_CATALOG in @baseball/shared)
-- plan_tier_features   which features each tier includes (DEFAULT_TIER_FEATURES;
--                      enterprise is never stored and reads as pro)
-- feature_overrides    a platform admin's force on / force off of one feature
--                      for one player, team, league or organization
-- plan_feature_audit   every change to the two tables above, append-only
--
-- private.entity_plan_tier          the plan that decides an entity's tier
-- public.entity_plans               that plan for many teams, leagues or organizations
-- public.entity_override_chain      an entity and the entities whose overrides reach it
-- public.resolve_entity_features    each feature's state and why, for many entities at once
-- public.set_tier_feature / public.set_feature_override   the audited writes
--
-- The seed reproduces today's code map exactly (player_pro is in no tier), so
-- nobody's features change when this is applied. Everything is service role
-- only: the web services check platform admin first.

-- 1) The catalog ------------------------------------------------------------------
create table public.plan_features (
  key          text primary key check (key ~ '^[a-z][a-z0-9_]*$'),
  label        text not null check (char_length(label) between 1 and 80),
  category     text not null check (category in ('scoring', 'stats', 'roster', 'communication', 'compliance', 'league', 'player')),
  scope        text not null default 'team' check (scope in ('team', 'user')),
  description  text not null default '' check (char_length(description) <= 300),
  sort_order   integer not null
);

comment on table public.plan_features is
  'The feature catalog (FEATURE_CATALOG in @baseball/shared). scope team: resolved per team, league or organization; user: per person (Player Pro). Service role only.';

alter table public.plan_features enable row level security;
revoke all on public.plan_features from anon, authenticated;

insert into public.plan_features (key, label, category, scope, description, sort_order) values
  ('pitch_type_location',     'Pitch type & location',   'scoring',       'team', 'Record pitch type and location on every pitch.', 10),
  ('spray_charts',            'Spray charts',            'scoring',       'team', 'Record and view where each ball was hit.', 20),
  ('advanced_batting_stats',  'Advanced batting stats',  'stats',         'team', 'Advanced batting statistics beyond the basic line.', 30),
  ('advanced_pitching_stats', 'Advanced pitching stats', 'stats',         'team', 'Advanced pitching statistics beyond the basic line.', 40),
  ('opponent_tracking',       'Opponent tracking',       'stats',         'team', 'Track opponent players and tendencies across games.', 50),
  ('league_wide_stats',       'League-wide stats',       'league',        'team', 'Stats and comparisons across every team in the league.', 60),
  ('unlimited_staff',         'Unlimited staff',         'roster',        'team', 'Add any number of coaching staff to a team.', 70),
  ('parent_access',           'Parent access',           'roster',        'team', 'Invite parents and link them to their children.', 80),
  ('topic_channels',          'Topic channels',          'communication', 'team', 'Create threaded topic channels for a team.', 90),
  ('direct_messages',         'Direct messages',         'communication', 'team', 'One-to-one messages between team members.', 100),
  ('push_notifications',      'Push notifications',      'communication', 'team', 'Push notifications for games, messages and practices.', 110),
  ('pitch_count_compliance',  'Pitch count compliance',  'compliance',    'team', 'Pitch count limits and required rest tracking.', 120),
  ('practice_planning',       'Practice planning',       'compliance',    'team', 'Plan and run practices with drills and templates.', 130),
  ('maxpreps_export',         'MaxPreps export',         'compliance',    'team', 'Export game data for MaxPreps.', 140),
  ('custom_branding',         'Custom branding',         'roster',        'team', 'Use the team or organization logo and colors.', 150),
  ('league_management',       'League management',       'league',        'team', 'Run a league: teams, schedules, standings and promotions.', 160),
  ('multi_team_billing',      'Multi-team billing',      'roster',        'team', 'One plan covering several teams.', 170),
  ('player_pro',              'Player Pro',              'player',        'user', 'A player''s recruiting profile, highlights and photo gallery.', 180);

-- 2) The tier map -----------------------------------------------------------------
create table public.plan_tier_features (
  tier     public.subscription_tier not null check (tier <> 'enterprise'),
  feature  text not null references public.plan_features (key) on delete cascade,
  primary key (tier, feature)
);

comment on table public.plan_tier_features is
  'Which features each tier includes. Tiers are independent (a higher tier does not include a lower one''s features by itself); enterprise reads as pro and is never stored. Service role only.';

alter table public.plan_tier_features enable row level security;
revoke all on public.plan_tier_features from anon, authenticated;

insert into public.plan_tier_features (tier, feature)
select t.tier::public.subscription_tier, f.feature
from (values ('starter'), ('pro')) as t(tier)
cross join (values
  ('pitch_type_location'), ('spray_charts'), ('advanced_batting_stats'), ('advanced_pitching_stats'),
  ('unlimited_staff'), ('parent_access'), ('topic_channels'), ('direct_messages'),
  ('push_notifications'), ('pitch_count_compliance'), ('practice_planning'), ('maxpreps_export')
) as f(feature)
union all
select 'pro'::public.subscription_tier, f.feature
from (values
  ('opponent_tracking'), ('league_wide_stats'), ('custom_branding'), ('league_management'), ('multi_team_billing')
) as f(feature);

-- 3) Overrides --------------------------------------------------------------------
create table public.feature_overrides (
  id           uuid primary key default gen_random_uuid(),
  entity_type  text not null check (entity_type in ('player', 'team', 'league', 'organization')),
  entity_id    uuid not null,
  feature      text not null references public.plan_features (key) on delete cascade,
  enabled      boolean not null,
  note         text check (char_length(note) <= 500),
  set_by       uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (entity_type, entity_id, feature)
);

comment on table public.feature_overrides is
  'A force on (enabled) or force off of one feature for one entity; absent = follow the plan. entity_id is the user id for player, else the team, league or organization id (no foreign key: delete triggers on those tables remove an entity''s rows). Written only by set_feature_override. Service role only.';

alter table public.feature_overrides enable row level security;
revoke all on public.feature_overrides from anon, authenticated;

-- 4) Audit ------------------------------------------------------------------------
create table public.plan_feature_audit (
  id           bigint generated always as identity primary key,
  occurred_at  timestamptz not null default now(),
  actor        uuid,
  action       text not null check (action in ('tier_feature_added', 'tier_feature_removed', 'override_set', 'override_cleared')),
  tier         public.subscription_tier,
  entity_type  text check (entity_type in ('player', 'team', 'league', 'organization')),
  entity_id    uuid,
  feature      text not null,
  enabled      boolean,
  note         text check (char_length(note) <= 500),
  constraint plan_feature_audit_shape check (
    (action in ('tier_feature_added', 'tier_feature_removed')
      and tier is not null and entity_type is null and entity_id is null)
    or (action in ('override_set', 'override_cleared')
      and tier is null and entity_type is not null and entity_id is not null)
  )
);

comment on table public.plan_feature_audit is
  'Every tier map and override change (who, when, what, note), written only by set_tier_feature and set_feature_override. Append-only; no foreign keys, so entries outlive the actor and the entity. Service role only.';

create index idx_plan_feature_audit_occurred_at on public.plan_feature_audit (occurred_at desc, id desc);

alter table public.plan_feature_audit enable row level security;
revoke all on public.plan_feature_audit from anon, authenticated;

-- 5) Tiers ------------------------------------------------------------------------
create or replace function private.effective_tier(t public.subscription_tier)
returns public.subscription_tier
language sql
immutable
security definer
set search_path = ''
as $$
  select case when t = 'enterprise' then 'pro'::public.subscription_tier else t end;
$$;

comment on function private.effective_tier(public.subscription_tier) is
  'The tier a stored tier reads as: enterprise is pro.';

revoke execute on function private.effective_tier(public.subscription_tier) from public, anon, authenticated;
grant execute on function private.effective_tier(public.subscription_tier) to service_role;

-- The plan that decides an entity's tier (a plan counts while active or trial):
--   team          its own plan when it has one (whatever its tier), else the
--                 highest of its active leagues' plans, each league reading
--                 the higher of its own and its organization's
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
  'The plan that decides an entity''s tier (enterprise read as pro), with its owner; tier free and nulls when no plan counts.';

revoke execute on function private.entity_plan_tier(text, uuid) from public, anon, authenticated;
grant execute on function private.entity_plan_tier(text, uuid) to service_role;

-- The plan that decides each tier (private.entity_plan_tier) for many existing
-- teams, leagues or organizations, read on its own so the admin pages name the
-- plan owner whatever the features say (an unknown id gives no row).
create or replace function public.entity_plans(p_entity_type text, p_entity_ids uuid[])
returns table (
  entity_id           uuid,
  tier                public.subscription_tier,
  status              public.subscription_status,
  source_entity_type  text,
  source_entity_id    uuid,
  source_name         text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_entity_type is null or p_entity_type not in ('team', 'league', 'organization') then
    raise exception 'Unknown entity type %.', coalesce(p_entity_type, 'null') using errcode = '22023';
  end if;

  return query
  select ids.id, pt.tier, pt.status, pt.source_entity_type, pt.source_entity_id, pt.source_name
  from (select distinct x.id from unnest(p_entity_ids) as x (id) where x.id is not null) ids
  cross join lateral private.entity_plan_tier(p_entity_type, ids.id) pt
  where case p_entity_type
    when 'team' then exists (select 1 from public.teams t where t.id = ids.id)
    when 'league' then exists (select 1 from public.leagues l where l.id = ids.id)
    else exists (select 1 from public.organizations o where o.id = ids.id)
  end
  order by ids.id;
end;
$$;

comment on function public.entity_plans(text, uuid[]) is
  'The plan deciding the tier of each existing team, league or organization (private.entity_plan_tier): tier (enterprise read as pro), status and the plan owner; tier free and nulls when no plan counts. Service role only.';

revoke execute on function public.entity_plans(text, uuid[]) from public, anon, authenticated;
grant execute on function public.entity_plans(text, uuid[]) to service_role;

-- 6) The override chain -----------------------------------------------------------
-- Level 0 is the entity itself (no rows when it doesn't exist); a team's
-- active leagues are level 1 and their organizations level 2; a league's
-- organization is level 1. A player (a user) has only itself.
create or replace function public.entity_override_chain(p_entity_type text, p_entity_id uuid)
returns table (level integer, entity_type text, entity_id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select 0, 'team'::text, t.id, t.name
  from public.teams t
  where p_entity_type = 'team' and t.id = p_entity_id
  union
  select 1, 'league', l.id, l.name
  from public.league_members lm
  join public.leagues l on l.id = lm.league_id
  where p_entity_type = 'team' and lm.team_id = p_entity_id and lm.is_active
  union
  select 2, 'organization', o.id, o.name
  from public.league_members lm
  join public.leagues l on l.id = lm.league_id
  join public.organizations o on o.id = l.organization_id
  where p_entity_type = 'team' and lm.team_id = p_entity_id and lm.is_active
  union
  select 0, 'league', l.id, l.name
  from public.leagues l
  where p_entity_type = 'league' and l.id = p_entity_id
  union
  select 1, 'organization', o.id, o.name
  from public.leagues l
  join public.organizations o on o.id = l.organization_id
  where p_entity_type = 'league' and l.id = p_entity_id
  union
  select 0, 'organization', o.id, o.name
  from public.organizations o
  where p_entity_type = 'organization' and o.id = p_entity_id
  union
  select 0, 'player', u.id,
         coalesce(nullif(btrim(coalesce(up.first_name, '') || ' ' || coalesce(up.last_name, '')), ''), u.email, '')
  from auth.users u
  left join public.user_profiles up on up.id = u.id
  where p_entity_type = 'player' and u.id = p_entity_id
  order by 1, 4, 3;
$$;

comment on function public.entity_override_chain(text, uuid) is
  'An entity (level 0) and the entities whose overrides reach it: a team''s active leagues (1) and their organizations (2), a league''s organization (1). Service role only.';

revoke execute on function public.entity_override_chain(text, uuid) from public, anon, authenticated;
grant execute on function public.entity_override_chain(text, uuid) to service_role;

-- 7) The resolver -----------------------------------------------------------------
-- One row per existing entity and catalog feature (players: only user-scoped
-- features). Per feature, the most specific chain level holding an override
-- decides, on winning within a level (a team in two leagues that disagree);
-- with no override, the entity's tier decides. A player has no tier: only
-- overrides on that user count (Player Pro status comes from player_pro_status).
-- source: override (on the entity itself), inherited_override, tier or none;
-- the source entity is the override's owner (first by name when several at the
-- deciding level agree with the result) or the plan's owner.
create or replace function public.resolve_entity_features(p_entity_type text, p_entity_ids uuid[])
returns table (
  entity_id           uuid,
  feature             text,
  enabled             boolean,
  tier                public.subscription_tier,
  source              text,
  source_entity_type  text,
  source_entity_id    uuid,
  source_name         text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_entity_type is null or p_entity_type not in ('player', 'team', 'league', 'organization') then
    raise exception 'Unknown entity type %.', coalesce(p_entity_type, 'null') using errcode = '22023';
  end if;

  return query
  with chain_rows as (
    select ids.id as subject_id, c.level as chain_level, c.entity_type as chain_type,
           c.entity_id as chain_id, c.name as chain_name
    from (select distinct x.id from unnest(p_entity_ids) as x (id) where x.id is not null) ids
    cross join lateral public.entity_override_chain(p_entity_type, ids.id) c
  ),
  subjects as (
    select ch.subject_id from chain_rows ch where ch.chain_level = 0
  ),
  plans as (
    select s.subject_id, pt.tier as plan_tier, pt.source_entity_type as plan_owner_type,
           pt.source_entity_id as plan_owner_id, pt.source_name as plan_owner_name
    from subjects s
    cross join lateral private.entity_plan_tier(p_entity_type, s.subject_id) pt
  ),
  offered as (
    select f.key as feature_key, f.sort_order
    from public.plan_features f
    where p_entity_type <> 'player' or f.scope = 'user'
  ),
  hits as (
    select ch.subject_id, o.feature as hit_feature, o.enabled as hit_enabled, ch.chain_level,
           ch.chain_type, ch.chain_id, ch.chain_name,
           min(ch.chain_level) over (partition by ch.subject_id, o.feature) as deciding_level
    from chain_rows ch
    join public.feature_overrides o on o.entity_type = ch.chain_type and o.entity_id = ch.chain_id
  ),
  at_deciding_level as (
    select h.*, bool_or(h.hit_enabled) over (partition by h.subject_id, h.hit_feature) as result
    from hits h
    where h.chain_level = h.deciding_level
  ),
  decided as (
    select distinct on (a.subject_id, a.hit_feature)
           a.subject_id, a.hit_feature, a.chain_level, a.result, a.chain_type, a.chain_id, a.chain_name
    from at_deciding_level a
    where a.hit_enabled = a.result
    order by a.subject_id, a.hit_feature, a.chain_name, a.chain_id
  )
  select
    s.subject_id,
    cat.feature_key,
    case when d.subject_id is not null then d.result else tf.feature is not null end,
    p.plan_tier,
    case
      when d.subject_id is not null and d.chain_level = 0 then 'override'
      when d.subject_id is not null then 'inherited_override'
      when tf.feature is not null then 'tier'
      else 'none'
    end,
    case when d.subject_id is not null then d.chain_type when tf.feature is not null then p.plan_owner_type end,
    case when d.subject_id is not null then d.chain_id when tf.feature is not null then p.plan_owner_id end,
    case when d.subject_id is not null then d.chain_name when tf.feature is not null then p.plan_owner_name end
  from subjects s
  join plans p on p.subject_id = s.subject_id
  cross join offered cat
  left join decided d on d.subject_id = s.subject_id and d.hit_feature = cat.feature_key
  left join public.plan_tier_features tf
    on tf.tier = p.plan_tier and tf.feature = cat.feature_key and p_entity_type <> 'player'
  order by s.subject_id, cat.sort_order;
end;
$$;

comment on function public.resolve_entity_features(text, uuid[]) is
  'Each catalog feature''s state for many entities of one type: enabled, the entity''s tier, and why (override, inherited_override, tier or none) with the deciding entity. Service role only.';

revoke execute on function public.resolve_entity_features(text, uuid[]) from public, anon, authenticated;
grant execute on function public.resolve_entity_features(text, uuid[]) to service_role;

-- 8) Writes -----------------------------------------------------------------------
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
    raise exception 'Choose Free, Starter or Pro.' using errcode = '22023';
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

-- Sets (p_enabled true / false) or clears (null) one entity's override of one
-- feature. A player takes only user-scoped features. p_expected_updated_at,
-- when given, is the updated_at the editor showed: the write is refused when
-- the override changed or was removed since. p_expect_absent says the editor
-- showed no override: the write is refused when one exists by now (another
-- admin added it). Both checks run under the per-entity, per-feature lock.
-- Returns the override's id and updated_at (both null once cleared). A set
-- that changes nothing writes nothing.
create or replace function public.set_feature_override(
  p_entity_type          text,
  p_entity_id            uuid,
  p_feature              text,
  p_enabled              boolean,
  p_note                 text,
  p_actor                uuid,
  p_expected_updated_at  timestamptz default null,
  p_expect_absent        boolean default false
)
returns table (id uuid, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_scope     text;
  v_note      text := nullif(btrim(coalesce(p_note, '')), '');
  v_existing  public.feature_overrides%rowtype;
  v_saved     public.feature_overrides%rowtype;
begin
  select f.scope into v_scope from public.plan_features f where f.key = p_feature;
  if v_scope is null then
    raise exception 'Unknown feature %.', p_feature using errcode = '22023', hint = 'unknown_feature';
  end if;

  if coalesce(p_expect_absent, false) and p_expected_updated_at is not null then
    raise exception 'Send either the version shown or that no override was shown, not both.'
      using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.entity_override_chain(p_entity_type, p_entity_id) c where c.level = 0
  ) then
    raise exception 'No % with id %.', coalesce(p_entity_type, 'entity'), p_entity_id
      using errcode = 'P0002', hint = 'override_entity_not_found';
  end if;

  -- Hold the entity row until this write commits, so a delete at the same
  -- moment either goes first (and the write is refused here) or waits and then
  -- takes the saved override along (the delete triggers below). A user is held
  -- through their profile, which their deletion cascades to.
  case p_entity_type
    when 'team' then perform 1 from public.teams t where t.id = p_entity_id for key share;
    when 'league' then perform 1 from public.leagues l where l.id = p_entity_id for key share;
    when 'organization' then perform 1 from public.organizations o where o.id = p_entity_id for key share;
    else
      perform 1 from public.user_profiles up where up.id = p_entity_id for key share;
      if not found then
        perform 1 from auth.users u where u.id = p_entity_id;
      end if;
  end case;
  if not found then
    raise exception 'No % with id %.', p_entity_type, p_entity_id
      using errcode = 'P0002', hint = 'override_entity_not_found';
  end if;

  if p_entity_type = 'player' and v_scope <> 'user' then
    raise exception 'A player can only get person-level features.'
      using errcode = '22023', hint = 'feature_not_user_scoped';
  end if;

  -- One writer per entity and feature, so the expected-version check holds
  -- even against an override being added at the same moment.
  perform pg_advisory_xact_lock(
    hashtextextended('feature_override:' || p_entity_type || ':' || p_entity_id::text || ':' || p_feature, 0)
  );

  select o.* into v_existing
  from public.feature_overrides o
  where o.entity_type = p_entity_type and o.entity_id = p_entity_id and o.feature = p_feature
  for update;

  if p_expected_updated_at is not null
     and (v_existing.id is null or v_existing.updated_at <> p_expected_updated_at) then
    raise exception 'This override changed since it was opened.'
      using errcode = 'P0001', hint = 'override_changed';
  end if;

  if coalesce(p_expect_absent, false) and v_existing.id is not null then
    raise exception 'This override changed since it was opened.'
      using errcode = 'P0001', hint = 'override_changed';
  end if;

  if p_enabled is null then
    if v_existing.id is not null then
      delete from public.feature_overrides o where o.id = v_existing.id;
      insert into public.plan_feature_audit (actor, action, entity_type, entity_id, feature, enabled, note)
      values (p_actor, 'override_cleared', p_entity_type, p_entity_id, p_feature, null, v_note);
    end if;
    return query select null::uuid, null::timestamptz;
    return;
  end if;

  if v_existing.id is not null
     and v_existing.enabled = p_enabled
     and v_existing.note is not distinct from v_note then
    return query select v_existing.id, v_existing.updated_at;
    return;
  end if;

  -- clock_timestamp(), not now(): each write gets its own version even when
  -- several land in one transaction (a set after a clear included).
  insert into public.feature_overrides as o (entity_type, entity_id, feature, enabled, note, set_by, updated_at)
  values (p_entity_type, p_entity_id, p_feature, p_enabled, v_note, p_actor, clock_timestamp())
  on conflict (entity_type, entity_id, feature) do update
    set enabled    = excluded.enabled,
        note       = excluded.note,
        set_by     = excluded.set_by,
        updated_at = excluded.updated_at
  returning o.* into v_saved;

  insert into public.plan_feature_audit (actor, action, entity_type, entity_id, feature, enabled, note)
  values (p_actor, 'override_set', p_entity_type, p_entity_id, p_feature, p_enabled, v_note);

  return query select v_saved.id, v_saved.updated_at;
end;
$$;

comment on function public.set_feature_override(text, uuid, text, boolean, text, uuid, timestamptz, boolean) is
  'Force on / force off (p_enabled) or clear (null) one feature for one entity, audited; p_expected_updated_at / p_expect_absent refuse a stale edit. HINTs: unknown_feature, override_entity_not_found, feature_not_user_scoped, override_changed. Service role only.';

revoke execute on function public.set_feature_override(text, uuid, text, boolean, text, uuid, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.set_feature_override(text, uuid, text, boolean, text, uuid, timestamptz, boolean) to service_role;

-- 9) A deleted entity takes its overrides along -----------------------------------
create or replace function private.delete_entity_feature_overrides()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.feature_overrides o
  where o.entity_type = tg_argv[0] and o.entity_id = old.id;
  return old;
end;
$$;

comment on function private.delete_entity_feature_overrides() is
  'Removes the deleted row''s feature_overrides; the entity type is the trigger argument.';

revoke execute on function private.delete_entity_feature_overrides() from public, anon, authenticated;

create trigger teams_delete_feature_overrides
  after delete on public.teams
  for each row execute function private.delete_entity_feature_overrides('team');

create trigger leagues_delete_feature_overrides
  after delete on public.leagues
  for each row execute function private.delete_entity_feature_overrides('league');

create trigger organizations_delete_feature_overrides
  after delete on public.organizations
  for each row execute function private.delete_entity_feature_overrides('organization');

create trigger auth_users_delete_feature_overrides
  after delete on auth.users
  for each row execute function private.delete_entity_feature_overrides('player');
