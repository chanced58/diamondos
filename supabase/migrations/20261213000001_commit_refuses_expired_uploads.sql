-- Review follow-ups to 20261213000000_expire_import_uploads.
--
-- 1. The commit refuses a batch whose upload expired. The web service reads
--    and parses a batch's files before it calls fn_commit_historical_import;
--    if expire_import_uploads closed the batch in between, the commit used to
--    accept it (a failed batch is committable, so an earlier failed commit can
--    be retried) and write rows from files that were being removed. The
--    function now checks the upload_expired note under the same row lock as
--    the status, so a failed batch that still has its files can be retried.
-- 2. The expiry note says the upload expired, not that the files were
--    removed: it is written before the Storage API removes them, and for
--    batches whose files a later run removes.

-- ── 1. Commit refuses an expired upload ──────────────────────────────────────
create or replace function public.fn_commit_historical_import(
  p_batch_id    uuid,
  p_actor       uuid,
  p_player_rows jsonb,
  p_team_rows   jsonb,
  p_details     jsonb,
  p_game_rows   jsonb default '[]'::jsonb
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_league_id uuid;
  v_status    public.import_status;
  v_expired   boolean;
  v_players   jsonb := '{"inserted": 0, "linked": 0}'::jsonb;
  v_teams     jsonb := '{"inserted": 0}'::jsonb;
  v_games     jsonb := '{"inserted": 0}'::jsonb;
begin
  select league_id, status, coalesce(error_log, '[]'::jsonb) @> '[{"code": "upload_expired"}]'::jsonb
    into v_league_id, v_status, v_expired
    from public.import_batches
    where id = p_batch_id
    for update;
  if v_league_id is null then
    raise exception 'BATCH_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not public.can_manage_league_import(v_league_id, p_actor) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform public.historical_import_check_league_ready(v_league_id);
  if v_status not in ('previewed', 'failed') then
    raise exception 'BATCH_NOT_COMMITTABLE:%', v_status using errcode = '55000';
  end if;
  -- Checked under the row lock: rows the caller read from files that
  -- expire_import_uploads has since expired are never written.
  if v_expired then
    raise exception 'BATCH_UPLOAD_EXPIRED' using errcode = '55000';
  end if;

  v_players := public.fn_commit_historical_player_stats(p_batch_id, p_actor, coalesce(p_player_rows, '[]'::jsonb));
  if jsonb_array_length(coalesce(p_team_rows, '[]'::jsonb)) > 0 then
    v_teams := public.fn_commit_historical_team_stats(p_batch_id, p_actor, p_team_rows);
  else
    delete from public.historical_team_game_stats where batch_id = p_batch_id;
  end if;
  if jsonb_array_length(coalesce(p_game_rows, '[]'::jsonb)) > 0 then
    v_games := public.fn_commit_historical_games(p_batch_id, p_actor, p_game_rows);
  else
    delete from public.historical_games where batch_id = p_batch_id;
  end if;

  update public.import_batches
    set status = 'completed',
        confirmed_categories = coalesce(
          array(select jsonb_array_elements_text(coalesce(p_details->'categories', '[]'::jsonb)))::public.import_category[],
          '{}'
        ),
        mapping = coalesce(p_details->'mapping', '{}'::jsonb),
        counts = coalesce(p_details->'counts', '{}'::jsonb)
          || jsonb_build_object('player_lines', v_players->'inserted', 'team_lines', v_teams->'inserted',
                                'players_created', v_players->'created', 'games', v_games->'inserted'),
        error_log = '[]'::jsonb,
        committed_at = now()
    where id = p_batch_id;

  return jsonb_build_object(
    'playerLines', v_players->'inserted',
    'linkedLines', v_players->'linked',
    'teamLines', v_teams->'inserted',
    'playersCreated', v_players->'created',
    'games', v_games->'inserted'
  );
end;
$$;

revoke execute on function public.fn_commit_historical_import(uuid, uuid, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.fn_commit_historical_import(uuid, uuid, jsonb, jsonb, jsonb, jsonb) to service_role;

-- ── 2. Expiry note ───────────────────────────────────────────────────────────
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
          'The uploaded files expired after %s days without an import. Upload them again.',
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
  'Marks historical-import batches older than p_older_than_days that never committed as failed (upload expired), and returns up to p_limit object names in the imports bucket older than the cutoff for the caller to remove through the Storage API. Service role only.';

revoke all on function public.expire_import_uploads(int, int) from public, anon, authenticated;
grant execute on function public.expire_import_uploads(int, int) to service_role;
