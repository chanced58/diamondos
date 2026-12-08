-- Roster Player Pro follow-ups (PR review of 20261215000000–20261215000001):
--
-- 1. The single-league merge no longer revives a past due league record's
--    add-on when it takes the organization's active status: only add-ons that
--    covered someone before the merge carry over.
-- 2. A league leaving an organization whose plan gave it Player Pro keeps live
--    coverage even when its own record is past due: that record, which covers
--    nobody, becomes the kept plan (the inherited tier, status and dates, as the
--    tier already did). Its own dormant add-on is not revived either.
-- 3. The hourly stamp records every run in job_runs (and a failure in the error
--    log), and admin_job_health lists it.

-- 1. The single-league merge. -------------------------------------------------

create or replace function private.merge_single_league_organization_plan(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_league_count  integer;
  v_league_id     uuid;
  v_league_name   text;
  v_org           public.subscriptions%rowtype;
  v_own           public.subscriptions%rowtype;
  v_take_org      boolean;
  v_org_gives_pro boolean;
  v_own_gives_pro boolean;
begin
  select count(*) into v_league_count
  from public.leagues l
  where l.organization_id = p_organization_id;
  if v_league_count <> 1 then
    return;
  end if;

  select l.id, l.name into v_league_id, v_league_name
  from public.leagues l
  where l.organization_id = p_organization_id;

  select * into v_org
  from public.subscriptions s
  where s.organization_id = p_organization_id
    and s.status not in ('cancelled', 'expired')
  for update;
  if not found then
    return;
  end if;

  select * into v_own
  from public.subscriptions s
  where s.league_id = v_league_id
    and s.status not in ('cancelled', 'expired')
  for update;

  if not found then
    update public.subscriptions
    set entity_type     = 'league',
        league_id       = v_league_id,
        organization_id = null
    where id = v_org.id;
    return;
  end if;

  v_take_org := v_org.status in ('active', 'trial')
    and (v_own.status not in ('active', 'trial') or v_org.tier > v_own.tier);
  -- Only a record that counts passes on Player Pro: a past due one covers nobody.
  v_org_gives_pro := v_org.status in ('active', 'trial') and v_org.includes_player_pro;
  -- The league's own add-on is kept, except a dormant one (past due) that would
  -- come alive with the organization's active status.
  v_own_gives_pro := v_own.includes_player_pro
    and (v_own.status in ('active', 'trial') or not v_take_org);

  update public.subscriptions
  set status = 'cancelled',
      notes  = coalesce(notes || E'\n', '')
               || format('Merged into %s''s plan on %s.', v_league_name, to_char(now(), 'YYYY-MM-DD'))
  where id = v_org.id;

  update public.subscriptions s
  set tier                  = case when v_take_org then v_org.tier else s.tier end,
      status                = case when v_take_org then v_org.status else s.status end,
      billing_contact_name  = coalesce(s.billing_contact_name, v_org.billing_contact_name),
      billing_contact_email = coalesce(s.billing_contact_email, v_org.billing_contact_email),
      trial_starts_at       = coalesce(s.trial_starts_at, v_org.trial_starts_at),
      trial_ends_at         = coalesce(s.trial_ends_at, v_org.trial_ends_at),
      starts_at             = coalesce(s.starts_at, v_org.starts_at),
      ends_at               = coalesce(s.ends_at, v_org.ends_at),
      monthly_price_cents   = coalesce(s.monthly_price_cents, v_org.monthly_price_cents),
      zoho_account_id       = coalesce(s.zoho_account_id, v_org.zoho_account_id),
      zoho_deal_id          = coalesce(s.zoho_deal_id, v_org.zoho_deal_id),
      includes_player_pro   = v_own_gives_pro or v_org_gives_pro,
      player_pro_grace_days = case
                                when v_org_gives_pro and v_own_gives_pro
                                  then greatest(s.player_pro_grace_days, v_org.player_pro_grace_days)
                                when v_org_gives_pro then v_org.player_pro_grace_days
                                else s.player_pro_grace_days
                              end
  where s.id = v_own.id;
end;
$$;

comment on function private.merge_single_league_organization_plan(uuid) is
  'When an organization has exactly one league and an open record of its own, makes that record the league''s plan (or merges it into the league''s, keeping the higher tier and any Player Pro add-on that counted before the merge). Caller locks the organization.';

revoke execute on function private.merge_single_league_organization_plan(uuid) from public;

-- 2. A league leaving keeps what it had. ------------------------------------------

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
  v_from        public.subscriptions%rowtype;
  v_own         public.subscriptions%rowtype;
  v_from_name   text;
  v_note        text;
  v_tier_needed boolean;
  v_flag_needed boolean;
  v_take_over   boolean;
  v_raise_tier  boolean;
  v_add_flag    boolean;
begin
  select * into v_from
  from public.subscriptions s
  where s.organization_id = p_from_org_id
    and s.status in ('active', 'trial');
  if not found then
    return;
  end if;

  -- The tier it had, unless the organization it joins already gives it.
  v_tier_needed := v_from.tier <> 'free' and not exists (
    select 1 from public.subscriptions s
    where s.organization_id = p_to_org_id
      and s.status in ('active', 'trial')
      and s.tier >= v_from.tier
  );
  -- The Player Pro add-on, unless the organization it joins includes it too.
  v_flag_needed := v_from.includes_player_pro and not exists (
    select 1 from public.subscriptions s
    where s.organization_id = p_to_org_id
      and s.status in ('active', 'trial')
      and s.includes_player_pro
  );
  if not v_tier_needed and not v_flag_needed then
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
      trial_starts_at, trial_ends_at, starts_at, ends_at,
      includes_player_pro, player_pro_grace_days, notes
    )
    values (
      'league', p_league_id,
      case when v_tier_needed then v_from.tier else 'free'::public.subscription_tier end,
      v_from.status,
      -- The status is copied, so its dates are too: a kept trial keeps its end.
      v_from.trial_starts_at,
      v_from.trial_ends_at,
      v_from.starts_at,
      v_from.ends_at,
      v_flag_needed,
      case when v_flag_needed then v_from.player_pro_grace_days else 30 end,
      v_note
    );
    return;
  end if;

  -- An own record that covers nobody (past due) becomes the kept plan: the tier,
  -- status and dates the league had from the organization, and only the add-on
  -- it had from there, so a dormant add-on of its own isn't revived.
  v_take_over := v_own.status not in ('active', 'trial');
  v_raise_tier := v_take_over or (v_tier_needed and v_own.tier < v_from.tier);
  v_add_flag := v_flag_needed
    and not (not v_take_over and v_own.includes_player_pro
             and v_own.player_pro_grace_days >= v_from.player_pro_grace_days);
  if not v_raise_tier and not v_add_flag then
    return;
  end if;

  update public.subscriptions s
  set tier                  = case when v_raise_tier then v_from.tier else s.tier end,
      status                = case when v_raise_tier then v_from.status else s.status end,
      trial_starts_at       = case when v_raise_tier then v_from.trial_starts_at else s.trial_starts_at end,
      trial_ends_at         = case when v_raise_tier then v_from.trial_ends_at else s.trial_ends_at end,
      starts_at             = case when v_raise_tier then v_from.starts_at else s.starts_at end,
      ends_at               = case when v_raise_tier then v_from.ends_at else s.ends_at end,
      includes_player_pro   = case when v_take_over then v_flag_needed
                                   else s.includes_player_pro or v_add_flag end,
      player_pro_grace_days = case
                                when v_take_over and v_flag_needed then v_from.player_pro_grace_days
                                when v_take_over then s.player_pro_grace_days
                                when v_add_flag and not s.includes_player_pro then v_from.player_pro_grace_days
                                when v_add_flag then greatest(s.player_pro_grace_days, v_from.player_pro_grace_days)
                                else s.player_pro_grace_days
                              end,
      notes                 = coalesce(s.notes || E'\n', '') || v_note
  where s.id = v_own.id;
end;
$$;

comment on function private.keep_inherited_league_plan(uuid, uuid, uuid) is
  'Gives a league leaving an organization the plan it had from it: the paid tier (with its dates) unless the organization it joins gives that tier, and the Player Pro add-on (with the larger grace days) unless the organization it joins includes it. An own record that covers nobody (past due) is replaced by that plan, with only the add-on it had from the organization. Caller locks both organizations.';

revoke execute on function private.keep_inherited_league_plan(uuid, uuid, uuid) from public;

-- 3. The stamp in the Jobs panel. -----------------------------------------------

create or replace function private.run_stamp_player_pro_coverage()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_started timestamptz := clock_timestamp();
  v_error   text;
begin
  begin
    perform private.stamp_player_pro_coverage();
    insert into public.job_runs (job, requested_at, status_code, completed_at)
    values ('stamp-player-pro-coverage', v_started, 200, clock_timestamp());
  exception when others then
    -- The stamp rolled back; record the failure so the Jobs panel and error log show it.
    get stacked diagnostics v_error = message_text;
    insert into public.job_runs (job, requested_at, status_code, error, completed_at)
    values ('stamp-player-pro-coverage', v_started, 500, v_error, clock_timestamp());
    insert into public.app_error_log (source, area, message, details)
    values (
      'db',
      'job.stamp-player-pro-coverage',
      'Job stamp-player-pro-coverage failed: ' || v_error,
      jsonb_build_object('job', 'stamp-player-pro-coverage', 'error', v_error)
    );
  end;
end;
$$;

comment on function private.run_stamp_player_pro_coverage() is
  'The stamp-player-pro-coverage job: runs the stamp and records the run in job_runs (a failure also in app_error_log).';

revoke execute on function private.run_stamp_player_pro_coverage() from public;

select cron.schedule(
  'stamp-player-pro-coverage',
  '7 * * * *',
  $$select private.run_stamp_player_pro_coverage()$$
);

create or replace function public.admin_job_health()
returns table (
  job             text,
  enabled         boolean,
  last_run_at     timestamptz,
  last_status     int,
  last_ok         boolean,
  last_success_at timestamptz,
  calls_24h       int,
  failures_24h    int
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    j.name,
    case
      when j.name = 'pitch-count-calculator' then (
        select t.tgenabled <> 'D'
        from pg_catalog.pg_trigger t
        where t.tgrelid = 'public.game_events'::pg_catalog.regclass
          and t.tgname = 'game_events_notify_pitch_count'
      )
      else (select c.active from cron.job c where c.jobname = j.name)
    end,
    last_run.requested_at,
    last_run.status_code,
    case when last_run.requested_at is not null
      then coalesce(last_run.status_code between 200 and 299, false)
    end,
    (select max(r.requested_at) from public.job_runs r
      where r.job = j.name and r.status_code between 200 and 299),
    (select count(*)::int from public.job_runs r
      where r.job = j.name and r.requested_at > now() - interval '24 hours'),
    (select count(*)::int from public.job_runs r
      where r.job = j.name and r.requested_at > now() - interval '24 hours'
        and r.completed_at is not null
        and (r.status_code is null or r.status_code not between 200 and 299))
  from unnest(array['rebuild-league-snapshots', 'practice-notifications-dispatch',
                    'pitch-count-calculator', 'prune-import-uploads',
                    'stamp-player-pro-coverage']) as j(name)
  left join lateral (
    select r.requested_at, r.status_code
    from public.job_runs r
    where r.job = j.name
      and r.completed_at is not null
    order by r.requested_at desc
    limit 1
  ) last_run on true;
$$;

revoke all on function public.admin_job_health() from public, anon, authenticated;
grant execute on function public.admin_job_health() to service_role;
