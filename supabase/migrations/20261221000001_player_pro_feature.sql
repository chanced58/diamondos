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
--     coverage carries none (source_type 'override'). Each row now names the
--     covered team (team_id), so grace can be traced to the team that earned it.
--   * public.player_pro_coverage_sources: grace per user and the team it was
--     earned through, stamped next to the per-user player_pro_coverage row
--     (whose meaning is unchanged).
--   * private.player_pro_forced_off_teams: the teams whose override chain
--     decides player_pro off.
--   * private.stamp_player_pro_coverage: stamps grace only for plan coverage,
--     per user (as before) and per user and team.
--   * public.player_pro_status: a player override (entity_type 'player',
--     entity_id the user) decides first, either way (source 'override'), then
--     own, roster, grace and none as before. Grace earned only through teams
--     now forced off for player_pro no longer counts, so a team Force off ends
--     Player Pro at once; grace earned through another team still does.
--
-- player_pro is in no tier at launch and no override exists, so nobody's
-- Player Pro changes when this is applied. private.run_stamp_player_pro_coverage
-- (20261215000002) calls the stamp by name and needs no change.

-- 0. Grace per team ------------------------------------------------------------------

create table public.player_pro_coverage_sources (
  user_id        uuid not null references auth.users (id) on delete cascade,
  team_id        uuid not null references public.teams (id) on delete cascade,
  covered_until  timestamptz not null,
  updated_at     timestamptz not null default now(),
  primary key (user_id, team_id)
);

comment on table public.player_pro_coverage_sources is
  'Until when a player keeps Player Pro earned through one team''s covering plans (the largest grace days of that team''s plans at each stamp, never moved earlier), written hourly by private.stamp_player_pro_coverage next to player_pro_coverage. player_pro_status ignores grace earned only through teams now forced off for player_pro. Service role only.';

create index idx_player_pro_coverage_sources_team on public.player_pro_coverage_sources (team_id);

alter table public.player_pro_coverage_sources enable row level security;
revoke all on public.player_pro_coverage_sources from anon, authenticated;

-- The given teams whose override chain (the team, its active leagues, their
-- organizations) decides player_pro off: the most specific level holding a
-- player_pro override decides, and on wins within that level, as
-- player_pro_covered_users decides it.
create or replace function private.player_pro_forced_off_teams(p_team_ids uuid[])
returns table (team_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  with chain as (
    select t.id as subject_id, c.level as chain_level, c.entity_type as chain_type, c.entity_id as chain_id
    from (select distinct x.id from unnest(p_team_ids) as x (id) where x.id is not null) t
    cross join lateral public.entity_override_chain('team', t.id) c
  ),
  hits as (
    select ch.subject_id, ch.chain_level, o.enabled,
           min(ch.chain_level) over (partition by ch.subject_id) as deciding_level
    from chain ch
    join public.feature_overrides o
      on o.entity_type = ch.chain_type
     and o.entity_id = ch.chain_id
     and o.feature = 'player_pro'
  )
  select h.subject_id
  from hits h
  where h.chain_level = h.deciding_level
  group by h.subject_id
  having not bool_or(h.enabled);
$$;

comment on function private.player_pro_forced_off_teams(uuid[]) is
  'The given teams whose override chain decides player_pro off (most specific level decides, on wins within a level).';

revoke execute on function private.player_pro_forced_off_teams(uuid[]) from public, anon, authenticated;
grant execute on function private.player_pro_forced_off_teams(uuid[]) to service_role;

-- 1. Live coverage ----------------------------------------------------------------

-- The output gains team_id, so the function is replaced, not redefined in place.
drop function if exists private.player_pro_covered_users(uuid[]);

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
  select distinct rs.user_id, ct.team_id, ct.grace_days, ct.source_type, ct.source_id, ct.source_name
  from covered_teams ct
  join roster_spots rs on rs.team_id = ct.team_id;
$$;

comment on function private.player_pro_covered_users(uuid[]) is
  'Users on an active roster of a team that Player Pro covers, one row per covered team (team_id) and covering source: a plan in the team''s chain with the add-on or a tier including player_pro (source_type team, league or organization, with its grace days), or a force-on override deciding for the team (source_type override, the overriding entity, grace days null). A force-off deciding for the team blocks every source. Null ids = everyone.';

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
  -- Grace per user and the team it was earned through.
  grace_sources as (
    select s.user_id, s.team_id, s.covered_until
    from public.player_pro_coverage_sources s
    where s.user_id = any (p_user_ids)
  ),
  forced_off as (
    select f.team_id
    from private.player_pro_forced_off_teams(
      array(select distinct gs.team_id from grace_sources gs where gs.covered_until > now())
    ) f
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
      -- Grace: the latest end among the teams that earned it, leaving out
      -- teams now forced off for player_pro; plus a per-user stamp no team's
      -- stamp accounts for (stamped before teams were recorded, or through a
      -- team since deleted), which still counts in full.
      greatest(
        (
          select max(gs.covered_until) from grace_sources gs
          where gs.user_id = ids.id
            and gs.covered_until > now()
            and gs.team_id not in (select fo.team_id from forced_off fo)
        ),
        (
          select g.covered_until from public.player_pro_coverage g
          where g.user_id = ids.id
            and g.covered_until > now()
            and g.covered_until > coalesce(
              (select max(gs.covered_until) from grace_sources gs where gs.user_id = ids.id),
              '-infinity'::timestamptz
            )
        )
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
  'Player Pro per user: override (a player-level override decides, either way, grace ignored), own (a player subscription), roster (a covering plan or team override, plans named team first, then league, then organization), grace (until grace_until; grace earned only through teams now forced off for player_pro does not count) or none. Service role only.';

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
  -- Only plan coverage earns grace; override coverage (null grace days) never
  -- does. Stamped per user and team (the team it was earned through), and per
  -- user as before; the count is of users.
  with covered as materialized (
    select c.user_id, c.team_id, c.grace_days
    from private.player_pro_covered_users() c
    where c.grace_days is not null
  ),
  per_team as (
    insert into public.player_pro_coverage_sources as s (user_id, team_id, covered_until, updated_at)
    select cv.user_id, cv.team_id, now() + make_interval(days => max(cv.grace_days)::int), now()
    from covered cv
    group by cv.user_id, cv.team_id
    on conflict (user_id, team_id) do update
      set covered_until = greatest(s.covered_until, excluded.covered_until),
          updated_at    = now()
    returning 1
  )
  insert into public.player_pro_coverage as g (user_id, covered_until, updated_at)
  select cv.user_id, now() + make_interval(days => max(cv.grace_days)::int), now()
  from covered cv
  group by cv.user_id
  on conflict (user_id) do update
    set covered_until = greatest(g.covered_until, excluded.covered_until),
        updated_at    = now();
  get diagnostics v_stamped = row_count;

  delete from public.player_pro_coverage
  where covered_until < now() - interval '30 days';
  delete from public.player_pro_coverage_sources
  where covered_until < now() - interval '30 days';

  return v_stamped;
end;
$$;

comment on function private.stamp_player_pro_coverage() is
  'Moves each plan-covered player''s grace end to now + the largest grace days of their covering plans (never earlier), per user (player_pro_coverage) and per user and team (player_pro_coverage_sources); override coverage earns none. Returns the users stamped. Prunes stamps ended over 30 days ago.';

revoke execute on function private.stamp_player_pro_coverage() from public, anon, authenticated;
grant execute on function private.stamp_player_pro_coverage() to service_role;

-- Record which team earned each player's current grace now, instead of at the
-- job's next run, so a Force off set right after this migration already applies.
select private.stamp_player_pro_coverage();
