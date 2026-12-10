-- Admin search, and person-level features on the plan resolver
-- (docs/superpowers/specs/2026-12-10-plan-features-and-overrides-design.md, "Admin UI").
--
-- 1. public.admin_search_entities: one search across players, coaches, teams,
--    leagues and organizations for the platform admin "Find a customer" page,
--    with trigram indexes on the searched names.
-- 2. private.feature_covering_plans: the open plans that cover a person-level
--    feature for an entity (a tier that includes it, or for player_pro the
--    includes_player_pro add-on), over the same reach Player Pro coverage
--    uses. private.player_pro_covered_users (20261221000001) is rebuilt on it
--    with no change in behavior. public.entity_feature_covering_plans reads it
--    for many entities, for the matrix's removal preview.
-- 3. public.resolve_entity_features: a person-level feature (plan_features.scope
--    'user') of a team, league or organization with no deciding override is on
--    when a covering plan reaches it, so the admin pages agree with who
--    actually gets Player Pro. Team-level features are unchanged.
--
-- Everything is service role only: the web services check platform admin first.

-- 1. Search ---------------------------------------------------------------------------

-- pg_trgm is created by 20260220000001_enable_extensions in its default schema.
create extension if not exists pg_trgm;

create index if not exists idx_teams_name_trgm on public.teams using gin (name gin_trgm_ops);
create index if not exists idx_leagues_name_trgm on public.leagues using gin (name gin_trgm_ops);
create index if not exists idx_organizations_name_trgm on public.organizations using gin (name gin_trgm_ops);
create index if not exists idx_user_profiles_search_trgm
  on public.user_profiles using gin (first_name gin_trgm_ops, last_name gin_trgm_ops, email gin_trgm_ops);

-- Matches p_query case-insensitively and literally (\, % and _ are escaped,
-- so they are never wildcards) anywhere in:
--   player        a user with a non-guest players row or a recruiting profile:
--                 first, last or full name, email, handle; subtitle '@handle',
--                 else the first (by name) team of an active roster spot
--   coach         a user with an active head_coach, assistant_coach or
--                 athletic_director seat: first, last or full name, email;
--                 subtitle 'Coach of N teams'
--   team          name; subtitle its first (by name) active league
--   league        name or slug; subtitle its organization
--   organization  name or slug; no subtitle
-- entity_id is the user id for player and coach, so a user who plays and
-- coaches is two rows. p_types limits the types (null = all; an unknown type
-- is refused with 22023). A query under 2 characters returns nothing.
-- Ordered by name (case-insensitively), then type, then id; total_count is
-- every match, whatever the page. p_limit is held to 1–100, p_offset to ≥ 0.
create or replace function public.admin_search_entities(
  p_query   text,
  p_types   text[] default null,
  p_limit   integer default 25,
  p_offset  integer default 0
)
returns table (
  entity_type  text,
  entity_id    uuid,
  name         text,
  subtitle     text,
  total_count  bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_query    text := btrim(coalesce(p_query, ''));
  v_types    text[] := coalesce(p_types, array['player', 'coach', 'team', 'league', 'organization']);
  v_limit    integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset   integer := greatest(coalesce(p_offset, 0), 0);
  v_pattern  text;
begin
  if exists (
    select 1 from unnest(v_types) as t (type_name)
    where t.type_name is null or t.type_name not in ('player', 'coach', 'team', 'league', 'organization')
  ) then
    raise exception 'Unknown entity type.' using errcode = '22023';
  end if;

  if char_length(v_query) < 2 then
    return;
  end if;

  v_pattern := '%' || replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
  -- People whose name or email matches (players and coaches), and users
  -- whose handle matches (players only).
  with profile_matches as (
    select up.id as user_id
    from public.user_profiles up
    where ('player' = any (v_types) or 'coach' = any (v_types))
      and (
        up.first_name ilike v_pattern escape '\'
        or up.last_name ilike v_pattern escape '\'
        or (up.first_name || ' ' || up.last_name) ilike v_pattern escape '\'
        or up.email ilike v_pattern escape '\'
      )
  ),
  handle_matches as (
    select pp.user_id
    from public.player_profiles pp
    where 'player' = any (v_types)
      and pp.handle ilike v_pattern escape '\'
  ),
  -- Named as entity_override_chain names a player: the profile name, else the email.
  named_users as (
    select mu.user_id,
           mu.user_id in (select pm.user_id from profile_matches pm) as profile_match,
           coalesce(nullif(btrim(coalesce(up.first_name, '') || ' ' || coalesce(up.last_name, '')), ''), u.email, '') as user_name
    from (select pm.user_id from profile_matches pm union select hm.user_id from handle_matches hm) mu
    join auth.users u on u.id = mu.user_id
    left join public.user_profiles up on up.id = mu.user_id
  ),
  player_rows as (
    select 'player'::text as row_type, nu.user_id as row_id, nu.user_name as row_name,
           coalesce(
             '@' || pp.handle,
             (
               select t.name
               from public.players pl
               join public.player_team_memberships m on m.player_id = pl.id and m.is_active
               join public.teams t on t.id = m.team_id
               where pl.user_id = nu.user_id and not pl.is_guest_only
               order by t.name, t.id
               limit 1
             )
           ) as row_subtitle
    from named_users nu
    left join public.player_profiles pp on pp.user_id = nu.user_id
    where 'player' = any (v_types)
      and (
        pp.user_id is not null
        or exists (
          select 1 from public.players pl
          where pl.user_id = nu.user_id and not pl.is_guest_only
        )
      )
  ),
  coach_rows as (
    select 'coach'::text as row_type, nu.user_id as row_id, nu.user_name as row_name,
           'Coach of ' || c.team_count || case when c.team_count = 1 then ' team' else ' teams' end as row_subtitle
    from named_users nu
    cross join lateral (
      select count(distinct tm.team_id) as team_count
      from public.team_members tm
      where tm.user_id = nu.user_id
        and tm.is_active
        and tm.role in ('head_coach', 'assistant_coach', 'athletic_director')
    ) c
    where 'coach' = any (v_types)
      and nu.profile_match
      and c.team_count > 0
  ),
  team_rows as (
    select 'team'::text as row_type, t.id as row_id, t.name as row_name,
           (
             select l.name
             from public.league_members lm
             join public.leagues l on l.id = lm.league_id
             where lm.team_id = t.id and lm.is_active
             order by l.name, l.id
             limit 1
           ) as row_subtitle
    from public.teams t
    where 'team' = any (v_types)
      and t.name ilike v_pattern escape '\'
  ),
  league_rows as (
    select 'league'::text as row_type, l.id as row_id, l.name as row_name, o.name as row_subtitle
    from public.leagues l
    left join public.organizations o on o.id = l.organization_id
    where 'league' = any (v_types)
      and (l.name ilike v_pattern escape '\' or l.slug ilike v_pattern escape '\')
  ),
  organization_rows as (
    select 'organization'::text as row_type, o.id as row_id, o.name as row_name, null::text as row_subtitle
    from public.organizations o
    where 'organization' = any (v_types)
      and (o.name ilike v_pattern escape '\' or o.slug ilike v_pattern escape '\')
  ),
  all_rows as (
    select * from player_rows
    union all select * from coach_rows
    union all select * from team_rows
    union all select * from league_rows
    union all select * from organization_rows
  )
  select r.row_type, r.row_id, r.row_name, r.row_subtitle, count(*) over ()
  from all_rows r
  order by lower(r.row_name), r.row_type, r.row_id
  limit v_limit
  offset v_offset;
end;
$$;

comment on function public.admin_search_entities(text, text[], integer, integer) is
  'Platform admin search across players and coaches (entity_id = user id), teams, leagues and organizations: literal, case-insensitive match on names, email, handle and slug; ordered by name then type; total_count = every match. Service role only.';

revoke execute on function public.admin_search_entities(text, text[], integer, integer) from public, anon, authenticated;
grant execute on function public.admin_search_entities(text, text[], integer, integer) to service_role;

-- 2. Covering plans ------------------------------------------------------------------

-- The open plans (active or trial) that reach an entity and cover p_feature
-- for its rosters: a tier (enterprise read as pro) that includes the feature,
-- or, for player_pro, the includes_player_pro add-on. The reach is the
-- entity's override chain (a team, its active leagues, their organizations; a
-- league and its organization; an organization), plus, for an organization
-- with exactly one league, that league (whose plan is the organization's).
-- level is the chain level (0 = the entity itself); tier is the plan's tier
-- (enterprise read as pro); by_tier says the tier covers it, by_addon that the
-- add-on does (both can be true).
create or replace function private.feature_covering_plans(p_entity_type text, p_entity_id uuid, p_feature text)
returns table (
  level        integer,
  owner_type   text,
  owner_id     uuid,
  owner_name   text,
  tier         public.subscription_tier,
  grace_days   smallint,
  by_tier      boolean,
  by_addon     boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with reach as (
    select c.level, c.entity_type, c.entity_id, c.name
    from public.entity_override_chain(p_entity_type, p_entity_id) c
    where c.entity_type in ('team', 'league', 'organization')
    union
    select 1, 'league', l.id, l.name
    from public.leagues l
    where p_entity_type = 'organization'
      and l.organization_id = p_entity_id
      and (select count(*) from public.leagues l2 where l2.organization_id = p_entity_id) = 1
  ),
  plans as (
    select r.level, r.entity_type, r.entity_id, r.name, private.effective_tier(s.tier) as plan_tier,
           s.player_pro_grace_days, s.includes_player_pro,
           exists (
             select 1 from public.plan_tier_features tf
             where tf.tier = private.effective_tier(s.tier)
               and tf.feature = p_feature
           ) as tier_includes
    from reach r
    join public.subscriptions s
      on s.status in ('active', 'trial')
     and (
       (r.entity_type = 'team' and s.entity_type = 'team' and s.team_id = r.entity_id)
       or (r.entity_type = 'league' and s.entity_type = 'league' and s.league_id = r.entity_id)
       or (r.entity_type = 'organization' and s.entity_type = 'organization' and s.organization_id = r.entity_id)
     )
  )
  select p.level, p.entity_type, p.entity_id, p.name, p.plan_tier, p.player_pro_grace_days, p.tier_includes,
         p_feature = 'player_pro' and p.includes_player_pro
  from plans p
  where p.tier_includes
     or (p_feature = 'player_pro' and p.includes_player_pro);
$$;

comment on function private.feature_covering_plans(text, uuid, text) is
  'Open plans reaching an entity (its override chain, plus a one-league organization''s league) that cover a person-level feature: by tier, or the includes_player_pro add-on for player_pro. One row per plan with its owner, chain level, tier, grace days, by_tier and by_addon.';

revoke execute on function private.feature_covering_plans(text, uuid, text) from public, anon, authenticated;
grant execute on function private.feature_covering_plans(text, uuid, text) to service_role;

-- private.feature_covering_plans for many existing teams, leagues or
-- organizations at once (an unknown id gives no rows), so the plan matrix can
-- tell which entities keep a person-level feature once a tier stops including
-- it: those with a covering plan left (an add-on, or a plan on another tier).
create or replace function public.entity_feature_covering_plans(
  p_entity_type  text,
  p_entity_ids   uuid[],
  p_feature      text
)
returns table (
  entity_id    uuid,
  owner_type   text,
  owner_id     uuid,
  owner_name   text,
  tier         public.subscription_tier,
  grace_days   smallint,
  by_tier      boolean,
  by_addon     boolean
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
  select ids.id, cp.owner_type, cp.owner_id, cp.owner_name, cp.tier, cp.grace_days, cp.by_tier, cp.by_addon
  from (select distinct x.id from unnest(p_entity_ids) as x (id) where x.id is not null) ids
  cross join lateral private.feature_covering_plans(p_entity_type, ids.id, p_feature) cp
  order by ids.id, cp.level, cp.owner_name, cp.owner_id;
end;
$$;

comment on function public.entity_feature_covering_plans(text, uuid[], text) is
  'Every open plan covering a person-level feature for each given team, league or organization (private.feature_covering_plans): owner, tier, grace days, by_tier, by_addon. Service role only.';

revoke execute on function public.entity_feature_covering_plans(text, uuid[], text) from public, anon, authenticated;
grant execute on function public.entity_feature_covering_plans(text, uuid[], text) to service_role;

-- Player Pro coverage on the shared definition: the same plans as before (the
-- team's chain, the add-on or a tier including player_pro), the same override
-- rule and the same output.
create or replace function private.player_pro_covered_users(p_user_ids uuid[] default null)
returns table (
  user_id     uuid,
  team_id     uuid,
  grace_days  smallint,
  source_type text,
  source_id   uuid,
  source_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  -- Users' qualifying roster spots: active membership, active non-guest
  -- player record linked to an account.
  with roster_spots as (
    select pl.user_id, m.team_id
    from public.player_team_memberships m
    join public.players pl on pl.id = m.player_id
    where m.is_active
      and pl.user_id is not null
      and pl.is_active
      and not pl.is_guest_only
      and (p_user_ids is null or pl.user_id = any (p_user_ids))
  ),
  roster_teams as (
    select distinct rs.team_id from roster_spots rs
  ),
  chain as (
    select t.team_id, c.level as chain_level, c.entity_type as chain_type,
           c.entity_id as chain_id, c.name as chain_name
    from roster_teams t
    cross join lateral public.entity_override_chain('team', t.team_id) c
  ),
  -- player_pro overrides along each team's chain; the most specific level
  -- holding one decides, and on wins within that level.
  override_hits as (
    select ch.*, o.enabled,
           min(ch.chain_level) over (partition by ch.team_id) as deciding_level
    from chain ch
    join public.feature_overrides o
      on o.entity_type = ch.chain_type
     and o.entity_id = ch.chain_id
     and o.feature = 'player_pro'
  ),
  team_overrides as (
    select h.team_id, bool_or(h.enabled) as forced_on
    from override_hits h
    where h.chain_level = h.deciding_level
    group by h.team_id
  ),
  -- The overriding entity named for a force-on: first by name among those at
  -- the deciding level that force it on.
  override_coverage as (
    select distinct on (h.team_id)
           h.team_id, h.chain_type, h.chain_id, h.chain_name
    from override_hits h
    join team_overrides tov on tov.team_id = h.team_id and tov.forced_on
    where h.chain_level = h.deciding_level
      and h.enabled
    order by h.team_id, h.chain_name, h.chain_id
  ),
  plan_coverage as (
    select t.team_id, cp.grace_days, cp.owner_type as source_type, cp.owner_id as source_id,
           cp.owner_name as source_name
    from roster_teams t
    cross join lateral private.feature_covering_plans('team', t.team_id, 'player_pro') cp
  ),
  covered_teams as (
    select pc.team_id, pc.grace_days, pc.source_type, pc.source_id, pc.source_name
    from plan_coverage pc
    where not exists (
      select 1 from team_overrides tov
      where tov.team_id = pc.team_id and not tov.forced_on
    )
    union all
    select oc.team_id, null::smallint, 'override', oc.chain_id, oc.chain_name
    from override_coverage oc
  )
  select distinct rs.user_id, ct.team_id, ct.grace_days, ct.source_type, ct.source_id, ct.source_name
  from covered_teams ct
  join roster_spots rs on rs.team_id = ct.team_id;
$$;

comment on function private.player_pro_covered_users(uuid[]) is
  'Users on an active roster of a team that Player Pro covers, one row per covered team (team_id) and covering source: a plan in the team''s chain with the add-on or a tier including player_pro (source_type team, league or organization, with its grace days; private.feature_covering_plans), or a force-on override deciding for the team (source_type override, the overriding entity, grace days null). A force-off deciding for the team blocks every source. Null ids = everyone.';

revoke execute on function private.player_pro_covered_users(uuid[]) from public, anon, authenticated;
grant execute on function private.player_pro_covered_users(uuid[]) to service_role;

-- 3. The resolver ------------------------------------------------------------------

-- As in 20261221000000, except for person-level features (scope 'user') of a
-- team, league or organization: with no deciding override, the feature is on
-- when a covering plan reaches the entity (private.feature_covering_plans),
-- source 'tier' when a covering plan's tier includes it, else 'addon', named
-- after that plan's owner (covering tiers before add-ons, then the most
-- specific: the entity itself, then league, then organization; then by name).
-- A player still has only its own overrides.
-- source: override (on the entity itself), inherited_override, tier, addon or none.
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
    select f.key as feature_key, f.scope as feature_scope, f.sort_order
    from public.plan_features f
    where p_entity_type <> 'player' or f.scope = 'user'
  ),
  -- The plan named for each person-level feature a plan covers (teams,
  -- leagues and organizations only).
  covered as (
    select distinct on (s.subject_id, cat.feature_key)
           s.subject_id, cat.feature_key as covered_feature, cp.by_tier,
           cp.owner_type, cp.owner_id, cp.owner_name
    from subjects s
    cross join offered cat
    cross join lateral private.feature_covering_plans(p_entity_type, s.subject_id, cat.feature_key) cp
    where p_entity_type <> 'player'
      and cat.feature_scope = 'user'
    order by s.subject_id, cat.feature_key, cp.by_tier desc, cp.level, cp.owner_name, cp.owner_id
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
    case
      when d.subject_id is not null then d.result
      else cv.subject_id is not null or tf.feature is not null
    end,
    p.plan_tier,
    case
      when d.subject_id is not null and d.chain_level = 0 then 'override'
      when d.subject_id is not null then 'inherited_override'
      when cv.subject_id is not null and cv.by_tier then 'tier'
      when cv.subject_id is not null then 'addon'
      when tf.feature is not null then 'tier'
      else 'none'
    end,
    case
      when d.subject_id is not null then d.chain_type
      when cv.subject_id is not null then cv.owner_type
      when tf.feature is not null then p.plan_owner_type
    end,
    case
      when d.subject_id is not null then d.chain_id
      when cv.subject_id is not null then cv.owner_id
      when tf.feature is not null then p.plan_owner_id
    end,
    case
      when d.subject_id is not null then d.chain_name
      when cv.subject_id is not null then cv.owner_name
      when tf.feature is not null then p.plan_owner_name
    end
  from subjects s
  join plans p on p.subject_id = s.subject_id
  cross join offered cat
  left join decided d on d.subject_id = s.subject_id and d.hit_feature = cat.feature_key
  left join covered cv on cv.subject_id = s.subject_id and cv.covered_feature = cat.feature_key
  left join public.plan_tier_features tf
    on tf.tier = p.plan_tier
   and tf.feature = cat.feature_key
   and cat.feature_scope = 'team'
   and p_entity_type <> 'player'
  order by s.subject_id, cat.sort_order;
end;
$$;

comment on function public.resolve_entity_features(text, uuid[]) is
  'Each catalog feature''s state for many entities of one type: enabled, the entity''s tier, and why (override, inherited_override, tier, addon or none) with the deciding entity. Person-level features of teams, leagues and organizations follow the plans that cover them (private.feature_covering_plans). Service role only.';

revoke execute on function public.resolve_entity_features(text, uuid[]) from public, anon, authenticated;
grant execute on function public.resolve_entity_features(text, uuid[]) to service_role;
