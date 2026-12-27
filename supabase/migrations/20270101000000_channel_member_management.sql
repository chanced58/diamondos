-- Channel membership follows the team, and coaches choose who is in a channel.
--
-- Taking someone off a team left their channel_members rows, and the read
-- policies looked only at those, so they went on reading the team's channels.
-- (Posting was closed by 20261231230000.) The web takes people off a team in
-- three places and adds them in more, so the rule lives here:
--
-- 1. channels.membership: 'everyone' (people who join the team join the channel) or
--    'chosen' (only people a coach adds). channel_removed_members remembers who was
--    taken out of a whole-team channel, so nothing puts them back.
-- 2. sync_team_channel_membership brings one person's rows in line with their seat; a
--    trigger on team_members runs it for every join, leave, role change and delete.
-- 3. Service-role functions for what coaches change, each all or nothing.
-- 4. Reading takes an active seat as well as the row. Signed-in users write no channel.
-- 5. Existing rows are brought in line.
--
-- There is no trigger on channels: the web code live when this is applied inserts a new
-- channel's members itself, and would delete the channel on a duplicate.

set lock_timeout = '5s';

-- 1. Settings --------------------------------------------------------------------
alter table public.channels
  add column if not exists membership text not null default 'everyone'
  constraint channels_membership_check check (membership in ('everyone', 'chosen'));

create table if not exists public.channel_removed_members (
  channel_id uuid not null references public.channels(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  removed_by uuid references auth.users(id) on delete set null,
  removed_at timestamptz not null default now(),
  primary key (channel_id, user_id)
);
create index if not exists channel_removed_members_user_id_idx on public.channel_removed_members (user_id);
create index if not exists channel_removed_members_removed_by_idx on public.channel_removed_members (removed_by);
alter table public.channel_removed_members enable row level security;
revoke all on public.channel_removed_members from anon, authenticated;
grant all on public.channel_removed_members to service_role;

-- 2. Membership follows the seat --------------------------------------------------
-- Direct channels are left alone: the other person keeps the conversation, and
-- readable_channel_ids closes it to whoever left.
create or replace function public.sync_team_channel_membership(p_team_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_leads boolean;
  v_coaches boolean;
begin
  if p_team_id is null or p_user_id is null then
    return;
  end if;

  -- Hold the seat, then the channels: every function here locks in that order. The
  -- seat first, so this can't act on one that is being ended or changed; then the
  -- channels, to wait for a settings change and read what it left.
  select tm.role::text into v_role
  from public.team_members tm
  where tm.team_id = p_team_id and tm.user_id = p_user_id and tm.is_active
  for share;

  perform 1 from public.channels c
  where c.team_id = p_team_id and c.channel_type::text <> 'direct'
  order by c.id
  for no key update;

  if v_role is null then
    -- A platform admin holds no seat, and is in the channels they opened.
    if exists (select 1 from public.user_profiles up where up.id = p_user_id and up.is_platform_admin) then
      return;
    end if;
    delete from public.channel_members cm
    using public.channels c
    where c.id = cm.channel_id
      and c.team_id = p_team_id
      and c.channel_type::text <> 'direct'
      and cm.user_id = p_user_id;
    return;
  end if;

  v_leads := v_role in ('head_coach', 'athletic_director');
  v_coaches := v_leads or v_role = 'assistant_coach';

  if v_leads then
    delete from public.channel_removed_members r
    using public.channels c
    where c.id = r.channel_id and c.team_id = p_team_id and r.user_id = p_user_id;
  end if;

  insert into public.channel_members (channel_id, user_id, can_post)
  select c.id, p_user_id, v_coaches or c.channel_type::text = 'topic'
  from public.channels c
  where c.team_id = p_team_id
    and c.channel_type::text <> 'direct'
    and (
      v_leads
      or (
        c.membership = 'everyone'
        and not exists (
          select 1 from public.channel_removed_members r
          where r.channel_id = c.id and r.user_id = p_user_id
        )
      )
    )
  on conflict (channel_id, user_id) do nothing;

  -- Phones pull channels changed since their last sync, and hold whether they can post.
  with changed as (
    update public.channel_members cm
    set can_post = v_coaches or c.channel_type::text = 'topic'
    from public.channels c
    where c.id = cm.channel_id
      and c.team_id = p_team_id
      and c.channel_type::text <> 'direct'
      and cm.user_id = p_user_id
      and cm.can_post is distinct from (v_coaches or c.channel_type::text = 'topic')
    returning cm.channel_id
  )
  update public.channels c set updated_at = now()
  from changed
  where c.id = changed.channel_id;
end;
$$;

revoke all on function public.sync_team_channel_membership(uuid, uuid) from public, anon, authenticated;
grant execute on function public.sync_team_channel_membership(uuid, uuid) to service_role;

create or replace function private.sync_channels_from_team_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform public.sync_team_channel_membership(old.team_id, old.user_id);
    return null;
  end if;
  if tg_op = 'UPDATE' and (old.team_id, old.user_id) is distinct from (new.team_id, new.user_id) then
    perform public.sync_team_channel_membership(old.team_id, old.user_id);
  end if;
  perform public.sync_team_channel_membership(new.team_id, new.user_id);
  return null;
end;
$$;

revoke all on function private.sync_channels_from_team_member() from public, anon, authenticated;

drop trigger if exists team_members_sync_channels on public.team_members;
create trigger team_members_sync_channels
  after insert or delete or update of team_id, user_id, role, is_active on public.team_members
  for each row
  execute function private.sync_channels_from_team_member();

-- 3. What coaches change ----------------------------------------------------------
-- The web service checks who may call these; they hold the rules about the channel.

-- Locks an announcement or topic channel for a change, or says why it can't be changed.
create or replace function private.lock_managed_channel(p_channel_id uuid)
returns public.channels
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel public.channels;
begin
  select * into v_channel from public.channels c where c.id = p_channel_id for no key update;
  if not found then
    raise exception 'Channel not found' using errcode = 'P0001', hint = 'channel_not_found';
  end if;
  if v_channel.channel_type::text = 'direct' then
    raise exception 'A direct channel has no managed members' using errcode = 'P0001', hint = 'channel_is_direct';
  end if;
  return v_channel;
end;
$$;

revoke all on function private.lock_managed_channel(uuid) from public, anon, authenticated;

create or replace function public.add_channel_members(p_channel_id uuid, p_user_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel public.channels;
  v_ids uuid[];
  v_seats integer;
  v_added integer;
begin
  v_ids := array(select distinct x from unnest(p_user_ids) as x where x is not null);

  -- Hold the seats, then the channel (a channel's team never changes): someone
  -- being taken off the team now is either refused here or removed again by the
  -- trigger, never left in.
  perform 1 from public.team_members tm
  where tm.team_id = (select c.team_id from public.channels c where c.id = p_channel_id) and tm.user_id = any (v_ids) and tm.is_active
  order by tm.id
  for share;
  get diagnostics v_seats = row_count;
  v_channel := private.lock_managed_channel(p_channel_id);
  if v_seats <> cardinality(v_ids) then
    raise exception 'Only active members of the team can be added' using errcode = 'P0001', hint = 'member_not_on_team';
  end if;

  delete from public.channel_removed_members r where r.channel_id = p_channel_id and r.user_id = any (v_ids);

  insert into public.channel_members (channel_id, user_id, can_post)
  select p_channel_id, tm.user_id,
         v_channel.channel_type::text = 'topic'
           or tm.role::text in ('head_coach', 'assistant_coach', 'athletic_director')
  from public.team_members tm
  where tm.team_id = v_channel.team_id and tm.user_id = any (v_ids) and tm.is_active
  on conflict (channel_id, user_id) do nothing;
  get diagnostics v_added = row_count;

  -- Phones pull channels changed since their last sync.
  update public.channels set updated_at = now() where id = p_channel_id;
  return v_added;
end;
$$;

create or replace function public.remove_channel_member(p_channel_id uuid, p_user_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel public.channels;
begin
  v_channel := private.lock_managed_channel(p_channel_id);

  if exists (
    select 1 from public.team_members tm
    where tm.team_id = v_channel.team_id and tm.user_id = p_user_id and tm.is_active
      and tm.role::text in ('head_coach', 'athletic_director')
  ) or exists (
    select 1 from public.user_profiles up where up.id = p_user_id and up.is_platform_admin
  ) then
    raise exception 'This person is always in the channel' using errcode = 'P0001', hint = 'member_always_included';
  end if;

  delete from public.channel_members cm where cm.channel_id = p_channel_id and cm.user_id = p_user_id;
  if found and v_channel.membership = 'everyone' then
    insert into public.channel_removed_members (channel_id, user_id, removed_by)
    values (p_channel_id, p_user_id, p_actor)
    on conflict (channel_id, user_id) do nothing;
  end if;
end;
$$;

-- p_changes holds only what changes (name, description, membership), so saving a
-- description can't undo someone else's switch to chosen people.
create or replace function public.update_channel_settings(p_channel_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel public.channels;
begin
  -- Whole team adds every seat, so hold them before the channel, as the others do.
  if p_changes ->> 'membership' = 'everyone' then
    perform 1 from public.team_members tm
    where tm.team_id = (select c.team_id from public.channels c where c.id = p_channel_id) and tm.is_active
    order by tm.id
    for share;
  end if;
  v_channel := private.lock_managed_channel(p_channel_id);

  update public.channels
  set name = case when p_changes ? 'name' then p_changes ->> 'name' else name end,
      description = case when p_changes ? 'description' then p_changes ->> 'description' else description end,
      membership = case when p_changes ? 'membership' then p_changes ->> 'membership' else membership end,
      updated_at = now()
  where id = p_channel_id;

  if p_changes ->> 'membership' = 'everyone' and v_channel.membership <> 'everyone' then
    delete from public.channel_removed_members r where r.channel_id = p_channel_id;
    insert into public.channel_members (channel_id, user_id, can_post)
    select p_channel_id, tm.user_id,
           v_channel.channel_type::text = 'topic'
             or tm.role::text in ('head_coach', 'assistant_coach', 'athletic_director')
    from public.team_members tm
    where tm.team_id = v_channel.team_id and tm.is_active
    on conflict (channel_id, user_id) do nothing;
  end if;
end;
$$;

-- Head coaches, athletic directors and the creator are in it whatever was picked.
create or replace function public.create_team_channel(
  p_team_id uuid,
  p_channel_type text,
  p_name text,
  p_description text,
  p_membership text,
  p_member_ids uuid[],
  p_actor uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel_id uuid;
begin
  if p_channel_type not in ('announcement', 'topic') then
    raise exception 'A direct channel has no managed members' using errcode = 'P0001', hint = 'channel_is_direct';
  end if;

  insert into public.channels (team_id, channel_type, name, description, created_by, membership)
  values (p_team_id, p_channel_type::public.channel_type, p_name, p_description, p_actor, p_membership)
  returning id into v_channel_id;

  if p_membership = 'chosen' and cardinality(p_member_ids) > 0 then
    perform public.add_channel_members(v_channel_id, p_member_ids);
  end if;

  insert into public.channel_members (channel_id, user_id, can_post)
  select v_channel_id, tm.user_id,
         p_channel_type = 'topic' or tm.role::text in ('head_coach', 'assistant_coach', 'athletic_director')
  from public.team_members tm
  where tm.team_id = p_team_id
    and tm.is_active
    and (p_membership = 'everyone' or tm.user_id = p_actor or tm.role::text in ('head_coach', 'athletic_director'))
  order by tm.id
  for share
  on conflict (channel_id, user_id) do nothing;

  -- A platform admin has no seat on the team.
  insert into public.channel_members (channel_id, user_id, can_post)
  values (v_channel_id, p_actor, true)
  on conflict (channel_id, user_id) do nothing;

  return v_channel_id;
end;
$$;

revoke all on function public.add_channel_members(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.remove_channel_member(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.update_channel_settings(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.create_team_channel(uuid, text, text, text, text, uuid[], uuid) from public, anon, authenticated;
grant execute on function public.add_channel_members(uuid, uuid[]) to service_role;
grant execute on function public.remove_channel_member(uuid, uuid, uuid) to service_role;
grant execute on function public.update_channel_settings(uuid, jsonb) to service_role;
grant execute on function public.create_team_channel(uuid, text, text, text, text, uuid[], uuid) to service_role;

-- 4. Reading ----------------------------------------------------------------------
-- A set, so a policy works it out once for a query instead of once for each row.
create or replace function public.readable_channel_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select cm.channel_id
  from public.channel_members cm
  join public.channels c on c.id = cm.channel_id
  where cm.user_id = auth.uid()
    and (
      public.is_platform_admin()
      or exists (
        select 1 from public.team_members tm
        where tm.team_id = c.team_id and tm.user_id = cm.user_id and tm.is_active
      )
    );
$$;

revoke all on function public.readable_channel_ids() from public, anon, authenticated;
grant execute on function public.readable_channel_ids() to authenticated;

drop policy if exists "channel_members_view_channels" on public.channels;
create policy "channel_members_view_channels"
  on public.channels for select
  to authenticated
  using (id in (select public.readable_channel_ids()));

drop policy if exists "channel_members_view_membership" on public.channel_members;
create policy "channel_members_view_membership"
  on public.channel_members for select
  to authenticated
  using (channel_id in (select public.readable_channel_ids()));

drop policy if exists "channel_members_read_messages" on public.messages;
create policy "channel_members_read_messages"
  on public.messages for select
  to authenticated
  using (channel_id in (select public.readable_channel_ids()));

-- Channels are written by the functions above and the service role. Coaches could
-- write any of their team's rows directly, membership included.
drop policy if exists "coaches_manage_channels" on public.channels;
-- Production carries this one outside the migrations.
drop policy if exists "coaches_insert_channels" on public.channels;
revoke insert, update, delete on public.channels from anon, authenticated;
revoke delete on public.channel_members from anon, authenticated;

-- 5. Bring existing rows in line --------------------------------------------------
delete from public.channel_members cm
using public.channels c
where c.id = cm.channel_id
  and c.channel_type::text <> 'direct'
  and not exists (
    select 1 from public.team_members tm
    where tm.team_id = c.team_id and tm.user_id = cm.user_id and tm.is_active
  )
  and not exists (
    select 1 from public.user_profiles up where up.id = cm.user_id and up.is_platform_admin
  );

select public.sync_team_channel_membership(tm.team_id, tm.user_id)
from public.team_members tm
where tm.is_active;

reset lock_timeout;
