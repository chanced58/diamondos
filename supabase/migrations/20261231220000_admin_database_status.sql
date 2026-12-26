-- Platform status page: database numbers, daily snapshots and the job that takes them.
--
-- 1. admin_database_status: the current numbers, read by the web server with the service role.
-- 2. database_status_snapshots: one row a day, for the trend charts.
-- 3. The capture-database-status job (SQL only), listed by admin_job_health.

create extension if not exists pg_stat_statements with schema extensions;

-- 1. Current numbers. -----------------------------------------------------------

-- True unless the text plainly holds no value: a single quote, a dollar sign that isn't a
-- $1 parameter, or a digit that isn't part of a name or a parameter. It judges the whole
-- text instead of finding the values, because a quote inside a comment or a quoted name
-- makes that unsafe; so it also refuses some harmless text.
create or replace function private.may_hold_values(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_text ~ '''|\$(\D|$)|(^|[^[:alnum:]_$"])[0-9]';
$$;

comment on function private.may_hold_values(text) is
  'Whether SQL text may hold a literal value (a quoted string, dollar quoting or a number).';

revoke execute on function private.may_hold_values(text) from public;

create or replace function public.admin_database_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with sessions as (
    -- Every database's clients, since max_connections is for the whole server. Client
    -- backends only: replication and autovacuum workers hold no max_connections slot,
    -- and a replication stream is "active" for days.
    select a.pid, a.datname, a.state, a.wait_event_type, a.query_start
    from pg_catalog.pg_stat_activity a
    where a.backend_type = 'client backend'
  )
  select jsonb_build_object(
    'size_bytes', pg_database_size(current_database()),
    'connections', (
      select jsonb_build_object(
        'active', count(*) filter (where s.state = 'active'),
        'idle', count(*) filter (where s.state = 'idle'),
        'other', count(*) filter (where s.state is distinct from 'active' and s.state is distinct from 'idle'),
        'total', count(*)
      )
      from sessions s
    ),
    'max_connections', current_setting('max_connections')::int,
    'cache_hit_pct', (
      select round(100.0 * d.blks_hit / nullif(d.blks_hit + d.blks_read, 0), 2)
      from pg_catalog.pg_stat_database d
      where d.datname = current_database()
    ),
    'longest_active_seconds', (
      select coalesce(round(greatest(max(extract(epoch from now() - s.query_start)), 0), 1), 0)
      from sessions s
      where s.state = 'active'
        and s.datname = current_database()
        and s.pid <> pg_backend_pid()
    ),
    'lock_waiters', (
      select count(*)
      from sessions s
      where s.wait_event_type = 'Lock'
        and s.datname = current_database()
        and s.pid <> pg_backend_pid()
    ),
    'queries_since', (select i.stats_reset from extensions.pg_stat_statements_info i),
    -- Only statements whose values pg_stat_statements normally replaces with $1: other
    -- commands can hold literal secrets. It can keep a statement's raw text when the
    -- entry is evicted while the statement runs, so text that may hold a value is null
    -- instead, with its figures kept. One row per queryid, which the view repeats for each role
    -- and for calls made inside functions.
    'top_queries', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'query', left(q.query, 300),
            'calls', q.calls,
            'mean_ms', q.mean_ms,
            'total_ms', q.total_ms
          )
          order by q.total_ms desc
        ),
        '[]'::jsonb
      )
      from (
        select
          min(p.query) filter (where not private.may_hold_values(p.query)) as query,
          sum(p.calls)::bigint as calls,
          round(coalesce(sum(p.total_exec_time) / nullif(sum(p.calls), 0), 0)::numeric, 2) as mean_ms,
          round(sum(p.total_exec_time)::numeric, 2) as total_ms
        from extensions.pg_stat_statements p
        where p.dbid = (select d.oid from pg_catalog.pg_database d where d.datname = current_database())
          and p.queryid is not null
          and p.query ~* '^\s*(select|insert|update|delete|with)\M'
        group by p.queryid
        order by sum(p.total_exec_time) desc
        limit 10
      ) q
    ),
    'largest_tables', (
      select coalesce(jsonb_agg(to_jsonb(t) order by t.size_bytes desc), '[]'::jsonb)
      from (
        select
          u.relname as name,
          pg_total_relation_size(u.relid) as size_bytes,
          u.n_live_tup as row_estimate,
          u.n_dead_tup as dead_rows
        from pg_catalog.pg_stat_user_tables u
        where u.schemaname = 'public'
        order by pg_total_relation_size(u.relid) desc
        limit 10
      ) t
    )
  );
$$;

comment on function public.admin_database_status() is
  'Current database numbers for the platform status page (service role only).';

revoke all on function public.admin_database_status() from public, anon, authenticated;
grant execute on function public.admin_database_status() to service_role;

-- 2. Daily snapshots. -----------------------------------------------------------

create table public.database_status_snapshots (
  captured_on  date primary key,
  captured_at  timestamptz not null,
  size_bytes   bigint not null,
  transactions bigint not null,
  active_ms    double precision not null,
  stats_reset  timestamptz
);

comment on table public.database_status_snapshots is
  'One row per UTC day. transactions and active_ms are running totals since stats_reset. Kept 400 days.';

alter table public.database_status_snapshots enable row level security;
revoke all on table public.database_status_snapshots from anon, authenticated, service_role;
grant select on table public.database_status_snapshots to service_role;

-- 3. The job. -------------------------------------------------------------------

create or replace function private.capture_database_status()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'UTC')::date;
begin
  insert into public.database_status_snapshots
    (captured_on, captured_at, size_bytes, transactions, active_ms, stats_reset)
  select
    v_today,
    now(),
    pg_database_size(d.datname),
    d.xact_commit + d.xact_rollback,
    d.active_time,
    d.stats_reset
  from pg_catalog.pg_stat_database d
  where d.datname = current_database()
  on conflict (captured_on) do nothing;

  delete from public.database_status_snapshots
  where captured_on < v_today - 400;
end;
$$;

comment on function private.capture_database_status() is
  'Takes today''s database snapshot (once a day) and removes rows older than 400 days.';

revoke execute on function private.capture_database_status() from public;

create or replace function private.run_capture_database_status()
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
    perform private.capture_database_status();
    insert into public.job_runs (job, requested_at, status_code, completed_at)
    values ('capture-database-status', v_started, 200, clock_timestamp());
  exception when others then
    -- The capture rolled back; record the failure so the Jobs panel and error log show it.
    get stacked diagnostics v_error = message_text;
    insert into public.job_runs (job, requested_at, status_code, error, completed_at)
    values ('capture-database-status', v_started, 500, v_error, clock_timestamp());
    insert into public.app_error_log (source, area, message, details)
    values (
      'db',
      'job.capture-database-status',
      'Job capture-database-status failed: ' || v_error,
      jsonb_build_object('job', 'capture-database-status', 'error', v_error)
    );
  end;
end;
$$;

comment on function private.run_capture_database_status() is
  'The capture-database-status job: takes the snapshot and records the run in job_runs (a failure also in app_error_log).';

revoke execute on function private.run_capture_database_status() from public;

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
                    'stamp-player-pro-coverage',
                    'capture-database-status']) as j(name)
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

select cron.schedule(
  'capture-database-status',
  '5 0 * * *',
  $$select private.run_capture_database_status()$$
);

-- The first snapshot, so the charts start today.
select private.run_capture_database_status();
