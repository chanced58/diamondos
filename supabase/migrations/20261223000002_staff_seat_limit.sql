-- The Free coaching staff limit, enforced where seats are written.
--
-- A team without the `unlimited_staff` feature (Free, see the plan matrix in
-- 20261223000000) has at most 3 coaching staff (FREE_STAFF_LIMIT in
-- @baseball/shared). The web counted seats before writing
-- (`refuseStaffOverLimit`, apps/web/src/lib/services/members/staff-limit.ts),
-- but the count and the write were separate statements, so two adds racing
-- for the last seat could both pass, and so could role promotions.
--
-- Two BEFORE triggers now check every write that would take a seat, for every
-- writer (the web services and actions, self-heal, the `invite-member` edge
-- function, direct SQL):
--
--   team_members      an active staff row that wasn't one: an insert, a
--                     reactivation, or a player or parent made staff
--   team_invitations  a pending staff invitation that wasn't one: a new
--                     invitation or person recorded by name, a parent or
--                     player invitation made staff, a closed one reopened
--
-- Staff are every role but player and parent. A team's seats are its active
-- staff members plus its pending staff invitations, a pending invitation at a
-- staff member's profile email counted once (`private.team_staff_seat_count`,
-- the same rule as staff-limit.ts). The check takes a per-team transaction
-- advisory lock, then recounts and refuses (P0001, HINT `staff_limit_reached`)
-- only a net new seat on a team already at the limit, so a team over the
-- limit keeps its staff. Writes that fill a seat already counted pass:
--
--   * staff editing their role, an invitation's other columns, a re-sent
--     invitation, an upsert onto a row that already holds the seat;
--   * a membership for someone with a pending staff invitation at their email
--     (accepting it: the invitation was counted when sent);
--   * a membership rebuilt for someone with no active row on the team, from
--     an accepted staff invitation at their email or as the team's creator
--     rejoining as head coach (membership self-heal).
--
-- The lock serializes seat writes per team: the second of two racing writes
-- waits, then counts the first (each statement of the trigger function reads
-- a fresh snapshot under READ COMMITTED, PostgREST's level).

-- 1) The count ----------------------------------------------------------------
create or replace function private.team_staff_seat_count(p_team_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  with staff_members as (
    select tm.user_id
    from public.team_members tm
    where tm.team_id = p_team_id
      and tm.is_active
      and tm.role not in ('player', 'parent')
  ),
  member_emails as (
    select lower(up.email) as email
    from staff_members sm
    join public.user_profiles up on up.id = sm.user_id
    where up.email is not null
  )
  select (
    (select count(*) from staff_members)
    + (select count(*)
       from public.team_invitations ti
       where ti.team_id = p_team_id
         and ti.status = 'pending'
         and ti.role not in ('player', 'parent')
         and lower(ti.email) not in (select me.email from member_emails me))
  )::integer;
$$;

comment on function private.team_staff_seat_count(uuid) is
  'Coaching staff seats a team holds: active members in roles other than player and parent, plus pending invitations in those roles not at such a member''s profile email.';

revoke execute on function private.team_staff_seat_count(uuid) from public, anon, authenticated;

-- 2) The plan -----------------------------------------------------------------
create or replace function private.team_has_unlimited_staff(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select f.enabled
     from public.resolve_entity_features('team', array[p_team_id]) f
     where f.feature = 'unlimited_staff'),
    false
  );
$$;

comment on function private.team_has_unlimited_staff(uuid) is
  'Whether the team''s effective features (tier map plus overrides) include unlimited_staff.';

revoke execute on function private.team_has_unlimited_staff(uuid) from public, anon, authenticated;

-- 3) The refusal ----------------------------------------------------------------
-- lock_team_staff_seats takes the team's seat lock, held to the end of the
-- transaction; refuse_staff_seat_over_limit refuses when the team is at the
-- limit. The triggers take the lock, then decide (reading again under it)
-- whether the write fills a seat already counted, and only then count.
create or replace function private.lock_team_staff_seats(p_team_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('team_staff_seats:' || p_team_id::text, 0));
end;
$$;

revoke execute on function private.lock_team_staff_seats(uuid) from public, anon, authenticated;

create or replace function private.refuse_staff_seat_over_limit(p_team_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- FREE_STAFF_LIMIT in @baseball/shared (packages/shared/src/constants/tiers.ts).
  v_limit constant integer := 3;
begin
  if private.team_staff_seat_count(p_team_id) >= v_limit then
    raise exception 'Free teams can have up to 3 coaching staff. Upgrade the team''s plan to add more.'
      using errcode = 'P0001', hint = 'staff_limit_reached';
  end if;
end;
$$;

revoke execute on function private.refuse_staff_seat_over_limit(uuid) from public, anon, authenticated;

-- 4) team_members -------------------------------------------------------------
create or replace function private.guard_team_member_staff_seat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_emails text[];
begin
  -- Only an active staff row can take a seat.
  if not new.is_active or new.role in ('player', 'parent') then
    return new;
  end if;
  -- The same person already active staff on the same team keeps their seat.
  if tg_op = 'UPDATE'
     and old.team_id = new.team_id and old.user_id = new.user_id
     and old.is_active and old.role not in ('player', 'parent') then
    return new;
  end if;
  if private.team_has_unlimited_staff(new.team_id) then
    return new;
  end if;

  perform private.lock_team_staff_seats(new.team_id);

  -- Already active staff (an upsert onto their row).
  if exists (
    select 1 from public.team_members tm
    where tm.team_id = new.team_id and tm.user_id = new.user_id
      and tm.is_active and tm.role not in ('player', 'parent')
  ) then
    return new;
  end if;

  select array_remove(array[lower(u.email), lower(up.email)], null)
  into v_emails
  from auth.users u
  left join public.user_profiles up on up.id = u.id
  where u.id = new.user_id;
  v_emails := coalesce(v_emails, '{}');

  -- Accepting a pending staff invitation: its seat was counted when sent.
  if exists (
    select 1 from public.team_invitations ti
    where ti.team_id = new.team_id and ti.status = 'pending'
      and ti.role not in ('player', 'parent')
      and lower(ti.email) = any (v_emails)
  ) then
    return new;
  end if;

  -- Rebuilding a lost membership (self-heal), with no active row on the team:
  -- from an accepted staff invitation, or the creator as head coach.
  if not exists (
    select 1 from public.team_members tm
    where tm.team_id = new.team_id and tm.user_id = new.user_id and tm.is_active
  ) and (
    exists (
      select 1 from public.team_invitations ti
      where ti.team_id = new.team_id and ti.status = 'accepted'
        and ti.role not in ('player', 'parent')
        and lower(ti.email) = any (v_emails)
    )
    or (
      new.role = 'head_coach'
      and exists (select 1 from public.teams t where t.id = new.team_id and t.created_by = new.user_id)
    )
  ) then
    return new;
  end if;

  perform private.refuse_staff_seat_over_limit(new.team_id);
  return new;
end;
$$;

comment on function private.guard_team_member_staff_seat() is
  'Trigger function: refuses a team_members write that adds a coaching staff seat to a team at the Free staff limit (HINT staff_limit_reached).';

revoke execute on function private.guard_team_member_staff_seat() from public, anon, authenticated;

drop trigger if exists team_members_guard_staff_seat on public.team_members;
create trigger team_members_guard_staff_seat
  before insert or update of team_id, user_id, role, is_active on public.team_members
  for each row
  execute function private.guard_team_member_staff_seat();

-- 5) team_invitations ---------------------------------------------------------
create or replace function private.guard_team_invitation_staff_seat()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only a pending staff invitation can take a seat.
  if new.status <> 'pending' or new.role in ('player', 'parent') then
    return new;
  end if;
  -- The same pending staff invitation keeps its seat (an edit of its name,
  -- phone, role among staff roles, inviter or sent time).
  if tg_op = 'UPDATE'
     and old.team_id = new.team_id and lower(old.email) = lower(new.email)
     and old.status = 'pending' and old.role not in ('player', 'parent') then
    return new;
  end if;
  if private.team_has_unlimited_staff(new.team_id) then
    return new;
  end if;

  perform private.lock_team_staff_seats(new.team_id);

  -- A pending staff invitation at this address already holds the seat (a
  -- re-send: an upsert onto that row).
  if exists (
    select 1 from public.team_invitations ti
    where ti.team_id = new.team_id and lower(ti.email) = lower(new.email)
      and ti.status = 'pending' and ti.role not in ('player', 'parent')
  ) then
    return new;
  end if;

  -- The address of someone already active staff on the team, counted once.
  if exists (
    select 1
    from public.team_members tm
    join public.user_profiles up on up.id = tm.user_id
    where tm.team_id = new.team_id and tm.is_active
      and tm.role not in ('player', 'parent')
      and lower(up.email) = lower(new.email)
  ) then
    return new;
  end if;

  perform private.refuse_staff_seat_over_limit(new.team_id);
  return new;
end;
$$;

comment on function private.guard_team_invitation_staff_seat() is
  'Trigger function: refuses a team_invitations write that adds a pending coaching staff invitation to a team at the Free staff limit (HINT staff_limit_reached).';

revoke execute on function private.guard_team_invitation_staff_seat() from public, anon, authenticated;

drop trigger if exists team_invitations_guard_staff_seat on public.team_invitations;
create trigger team_invitations_guard_staff_seat
  before insert or update of team_id, email, role, status on public.team_invitations
  for each row
  execute function private.guard_team_invitation_staff_seat();
