-- Review fixes for the plan change review (20261231200000; PR 368).
--
-- public.preview_plan_change also answers:
--   players_losing_now / players_in_grace: of players_losing, those left with
--     nothing right after the change, and those left with grace, with
--     grace_until_earliest / _latest. Grace is what the hourly stamp has
--     already recorded, so a player covered for less than an hour has none.
--   players_billed: the players the written plan itself covers after the
--     change, on the teams its bill counts (a team, or an organization's
--     counted teams from billable_teams), so the player profiles quoted are
--     those the plan will cover; an override that keeps Player Pro off isn't
--     charged for.
--
-- public.use_league_plan(team, subscription, expected updated_at)
--   Closes a team's own Free record so its league's plan applies, only while
--   that record is still the team's active or trial Free record with the
--   updated_at the coach reviewed, checked under the record's row lock
--   (HINT plan_changed otherwise). set_subscription_plan locks only the
--   subscription row for a team, so taking it first keeps the lock order.

create or replace function public.use_league_plan(
  p_team_id             uuid,
  p_subscription_id     uuid,
  p_expected_updated_at timestamptz
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.subscriptions%rowtype;
begin
  select s.* into v_row
  from public.subscriptions s
  where s.id = p_subscription_id
  for update;

  if not found
     or v_row.entity_type::text <> 'team'
     or v_row.team_id is distinct from p_team_id
     or v_row.tier <> 'free'
     or v_row.status not in ('active', 'trial')
     or v_row.updated_at is distinct from p_expected_updated_at then
    raise exception 'The plan changed since it was reviewed.'
      using errcode = 'P0001', hint = 'plan_changed';
  end if;

  perform public.set_subscription_plan(
    'team', p_team_id, 'free'::public.subscription_tier, 'cancelled'::public.subscription_status,
    '{}'::jsonb, p_subscription_id
  );
end;
$$;

comment on function public.use_league_plan(uuid, uuid, timestamptz) is
  'Closes a team''s own Free record (status cancelled) so its league''s plan applies, only while the record is still that team''s active or trial Free record with the updated_at given; otherwise raises HINT plan_changed. Service role only.';

revoke execute on function public.use_league_plan(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.use_league_plan(uuid, uuid, timestamptz) to service_role;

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
  v_losing_now       integer;
  v_in_grace         integer;
  v_grace_earliest   timestamptz;
  v_grace_latest     timestamptz;
  v_players_billed   integer;
  v_subscription_id  uuid;
  v_plan_type        text;
  v_plan_id          uuid;
  v_billed_team_ids  uuid[];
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
    v_subscription_id := public.set_subscription_plan(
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
    select count(*) filter (where ps.source in ('grace', 'none')),
           count(*) filter (where ps.source = 'none'),
           count(*) filter (where ps.source = 'grace'),
           min(ps.grace_until) filter (where ps.source = 'grace'),
           max(ps.grace_until) filter (where ps.source = 'grace')
      into v_players_losing, v_losing_now, v_in_grace, v_grace_earliest, v_grace_latest
    from public.player_pro_status(v_players_before) ps;

    -- The players the written plan itself covers on the teams its bill counts:
    -- what player profiles would be charged for. A one-league organization's
    -- write lands on its league's record, so the plan is read from the record.
    select s.entity_type::text, coalesce(s.team_id, s.league_id, s.organization_id)
      into v_plan_type, v_plan_id
    from public.subscriptions s
    where s.id = v_subscription_id;
    v_billed_team_ids := case
      when p_entity_type = 'organization'
        then array(select b.team_id from public.billable_teams(p_entity_id) b where b.counted)
      else v_team_ids
    end;
    select count(distinct c.user_id) into v_players_billed
    from private.player_pro_covered_users(v_user_ids) c
    where c.team_id = any (v_billed_team_ids)
      and c.source_type = v_plan_type
      and c.source_id = v_plan_id;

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
        'players_losing', 0,
        'players_losing_now', 0,
        'players_in_grace', 0,
        'grace_until_earliest', null,
        'grace_until_latest', null,
        'players_billed', 0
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
    'players_losing', v_players_losing,
    'players_losing_now', v_losing_now,
    'players_in_grace', v_in_grace,
    'grace_until_earliest', v_grace_earliest,
    'grace_until_latest', v_grace_latest,
    'players_billed', v_players_billed
  );
end;
$$;

comment on function public.preview_plan_change(text, uuid, public.subscription_tier, boolean) is
  'What setting this plan (Free = cancelled) and Player Pro add-on would do, with nothing written: refusal {hint, detail, null when there is none} when the plan rules refuse it (leagues_have_paid_plans, organization_plan_required), changes for each reached entity whose tier or features differ (feature keys gained and lost, catalog order), kept (the features an override gives the entity after the change, a one-league organization''s league included), the players Player Pro covers on the reached teams before and after, and how many of them lose it (players_losing: left with grace or nothing, so not those still covered elsewhere, by their own subscription or by a player override; players_losing_now those left with nothing, players_in_grace those left with grace, from grace_until_earliest to grace_until_latest), and players_billed, the players the written plan covers on the teams its bill counts. Other errors of set_subscription_plan are raised (HINT plan_entity_not_found). Service role only.';

revoke execute on function public.preview_plan_change(text, uuid, public.subscription_tier, boolean)
  from public, anon, authenticated;
grant execute on function public.preview_plan_change(text, uuid, public.subscription_tier, boolean)
  to service_role;
