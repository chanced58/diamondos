-- Player Pro on the plan feature resolver
-- (docs/superpowers/specs/2026-12-10-plan-features-and-overrides-design.md, "Player Pro" and "Grace").
--
-- Rebuilds the three Player Pro functions of 20261215000000 on top of
-- 20261221000000_plan_features.sql, so Player Pro is governed like every
-- other feature while today's sources keep working:
--
--   * private.player_pro_covered_users: a team is covered when its override
--     chain (entity_override_chain: the team, its active leagues, their
--     organizations; the most specific level holding a player_pro override
--     decides, on winning within a level) forces it on, or, unless that chain
--     forces it off, when any plan in the chain (the team's own open plan,
--     each active league's own plan, each such league's organization plan)
--     has the includes_player_pro add-on or a tier that includes player_pro
--     (plan_tier_features). A force-off blocks every source, the add-on
--     included. Plan coverage carries the plan's grace days; override
--     coverage carries none (source_type 'override').
--   * private.stamp_player_pro_coverage: stamps grace only for plan coverage.
--   * public.player_pro_status: a player override (entity_type 'player',
--     entity_id the user) decides first, either way (source 'override'), then
--     own, roster, grace and none as before.
--
-- player_pro is in no tier at launch and no override exists, so nobody's
-- Player Pro changes when this is applied. private.run_stamp_player_pro_coverage
-- (20261215000002) calls the stamp by name and needs no change.

-- 1. Live coverage ----------------------------------------------------------------

create or replace function private.player_pro_covered_users(p_user_ids uuid[] default null)
returns table (
  user_id     uuid,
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
  chain as (
    select t.team_id, c.level as chain_level, c.entity_type as chain_type,
           c.entity_id as chain_id, c.name as chain_name
    from (select distinct rs.team_id from roster_spots rs) t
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
  -- Open plans of the chain's entities that cover their rosters: the add-on,
  -- or a tier (enterprise read as pro) that includes player_pro.
  covering_plans as (
    select s.entity_type, s.team_id, s.league_id, s.organization_id, s.player_pro_grace_days
    from public.subscriptions s
    where s.status in ('active', 'trial')
      and s.entity_type in ('team', 'league', 'organization')
      and (
        s.includes_player_pro
        or exists (
          select 1 from public.plan_tier_features tf
          where tf.tier = private.effective_tier(s.tier)
            and tf.feature = 'player_pro'
        )
      )
  ),
  plan_coverage as (
    select ch.team_id, cp.player_pro_grace_days as grace_days,
           ch.chain_type as source_type, ch.chain_id as source_id, ch.chain_name as source_name
    from chain ch
    join covering_plans cp on cp.entity_type = 'team' and cp.team_id = ch.chain_id
    where ch.chain_type = 'team'
    union all
    select ch.team_id, cp.player_pro_grace_days, ch.chain_type, ch.chain_id, ch.chain_name
    from chain ch
    join covering_plans cp on cp.entity_type = 'league' and cp.league_id = ch.chain_id
    where ch.chain_type = 'league'
    union all
    select ch.team_id, cp.player_pro_grace_days, ch.chain_type, ch.chain_id, ch.chain_name
    from chain ch
    join covering_plans cp on cp.entity_type = 'organization' and cp.organization_id = ch.chain_id
    where ch.chain_type = 'organization'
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
  select distinct rs.user_id, ct.grace_days, ct.source_type, ct.source_id, ct.source_name
  from covered_teams ct
  join roster_spots rs on rs.team_id = ct.team_id;
$$;

comment on function private.player_pro_covered_users(uuid[]) is
  'Users on an active roster of a team that Player Pro covers, one row per covering source: a plan in the team''s chain with the add-on or a tier including player_pro (source_type team, league or organization, with its grace days), or a force-on override deciding for the team (source_type override, the overriding entity, grace days null). A force-off deciding for the team blocks every source. Null ids = everyone.';

revoke execute on function private.player_pro_covered_users(uuid[]) from public, anon, authenticated;
grant execute on function private.player_pro_covered_users(uuid[]) to service_role;

-- 2. Status ------------------------------------------------------------------------

create or replace function public.player_pro_status(p_user_ids uuid[])
returns table (
  user_id     uuid,
  is_pro      boolean,
  source      text,
  source_name text,
  grace_until timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with ids as (
    select distinct u.id from unnest(p_user_ids) as u(id) where u.id is not null
  ),
  player_override as (
    select o.entity_id as user_id, o.enabled
    from public.feature_overrides o
    where o.entity_type = 'player'
      and o.feature = 'player_pro'
      and o.entity_id = any (p_user_ids)
  ),
  covered as (
    select * from private.player_pro_covered_users(p_user_ids)
  ),
  resolved as (
    select
      ids.id,
      po.enabled as override_enabled,
      exists (
        select 1 from public.subscriptions s
        where s.user_id = ids.id
          and s.entity_type = 'player'
          and s.status in ('active', 'trial')
      ) as owns,
      (
        select c.source_name from covered c
        where c.user_id = ids.id
        order by case c.source_type when 'team' then 0 when 'league' then 1 when 'organization' then 2 else 3 end,
                 c.source_name
        limit 1
      ) as roster_name,
      (
        select g.covered_until from public.player_pro_coverage g
        where g.user_id = ids.id and g.covered_until > now()
      ) as grace_until
    from ids
    left join player_override po on po.user_id = ids.id
  )
  select
    r.id,
    case
      when r.override_enabled is not null then r.override_enabled
      else r.owns or r.roster_name is not null or r.grace_until is not null
    end,
    case
      when r.override_enabled is not null then 'override'
      when r.owns then 'own'
      when r.roster_name is not null then 'roster'
      when r.grace_until is not null then 'grace'
      else 'none'
    end,
    case when r.override_enabled is null and not r.owns then r.roster_name end,
    case when r.override_enabled is null and not r.owns and r.roster_name is null then r.grace_until end
  from resolved r;
$$;

comment on function public.player_pro_status(uuid[]) is
  'Player Pro per user: override (a player-level override decides, either way, grace ignored), own (a player subscription), roster (a covering plan or team override, plans named team first, then league, then organization), grace (until grace_until) or none. Service role only.';

revoke execute on function public.player_pro_status(uuid[]) from public, anon, authenticated;
grant execute on function public.player_pro_status(uuid[]) to service_role;

-- 3. The hourly stamp ----------------------------------------------------------------

create or replace function private.stamp_player_pro_coverage()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stamped integer;
begin
  -- Only plan coverage earns grace; override coverage (null grace days) never does.
  insert into public.player_pro_coverage as g (user_id, covered_until, updated_at)
  select c.user_id, now() + make_interval(days => max(c.grace_days)::int), now()
  from private.player_pro_covered_users() c
  where c.grace_days is not null
  group by c.user_id
  on conflict (user_id) do update
    set covered_until = greatest(g.covered_until, excluded.covered_until),
        updated_at    = now();
  get diagnostics v_stamped = row_count;

  delete from public.player_pro_coverage
  where covered_until < now() - interval '30 days';

  return v_stamped;
end;
$$;

comment on function private.stamp_player_pro_coverage() is
  'Moves each plan-covered player''s grace end to now + the largest grace days of their covering plans (never earlier); override coverage earns none. Prunes stamps ended over 30 days ago.';

revoke execute on function private.stamp_player_pro_coverage() from public, anon, authenticated;
grant execute on function private.stamp_player_pro_coverage() to service_role;
