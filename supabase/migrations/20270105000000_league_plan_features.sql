-- League tools on every paid league plan
-- (docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md).
--
-- 1. public.plan_league_features: what every paid league or organization plan
--    includes on top of its tier (LEAGUE_PLAN_FEATURES in @baseball/shared).
--    A team's own plan doesn't get these; its tier decides.
-- 2. public.resolve_entity_features (from 20261221000002) reads it. With no
--    override deciding, a team-level feature in that table is on when the
--    deciding plan is a paid one of a league or organization, and its source
--    is then 'league_plan' even if the tier includes it too: taking it off the
--    tier wouldn't take it from that entity, and the removal preview counts
--    'tier' rows.

-- 1. The table ------------------------------------------------------------------------
create table public.plan_league_features (
  feature  text primary key references public.plan_features (key) on delete cascade
);

comment on table public.plan_league_features is
  'Features every paid league or organization plan includes, whatever its tier (LEAGUE_PLAN_FEATURES in @baseball/shared). Service role only.';

alter table public.plan_league_features enable row level security;
revoke all on public.plan_league_features from anon, authenticated;

insert into public.plan_league_features (feature) values
  ('league_management');

-- 2. The resolver ---------------------------------------------------------------------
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
      else cv.subject_id is not null or tf.feature is not null or lf.feature is not null
    end,
    p.plan_tier,
    case
      when d.subject_id is not null and d.chain_level = 0 then 'override'
      when d.subject_id is not null then 'inherited_override'
      when cv.subject_id is not null and cv.by_tier then 'tier'
      when cv.subject_id is not null then 'addon'
      when lf.feature is not null then 'league_plan'
      when tf.feature is not null then 'tier'
      else 'none'
    end,
    case
      when d.subject_id is not null then d.chain_type
      when cv.subject_id is not null then cv.owner_type
      when tf.feature is not null or lf.feature is not null then p.plan_owner_type
    end,
    case
      when d.subject_id is not null then d.chain_id
      when cv.subject_id is not null then cv.owner_id
      when tf.feature is not null or lf.feature is not null then p.plan_owner_id
    end,
    case
      when d.subject_id is not null then d.chain_name
      when cv.subject_id is not null then cv.owner_name
      when tf.feature is not null or lf.feature is not null then p.plan_owner_name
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
  left join public.plan_league_features lf
    on lf.feature = cat.feature_key
   and cat.feature_scope = 'team'
   and p.plan_owner_type in ('league', 'organization')
   and p.plan_tier > 'free'
  order by s.subject_id, cat.sort_order;
end;
$$;

comment on function public.resolve_entity_features(text, uuid[]) is
  'Each catalog feature''s state for many entities of one type: enabled, the entity''s tier, and why (override, inherited_override, league_plan, tier, addon or none) with the deciding entity. A paid league or organization plan also includes the plan_league_features (league_plan). Person-level features of teams, leagues and organizations follow the plans that cover them (private.feature_covering_plans). Service role only.';

revoke execute on function public.resolve_entity_features(text, uuid[]) from public, anon, authenticated;
grant execute on function public.resolve_entity_features(text, uuid[]) to service_role;
