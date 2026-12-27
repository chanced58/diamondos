-- Two gaps in 20270101000000, from review:
--
-- 1. Someone joining a team while a channel was being created could miss it for good:
--    neither transaction saw the other's uncommitted row. Both now take the team's row
--    (a share of it to join or change a seat, all of it to create a channel), so one
--    waits for the other and then sees it.
-- 2. The web service checked the coach in one transaction and wrote in another, so one
--    demoted or taken out of the channel in between still made the change. The functions
--    take the actor and check them under the locks the change holds. Deleting a channel
--    becomes a function for the same reason.
--
-- Locks go in one order everywhere: seats, the team, channels.
--
-- The web code that calls these ships with this migration; nothing live calls the
-- signatures dropped here.

set lock_timeout = '5s';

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

  -- The seat first, so this can't act on one that is being ended or changed; then
  -- the team, to wait for a channel being created and see it; then the channels, to
  -- wait for a settings change and read what it left.
  select tm.role::text into v_role
  from public.team_members tm
  where tm.team_id = p_team_id and tm.user_id = p_user_id and tm.is_active
  for share;

  perform 1 from public.teams t where t.id = p_team_id for share;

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

-- Whether someone coaches a team now. Holds their seat (or a platform admin's
-- profile) until the caller's change commits, so they can't lose it meanwhile.
create or replace function private.hold_team_coach(p_team_id uuid, p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_is_admin boolean;
begin
  select tm.role::text into v_role
  from public.team_members tm
  where tm.team_id = p_team_id and tm.user_id = p_user_id and tm.is_active
  for share;
  select up.is_platform_admin into v_is_admin from public.user_profiles up where up.id = p_user_id for share;
  if v_is_admin then
    return 'admin';
  end if;
  if v_role in ('head_coach', 'assistant_coach', 'athletic_director') then
    return 'coach';
  end if;
  raise exception 'Only coaches can manage channels' using errcode = 'P0001', hint = 'channel_not_manageable';
end;
$$;

revoke all on function private.hold_team_coach(uuid, uuid) from public, anon, authenticated;

drop function public.add_channel_members(uuid, uuid[]);
drop function public.update_channel_settings(uuid, jsonb);
drop function private.lock_managed_channel(uuid);

-- Locks an announcement or topic channel for a change by p_actor (a coach of its team
-- who is in it, or a platform admin), or says why they can't change it.
create function private.lock_managed_channel(p_channel_id uuid, p_actor uuid)
returns public.channels
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_team_id uuid;
  v_standing text;
  v_channel public.channels;
begin
  -- A channel's team never changes, so it can be read before the channel is locked.
  select c.team_id into v_team_id from public.channels c where c.id = p_channel_id;
  if not found then
    raise exception 'Channel not found' using errcode = 'P0001', hint = 'channel_not_found';
  end if;
  v_standing := private.hold_team_coach(v_team_id, p_actor);

  select * into v_channel from public.channels c where c.id = p_channel_id for no key update;
  if not found then
    raise exception 'Channel not found' using errcode = 'P0001', hint = 'channel_not_found';
  end if;
  if v_channel.channel_type::text = 'direct' then
    raise exception 'A direct channel has no managed members' using errcode = 'P0001', hint = 'channel_is_direct';
  end if;
  -- Taking someone out of a channel holds the channel, so this answer stands.
  if v_standing <> 'admin' and not exists (
    select 1 from public.channel_members cm where cm.channel_id = p_channel_id and cm.user_id = p_actor
  ) then
    raise exception 'Only coaches in this channel can change it' using errcode = 'P0001', hint = 'channel_not_manageable';
  end if;
  return v_channel;
end;
$$;

revoke all on function private.lock_managed_channel(uuid, uuid) from public, anon, authenticated;

create function public.add_channel_members(p_channel_id uuid, p_user_ids uuid[], p_actor uuid)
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

  -- Hold the seats, the actor's with them so they are taken in one order, then the
  -- channel: someone being taken off the team now is either refused here or removed
  -- again by the trigger, never left in.
  perform 1 from public.team_members tm
  where tm.team_id = (select c.team_id from public.channels c where c.id = p_channel_id)
    and (tm.user_id = any (v_ids) or tm.user_id = p_actor)
    and tm.is_active
  order by tm.id
  for share;
  v_channel := private.lock_managed_channel(p_channel_id, p_actor);

  select count(*) into v_seats
  from public.team_members tm
  where tm.team_id = v_channel.team_id and tm.user_id = any (v_ids) and tm.is_active;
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
  v_channel := private.lock_managed_channel(p_channel_id, p_actor);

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
create function public.update_channel_settings(p_channel_id uuid, p_changes jsonb, p_actor uuid)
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
  v_channel := private.lock_managed_channel(p_channel_id, p_actor);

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

create function public.delete_team_channel(p_channel_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_managed_channel(p_channel_id, p_actor);
  delete from public.channels where id = p_channel_id;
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
  v_ids uuid[];
  v_channel_id uuid;
begin
  if p_channel_type not in ('announcement', 'topic') then
    raise exception 'A direct channel has no managed members' using errcode = 'P0001', hint = 'channel_is_direct';
  end if;

  perform 1 from public.team_members tm
  where tm.team_id = p_team_id and tm.is_active
  order by tm.id
  for share;
  perform private.hold_team_coach(p_team_id, p_actor);
  -- Waits for anyone joining now, whose seat the reads below then see; anyone joining
  -- later waits for this channel, and their sync sees it.
  perform 1 from public.teams t where t.id = p_team_id for no key update;

  v_ids := case when p_membership = 'chosen'
    then array(select distinct x from unnest(p_member_ids) as x where x is not null)
    else '{}'::uuid[] end;
  if (
    select count(*) from public.team_members tm
    where tm.team_id = p_team_id and tm.user_id = any (v_ids) and tm.is_active
  ) <> cardinality(v_ids) then
    raise exception 'Only active members of the team can be added' using errcode = 'P0001', hint = 'member_not_on_team';
  end if;

  insert into public.channels (team_id, channel_type, name, description, created_by, membership)
  values (p_team_id, p_channel_type::public.channel_type, p_name, p_description, p_actor, p_membership)
  returning id into v_channel_id;

  insert into public.channel_members (channel_id, user_id, can_post)
  select v_channel_id, tm.user_id,
         p_channel_type = 'topic' or tm.role::text in ('head_coach', 'assistant_coach', 'athletic_director')
  from public.team_members tm
  where tm.team_id = p_team_id
    and tm.is_active
    and (
      p_membership = 'everyone'
      or tm.user_id = p_actor
      or tm.user_id = any (v_ids)
      or tm.role::text in ('head_coach', 'athletic_director')
    );

  -- A platform admin has no seat on the team.
  insert into public.channel_members (channel_id, user_id, can_post)
  values (v_channel_id, p_actor, true)
  on conflict (channel_id, user_id) do nothing;

  return v_channel_id;
end;
$$;

revoke all on function public.add_channel_members(uuid, uuid[], uuid) from public, anon, authenticated;
revoke all on function public.update_channel_settings(uuid, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.delete_team_channel(uuid, uuid) from public, anon, authenticated;
grant execute on function public.add_channel_members(uuid, uuid[], uuid) to service_role;
grant execute on function public.update_channel_settings(uuid, jsonb, uuid) to service_role;
grant execute on function public.delete_team_channel(uuid, uuid) to service_role;

reset lock_timeout;
