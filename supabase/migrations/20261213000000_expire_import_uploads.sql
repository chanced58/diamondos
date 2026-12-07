-- Expire historical-import uploads that were never imported.
--
-- The import wizard stores the uploaded CSVs in the private `imports` bucket
-- at its first step, and only a commit deletes them. An import that is
-- abandoned, or whose commit failed, kept its files forever. Once a day the
-- web route /api/cron/prune-import-uploads calls expire_import_uploads, which
-- closes the stale batches and names the files to remove; the route removes
-- them through the Storage API (storage.protect_delete refuses a direct
-- DELETE on storage.objects).

-- ── expire_import_uploads ───────────────────────────────────────────────────
-- Every object in `imports` older than the cutoff is returned, whatever its
-- batch says: a completed batch's files should already be gone, and a batch
-- deleted with its league leaves files behind with no row at all. Objects are
-- uploaded after their batch row is inserted, so the batch of every returned
-- object is older than the cutoff too, and is closed here first: an
-- unfinished one is marked failed with a note, and none of them points at the
-- files any more. A run whose file removal fails is repaired by the next run,
-- which returns the same objects again.
create or replace function public.expire_import_uploads(
  p_older_than_days int,
  p_limit int default 1000
)
returns table (path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cutoff timestamptz;
begin
  if p_older_than_days is null or p_older_than_days < 1 then
    raise exception 'p_older_than_days must be at least 1'
      using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be at least 1'
      using errcode = '22023';
  end if;
  v_cutoff := now() - make_interval(days => p_older_than_days);

  -- A commit holds its batch row FOR UPDATE until it ends; this update waits
  -- for it and then re-checks the status, so a batch that just committed is
  -- left alone.
  update public.import_batches b
  set status = 'failed',
      storage_path = null,
      error_log = coalesce(b.error_log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'code', 'upload_expired',
        'message', format(
          'The uploaded files were removed after %s days without an import. Upload them again.',
          p_older_than_days
        )
      ))
  where b.created_at < v_cutoff
    and b.status in ('analyzing', 'previewed', 'committing', 'failed')
    and (b.status <> 'failed' or b.storage_path is not null);

  return query
    select o.name
    from storage.objects o
    where o.bucket_id = 'imports'
      and o.created_at < v_cutoff
    order by o.created_at
    limit p_limit;
end;
$$;

comment on function public.expire_import_uploads(int, int) is
  'Marks historical-import batches older than p_older_than_days that never committed as failed (files removed), and returns up to p_limit object names in the imports bucket older than the cutoff for the caller to remove through the Storage API. Service role only.';

revoke all on function public.expire_import_uploads(int, int) from public, anon, authenticated;
grant execute on function public.expire_import_uploads(int, int) to service_role;

-- ── Job health: list the new job ─────────────────────────────────────────────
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
                    'pitch-count-calculator', 'prune-import-uploads']) as j(name)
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

-- ── Schedule (by name, so re-running updates it) ─────────────────────────────
select cron.schedule(
  'prune-import-uploads',
  '45 9 * * *',
  $$select private.job_http('prune-import-uploads','GET','job_web_base_url','/api/cron/prune-import-uploads','cron',null,60000)$$
);
