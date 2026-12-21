-- Turn pitch counting on for live games. Apply LAST: after
-- 20261231100001, the pitch-count-calculator edge function that calls
-- recount_pitch_counts, the web, and select * from backfill_pitch_counts().
-- Refuses (HINT pitch_counts_not_backfilled) while a past game's stored count
-- doesn't match its log.
--
-- The trigger was built per row (20261114000001). A phone syncing a whole
-- game inserts hundreds of pitches in one statement, and a call for each
-- would only queue behind the others to recount the same game. It is now per
-- statement: one call per game, with each pitcher whose pitches arrived and
-- when their newest was thrown (an old pitch raises no alert).
-- It also fires for undo, void and reset, so a taken-back pitch leaves the
-- count, and no longer for the other team's pitches, which are never counted.
--
-- Turn it off again with:
--   alter table public.game_events disable trigger game_events_notify_pitch_count;

-- Never rejects or delays a play: pg_net only queues, and every error is
-- swallowed after logging. `record` is the newest pitch of ours in the
-- statement (else the newest correction).
create or replace function private.notify_pitch_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_call record;
begin
  begin
    for v_call in
      select distinct on (e.game_id)
             e.game_id,
             to_jsonb(e) as event,
             (select coalesce(jsonb_object_agg(newest.pitcher_id, newest.thrown_at), '{}'::jsonb)
              from (select p.payload ->> 'pitcherId' as pitcher_id, max(p.occurred_at) as thrown_at
                    from new_events p
                    where p.game_id = e.game_id
                      and p.event_type = 'pitch_thrown'
                      and p.payload ->> 'pitcherId' is not null
                    group by 1) newest) as pitchers
      from new_events e
      where e.event_type in ('pitch_reverted', 'event_voided', 'game_reset')
         or (e.event_type = 'pitch_thrown' and e.payload ->> 'pitcherId' is not null)
      order by e.game_id, (e.event_type = 'pitch_thrown') desc, e.sequence_number desc
    loop
      perform private.job_http(
        'pitch-count-calculator',
        'POST',
        'job_functions_base_url',
        '/pitch-count-calculator',
        'internal',
        jsonb_build_object('type', 'INSERT', 'table', 'game_events',
                           'record', v_call.event, 'pitchers', v_call.pitchers),
        10000
      );
    end loop;
  exception when others then
    begin
      insert into public.app_error_log (source, area, message, details)
      values ('db', 'job.pitch-count-calculator', sqlerrm, jsonb_build_object('sqlstate', sqlstate));
    exception when others then
      null;
    end;
  end;
  return null;
end;
$$;

revoke all on function private.notify_pitch_count() from public, anon, authenticated;

-- The check and the switch are one step: inserts into game_events wait from
-- before the check until the new trigger commits, so no pitch can land
-- between them uncounted. Replaced, not dropped: a drop would also shut out
-- readers. Gives up after 5 seconds rather than hold up scoring; retry then.
do $$
begin
  perform set_config('lock_timeout', '5s', true);
  lock table public.game_events in share row exclusive mode;

  if exists (select 1 from private.stale_pitch_counts()) then
    raise exception 'Past games have pitch counts that do not match their plays. Run select * from backfill_pitch_counts() first.'
      using errcode = 'P0001', hint = 'pitch_counts_not_backfilled';
  end if;

  create or replace trigger game_events_notify_pitch_count
    after insert on public.game_events
    referencing new table as new_events
    for each statement
    execute function private.notify_pitch_count();
  alter table public.game_events enable trigger game_events_notify_pitch_count;
end;
$$;
