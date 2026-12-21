-- What a plan change would do, before anyone makes it
-- (docs/superpowers/specs/2026-12-20-self-serve-billing-design.md, "Working out
-- what changes" and "When the team count changes").
--
-- public.billable_teams(organization)
--   The teams an organization's bill counts, and the ones it doesn't with the
--   reason. The one count behind the billing page, the review step and the charge.
--
-- public.preview_plan_change(entity type, entity, tier, Player Pro add-on)
--   Applies the change through set_subscription_plan, so the plan rules and
--   redirects are the real ones, reads the feature resolver before and after,
--   and rolls the write back: the change happens in a plpgsql block that ends
--   by raising an exception the function catches itself. Free means status
--   'cancelled', so a team falls back to its league's plan.
--   The resolver covers person-level features too (20261221000002), so turning
--   the add-on on or off shows as player_pro gained or lost, besides the
--   player counts.
--
-- private.plan_change_state is the reading taken on each side. Nothing here
-- changes a table; everything is service role only (the web services authorize).

-- 1. The teams a bill counts. ----------------------------------------------------

create or replace function public.billable_teams(p_organization_id uuid)
returns table (
  team_id      uuid,
  team_name    text,
  league_id    uuid,
  league_name  text,
  counted      boolean,
  reason       text
)
language sql
stable
security definer
set search_path = ''
as $$
  with org_leagues as (
    select l.id, l.name,
           -- With one league, the league's record is the organization's plan.
           count(*) over () >= 2 and exists (
             select 1 from public.subscriptions s
             where s.league_id = l.id
               and s.status in ('active', 'trial')
               and s.tier <> 'free'
           ) as pays_its_own
    from public.leagues l
    where l.organization_id = p_organization_id
  ),
  -- One row per team, under a league the organization's bill covers when it
  -- has one: only a team whose every league pays its own is left to them.
  placed as (
    select distinct on (t.id)
           t.id, t.name, ol.id as placed_league_id, ol.name as placed_league_name, ol.pays_its_own,
           -- A team's own record replaces the organization's plan, whatever its tier.
           exists (
             select 1 from public.subscriptions s
             where s.team_id = t.id
               and s.status in ('active', 'trial')
           ) as has_own_plan
    from org_leagues ol
    join public.league_members lm on lm.league_id = ol.id and lm.is_active
    join public.teams t on t.id = lm.team_id
    order by t.id, ol.pays_its_own, ol.name, ol.id
  )
  select p.id, p.name, p.placed_league_id, p.placed_league_name,
         not (p.has_own_plan or p.pays_its_own),
         case
           when p.has_own_plan then 'own_plan'
           when p.pays_its_own then 'league_plan'
         end
  from placed p
  order by p.pays_its_own, p.placed_league_name, p.placed_league_id, p.name, p.id;
$$;

comment on function public.billable_teams(uuid) is
  'The active member teams of an organization''s leagues, one row each: counted on its bill, or not because the team has an active or trial record of its own (own_plan) or, in an organization of two or more leagues, every league it is in there has its own paid plan (league_plan). Service role only.';

revoke execute on function public.billable_teams(uuid) from public, anon, authenticated;
grant execute on function public.billable_teams(uuid) to service_role;

-- 2. One reading of the resolver. ------------------------------------------------

create or replace function private.plan_change_state(
  p_organization_ids uuid[],
  p_league_ids       uuid[],
  p_team_ids         uuid[]
)
returns table (
  entity_type  text,
  entity_id    uuid,
  tier         public.subscription_tier,
  features     text[],
  overridden   text[]
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.entity_type, r.entity_id, r.tier,
         coalesce(array_agg(r.feature order by f.sort_order, f.key) filter (where r.enabled), '{}'),
         coalesce(array_agg(r.feature order by f.sort_order, f.key)
           filter (where r.enabled and r.source in ('override', 'inherited_override')), '{}')
  from (
    select 'organization'::text as entity_type, o.entity_id, o.tier, o.feature, o.enabled, o.source
    from public.resolve_entity_features('organization', p_organization_ids) o
    union all
    select 'league', l.entity_id, l.tier, l.feature, l.enabled, l.source
    from public.resolve_entity_features('league', p_league_ids) l
    union all
    select 'team', t.entity_id, t.tier, t.feature, t.enabled, t.source
    from public.resolve_entity_features('team', p_team_ids) t
  ) r
  join public.plan_features f on f.key = r.feature
  group by r.entity_type, r.entity_id, r.tier;
$$;

comment on function private.plan_change_state(uuid[], uuid[], uuid[]) is
  'The tier and enabled features (catalog order) of the given organizations, leagues and teams, and which of those features an override gives. Read before and after the change in preview_plan_change.';

revoke execute on function private.plan_change_state(uuid[], uuid[], uuid[]) from public, anon, authenticated;
grant execute on function private.plan_change_state(uuid[], uuid[], uuid[]) to service_role;

-- 3. The preview. ----------------------------------------------------------------

create or replace function public.preview_plan_change(
  p_entity_type  text,
  p_entity_id    uuid,
  p_tier         public.subscription_tier,
  p_player_pro   boolean
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_organization_ids uuid[] := '{}';
  v_league_ids       uuid[] := '{}';
  v_team_ids         uuid[] := '{}';
  v_user_ids         uuid[];
  v_before           jsonb;
  v_after            jsonb;
  v_players_before   uuid[];
  v_players_after    uuid[];
  v_players_losing   integer;
  v_changes          jsonb;
  v_kept             jsonb;
  v_hint             text;
  v_detail           text;
begin
  -- What the change reaches: a team is itself; a league, itself and its active
  -- member teams; an organization, itself, its leagues and their active member
  -- teams. An unknown entity reaches nothing and is refused by the write below.
  if p_entity_type = 'team' then
    v_team_ids := array[p_entity_id];
  elsif p_entity_type = 'league' then
    v_league_ids := array[p_entity_id];
  elsif p_entity_type = 'organization' then
    v_organization_ids := array[p_entity_id];
    v_league_ids := array(select l.id from public.leagues l where l.organization_id = p_entity_id);
  end if;
  if p_entity_type in ('league', 'organization') then
    v_team_ids := array(
      select distinct lm.team_id
      from public.league_members lm
      where lm.league_id = any (v_league_ids)
        and lm.is_active
        and lm.team_id is not null
    );
  end if;
  -- The accounts on the reached teams' rosters, so coverage is worked out for
  -- them and not for every player on the platform.
  v_user_ids := array(
    select distinct pl.user_id
    from public.player_team_memberships m
    join public.players pl on pl.id = m.player_id
    where m.team_id = any (v_team_ids)
      and m.is_active
      and pl.user_id is not null
      and pl.is_active
      and not pl.is_guest_only
  );

  select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) into v_before
  from private.plan_change_state(v_organization_ids, v_league_ids, v_team_ids) s;
  v_players_before := array(
    select distinct c.user_id
    from private.player_pro_covered_users(v_user_ids) c
    where c.team_id = any (v_team_ids)
  );

  begin
    perform public.set_subscription_plan(
      p_entity_type,
      p_entity_id,
      p_tier,
      case when p_tier = 'free' then 'cancelled' else 'active' end::public.subscription_status,
      jsonb_build_object('includes_player_pro', p_player_pro)
    );

    -- New statements, so they see the write.
    select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) into v_after
    from private.plan_change_state(v_organization_ids, v_league_ids, v_team_ids) s;
    v_players_after := array(
      select distinct c.user_id
      from private.player_pro_covered_users(v_user_ids) c
      where c.team_id = any (v_team_ids)
    );
    -- Everyone in v_players_before had a live source (roster, own or override)
    -- before the write. Those now down to grace or nothing lose Player Pro;
    -- one still covered through a team outside the change, by their own
    -- subscription or by a player override (on, or already off) does not.
    select count(*) into v_players_losing
    from public.player_pro_status(v_players_before) ps
    where ps.source in ('grace', 'none');

    raise exception 'preview' using errcode = 'P0001', hint = 'plan_preview_rollback';
  exception when others then
    -- The block's writes are undone; plpgsql variables keep their values.
    get stacked diagnostics v_hint = pg_exception_hint, v_detail = pg_exception_detail;
    if v_hint in ('leagues_have_paid_plans', 'organization_plan_required') then
      return jsonb_build_object(
        'refusal', jsonb_build_object('hint', v_hint, 'detail', nullif(v_detail, '')),
        'changes', '[]'::jsonb,
        'kept', '[]'::jsonb,
        'players_before', cardinality(v_players_before),
        'players_after', cardinality(v_players_before),
        'players_losing', 0
      );
    elsif v_hint is distinct from 'plan_preview_rollback' then
      raise;
    end if;
  end;

  -- The organization first, then leagues, then teams, each by name.
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'entity_type', d.entity_type,
             'entity_id', d.entity_id,
             'name', d.name,
             'tier_before', d.tier_before,
             'tier_after', d.tier_after,
             'gained', to_jsonb(d.gained),
             'lost', to_jsonb(d.lost)
           )
           order by array_position(array['organization', 'league', 'team'], d.entity_type), d.name, d.entity_id
         ), '[]'::jsonb)
  into v_changes
  from (
    select b.entity_type, b.entity_id, b.tier as tier_before, a.tier as tier_after,
           case b.entity_type
             when 'organization' then (select o.name from public.organizations o where o.id = b.entity_id)
             when 'league' then (select l.name from public.leagues l where l.id = b.entity_id)
             else (select t.name from public.teams t where t.id = b.entity_id)
           end as name,
           array(
             select x.feature from unnest(a.features) with ordinality as x (feature, n)
             where x.feature <> all (b.features)
             order by x.n
           ) as gained,
           array(
             select x.feature from unnest(b.features) with ordinality as x (feature, n)
             where x.feature <> all (a.features)
             order by x.n
           ) as lost
    from jsonb_to_recordset(v_before) as b (entity_type text, entity_id uuid, tier text, features text[])
    join jsonb_to_recordset(v_after) as a (entity_type text, entity_id uuid, tier text, features text[])
      on a.entity_type = b.entity_type and a.entity_id = b.entity_id
  ) d
  where d.tier_before <> d.tier_after
     or cardinality(d.gained) > 0
     or cardinality(d.lost) > 0;

  -- What overrides give the entity after the change. A one-league
  -- organization's plan is its league's, and the league's overrides don't
  -- reach the organization's own row, so they are added. Not
  -- custom_registration_form: only the organization's is ever checked
  -- (requireOrganizationFeature), so a league override of it does nothing.
  select coalesce(jsonb_agg(f.key order by f.sort_order, f.key), '[]'::jsonb) into v_kept
  from public.plan_features f
  where exists (
    select 1
    from jsonb_to_recordset(v_after) as a (entity_type text, entity_id uuid, overridden text[])
    where f.key = any (a.overridden)
      and (
        (a.entity_type = p_entity_type and a.entity_id = p_entity_id)
        or (
          p_entity_type = 'organization'
          and cardinality(v_league_ids) = 1
          and a.entity_type = 'league'
          and f.key <> 'custom_registration_form'
        )
      )
  );

  return jsonb_build_object(
    'refusal', null,
    'changes', v_changes,
    'kept', v_kept,
    'players_before', cardinality(v_players_before),
    'players_after', cardinality(v_players_after),
    'players_losing', v_players_losing
  );
end;
$$;

comment on function public.preview_plan_change(text, uuid, public.subscription_tier, boolean) is
  'What setting this plan (Free = cancelled) and Player Pro add-on would do, with nothing written: refusal {hint, detail, null when there is none} when the plan rules refuse it (leagues_have_paid_plans, organization_plan_required), changes for each reached entity whose tier or features differ (feature keys gained and lost, catalog order), kept (the features an override gives the entity after the change, a one-league organization''s league included), the players Player Pro covers on the reached teams before and after, and how many of them lose it (players_losing: left with grace or nothing, so not those still covered elsewhere, by their own subscription or by a player override). Other errors of set_subscription_plan are raised (HINT plan_entity_not_found). Service role only.';

revoke execute on function public.preview_plan_change(text, uuid, public.subscription_tier, boolean)
  from public, anon, authenticated;
grant execute on function public.preview_plan_change(text, uuid, public.subscription_tier, boolean)
  to service_role;
