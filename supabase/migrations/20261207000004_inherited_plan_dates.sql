-- A league's own plan raised to the one it had from the organization it left
-- (private.keep_inherited_league_plan, 20261207000003) takes that plan's dates
-- too, as a new record does: a trial keeps its end date and a plan its term.

create or replace function private.keep_inherited_league_plan(
  p_league_id       uuid,
  p_from_org_id     uuid,
  p_to_org_id       uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from     public.subscriptions%rowtype;
  v_own      public.subscriptions%rowtype;
  v_from_name text;
  v_note     text;
begin
  select * into v_from
  from public.subscriptions s
  where s.organization_id = p_from_org_id
    and s.status in ('active', 'trial')
    and s.tier <> 'free';
  if not found then
    return;
  end if;

  -- The organization it joins already gives it this plan.
  if exists (
    select 1 from public.subscriptions s
    where s.organization_id = p_to_org_id
      and s.status in ('active', 'trial')
      and s.tier >= v_from.tier
  ) then
    return;
  end if;

  select o.name into v_from_name from public.organizations o where o.id = p_from_org_id;
  v_note := format('Kept from %s''s plan when the league moved on %s.', v_from_name, to_char(now(), 'YYYY-MM-DD'));

  select * into v_own
  from public.subscriptions s
  where s.league_id = p_league_id
    and s.status not in ('cancelled', 'expired')
  for update;

  if not found then
    insert into public.subscriptions (
      entity_type, league_id, tier, status,
      trial_starts_at, trial_ends_at, starts_at, ends_at, notes
    )
    values (
      'league', p_league_id, v_from.tier, v_from.status,
      v_from.trial_starts_at, v_from.trial_ends_at, v_from.starts_at, v_from.ends_at, v_note
    );
    return;
  end if;

  if v_own.status in ('active', 'trial') and v_own.tier >= v_from.tier then
    return;
  end if;

  update public.subscriptions s
  set tier            = v_from.tier,
      status          = v_from.status,
      trial_starts_at = v_from.trial_starts_at,
      trial_ends_at   = v_from.trial_ends_at,
      starts_at       = v_from.starts_at,
      ends_at         = v_from.ends_at,
      notes           = coalesce(s.notes || E'\n', '') || v_note
  where s.id = v_own.id;
end;
$$;

comment on function private.keep_inherited_league_plan(uuid, uuid, uuid) is
  'Gives a league leaving a paid organization the plan it had from it (a record of its own, or its own raised to it, with its dates), unless the organization it joins already gives it that plan. Caller locks both organizations.';

revoke execute on function private.keep_inherited_league_plan(uuid, uuid, uuid) from public;
