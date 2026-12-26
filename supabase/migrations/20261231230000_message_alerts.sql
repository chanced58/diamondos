-- Message alerts: a push for each new announcement and direct message, and the
-- unread counts behind the app's Messages badges.
--
-- 0. messages.composed_at: when a message queued on a phone was written. The server
--    stamps created_at when it arrives, so only this tells an old one.
-- 1. messages_notify calls the message-notifications edge function through pg_net
--    for every saved message, whichever client saved it. It never blocks a message.
-- 2. unread_channel_counts / mark_channel_read, over channel_members.last_read_at.
-- 3. Existing messages start as read.
-- 4. admin_job_health lists the job.

-- 0. When it was written ----------------------------------------------------------
set lock_timeout = '5s';
alter table public.messages add column if not exists composed_at timestamptz;
reset lock_timeout;

-- 1. Notify ----------------------------------------------------------------------
create or replace function private.notify_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    -- Topic channels send no push, so don't call for them.
    if exists (
      select 1 from public.channels c
      where c.id = new.channel_id
        and c.channel_type::text in ('announcement', 'direct')
    ) then
      perform private.job_http(
        'message-notifications',
        'POST',
        'job_functions_base_url',
        '/message-notifications',
        'internal',
        jsonb_build_object('messageId', new.id),
        10000
      );
    end if;
  exception when others then
    begin
      insert into public.app_error_log (source, area, message, details)
      values ('db', 'job.message-notifications', sqlerrm,
              jsonb_build_object('sqlstate', sqlstate, 'message_id', new.id));
    exception when others then
      null;
    end;
  end;
  return new;
end;
$$;

revoke all on function private.notify_message() from public, anon, authenticated;

set lock_timeout = '5s';
drop trigger if exists messages_notify on public.messages;
create trigger messages_notify
  after insert on public.messages
  for each row
  execute function private.notify_message();
reset lock_timeout;

-- 2. Unread ----------------------------------------------------------------------
-- The caller's channels with unread messages. A member who has never opened a
-- channel has read what came before they joined. Leaving a team ends its counts
-- even while the channel_members row remains.
create or replace function public.unread_channel_counts()
returns table (channel_id uuid, team_id uuid, channel_type text, unread int)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.team_id, c.channel_type::text, count(*)::int
  from public.channel_members cm
  join public.channels c on c.id = cm.channel_id
  join public.messages m on m.channel_id = c.id
  where cm.user_id = auth.uid()
    and exists (
      select 1 from public.team_members tm
      where tm.team_id = c.team_id
        and tm.user_id = cm.user_id
        and tm.is_active
    )
    and m.created_at > coalesce(cm.last_read_at, cm.joined_at)
    and m.deleted_at is null
    and m.sender_id <> cm.user_id
  group by c.id, c.team_id, c.channel_type;
$$;

revoke all on function public.unread_channel_counts() from public, anon, authenticated;
grant execute on function public.unread_channel_counts() to authenticated;

-- By the server's clock, which is the one that stamps messages.
create or replace function public.mark_channel_read(p_channel_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.channel_members
  set last_read_at = now()
  where channel_id = p_channel_id
    and user_id = auth.uid();
$$;

revoke all on function public.mark_channel_read(uuid) from public, anon, authenticated;
grant execute on function public.mark_channel_read(uuid) to authenticated;

-- 3. Nobody opens the app to old messages marked unread --------------------------
update public.channel_members set last_read_at = now();

-- 4. Health ----------------------------------------------------------------------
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
      when j.name = 'message-notifications' then (
        select t.tgenabled <> 'D'
        from pg_catalog.pg_trigger t
        where t.tgrelid = 'public.messages'::pg_catalog.regclass
          and t.tgname = 'messages_notify'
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
                    'capture-database-status', 'message-notifications']) as j(name)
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
