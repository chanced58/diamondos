-- Registration review fixes (on top of 20261224000001 / 20261224000002, already applied).
--
-- 1) A league move keeps registration history. move_league_to_organization deletes
--    the automatic organization a league leaves, and registration_periods cascade on
--    that delete. organizations_keep_registration_history moves each of the deleted
--    organization's periods to the one organization its leagues are in now, archiving
--    a published one when the target already has a published period.
-- 2) submit_registration checks, inside its transaction, that the family accepted
--    the waiver the period has now (HINT registration_waiver_changed) and answered
--    the questions it has now (registration_questions_changed), and takes a
--    per-address advisory lock first, so the hourly limit is counted atomically.
-- 3) registration_periods.questions_revision counts question replacements;
--    replace_registration_questions bumps it without moving the period's
--    updated_at (period saves compare it for stale edits).
--
-- Re-creates submit_registration and replace_registration_questions (same
-- signatures and grants). Apply before deploying the web code that sends
-- questionsRevision.

-- 1) Questions revision -------------------------------------------------------------
alter table public.registration_periods
  add column questions_revision integer not null default 0;

comment on column public.registration_periods.questions_revision is
  'Bumped by every replace_registration_questions. The public form sends back the revision it showed, and '
  'submit_registration refuses a submit whose revision is not the current one.';

-- updated_at moves on every change except one that only bumps questions_revision:
-- the admin page saves questions and the period separately, and a period save
-- refuses a stale updated_at.
create or replace function public.touch_registration_period_updated_at()
returns trigger
language plpgsql
as $$
begin
  if new.questions_revision is distinct from old.questions_revision
     and (to_jsonb(new) - 'updated_at' - 'questions_revision') = (to_jsonb(old) - 'updated_at' - 'questions_revision') then
    new.updated_at := old.updated_at;
    return new;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

comment on function public.touch_registration_period_updated_at() is
  'Trigger function: sets registration_periods.updated_at on update, except an update that only changes questions_revision.';

revoke execute on function public.touch_registration_period_updated_at() from public, anon, authenticated;

drop trigger trg_registration_periods_touch_updated_at on public.registration_periods;
create trigger trg_registration_periods_touch_updated_at
  before update on public.registration_periods
  for each row execute function public.touch_registration_period_updated_at();

-- 2) Keep registration history when an organization is deleted ------------------------
-- Runs before the delete, so the foreign key's cascade no longer finds the periods
-- it moved. A period whose leagues are in no other organization, or in several, is
-- left for the cascade, as for any organization deleted on purpose.
create or replace function private.keep_registration_history_on_organization_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period record;
  v_targets uuid[];
  v_target uuid;
begin
  for v_period in
    select p.id, p.status
      from public.registration_periods p
     where p.organization_id = old.id
     order by p.id
     for update
  loop
    select array_agg(distinct l.organization_id) into v_targets
      from public.registration_period_leagues pl
      join public.leagues l on l.id = pl.league_id
     where pl.period_id = v_period.id
       and l.organization_id <> old.id;

    if coalesce(cardinality(v_targets), 0) <> 1 then
      continue;
    end if;
    v_target := v_targets[1];

    -- At most one published period per organization (registration_periods_one_published).
    update public.registration_periods
       set organization_id = v_target,
           status = case
             when v_period.status = 'published' and exists (
               select 1 from public.registration_periods other
                where other.organization_id = v_target and other.status = 'published')
             then 'archived'
             else status
           end
     where id = v_period.id;
  end loop;
  return old;
end;
$$;

comment on function private.keep_registration_history_on_organization_delete() is
  'Trigger function: before an organization is deleted, moves each of its registration periods to the one '
  'organization its leagues are in now (archiving a published one when that organization already has a '
  'published period), so a league move keeps its registrations.';

revoke execute on function private.keep_registration_history_on_organization_delete() from public, anon, authenticated;

create trigger organizations_keep_registration_history
  before delete on public.organizations
  for each row execute function private.keep_registration_history_on_organization_delete();

-- 3) Submit -------------------------------------------------------------------------
create or replace function public.submit_registration(
  p_period_id uuid,
  p_idempotency_key uuid,
  p_ip_hash text,
  p_contact jsonb,
  p_players jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing_id uuid;
  v_existing_period_id uuid;
  v_period public.registration_periods%rowtype;
  v_recent integer;
  v_player jsonb;
  v_period_league_ids uuid[];
  v_offered integer;
  v_submission_id uuid;
  v_period_league_id uuid;
  v_capacity integer;
  v_taken integer;
  v_waitlisted boolean;
  v_registration_id uuid;
  v_ordinal smallint;
  v_registrations jsonb := '[]'::jsonb;
begin
  -- 0) Submits from one address one after the other, so the hourly count below is
  --    exact. Lock order: this lock, the period (FOR SHARE), its league rows (FOR UPDATE).
  if p_ip_hash is not null then
    perform pg_advisory_xact_lock(hashtextextended('registration_ip:' || p_ip_hash, 0));
  end if;

  -- 1) A retry of a stored submit gets the stored answer, even once the period closed
  --    or the address reached its limit. A key is only ever a retry within its own period.
  select id, period_id into v_existing_id, v_existing_period_id
    from public.registration_submissions where idempotency_key = p_idempotency_key;
  if found then
    if v_existing_period_id is distinct from p_period_id then
      raise exception 'This submission key was already used for another registration.'
        using errcode = '22023', hint = 'invalid_registration_input';
    end if;
    return private.registration_submission_result(v_existing_id, true);
  end if;

  -- 2) Open: published and opens_at <= now() < closes_at. FOR SHARE: an admin closing
  --    or unpublishing the period, editing its waiver or replacing its questions waits
  --    for this submit, or this submit sees the change.
  select * into v_period
    from public.registration_periods where id = p_period_id
    for share;
  if not found
     or v_period.status <> 'published'
     or now() < v_period.opens_at
     or now() >= v_period.closes_at then
    raise exception 'Registration is closed.'
      using errcode = 'P0001', hint = 'registration_closed';
  end if;

  -- 3) The family accepted the waiver the period has now (hex SHA-256 of its UTF-8
  --    text, as the web hashes it) and answered the questions it has now.
  if encode(sha256(convert_to(v_period.waiver_text, 'UTF8')), 'hex')
     is distinct from p_contact ->> 'waiverSha256' then
    raise exception 'The waiver changed. Review it and submit again.'
      using errcode = 'P0001', hint = 'registration_waiver_changed';
  end if;
  if p_contact ->> 'questionsRevision' is distinct from v_period.questions_revision::text then
    raise exception 'The form''s questions changed. Review them and submit again.'
      using errcode = 'P0001', hint = 'registration_questions_changed';
  end if;

  -- 4) At most 10 submissions an hour from one address.
  if p_ip_hash is not null then
    select count(*)::integer into v_recent
      from public.registration_submissions
     where ip_hash = p_ip_hash and created_at > now() - interval '1 hour';
    if v_recent >= 10 then
      raise exception 'Too many registrations from this connection.'
        using errcode = 'P0001', hint = 'registration_rate_limited';
    end if;
  end if;

  -- 5) One to six players, each with the fields the tables need; the contact likewise.
  if p_players is null
     or jsonb_typeof(p_players) <> 'array'
     or jsonb_array_length(p_players) not between 1 and 6 then
    raise exception 'A registration has one to six players.'
      using errcode = '22023', hint = 'invalid_registration_input';
  end if;
  for v_player in select value from jsonb_array_elements(p_players) loop
    if jsonb_typeof(v_player) <> 'object'
       or nullif(btrim(v_player ->> 'periodLeagueId'), '') is null
       or nullif(btrim(v_player ->> 'firstName'), '') is null
       or nullif(btrim(v_player ->> 'lastName'), '') is null
       or nullif(btrim(v_player ->> 'dateOfBirth'), '') is null
       or coalesce(v_player ->> 'gender', 'female') not in ('female', 'male')
       or coalesce(jsonb_typeof(v_player -> 'answers'), 'array') not in ('array', 'null') then
      raise exception 'Each player needs a league, a first and last name and a date of birth.'
        using errcode = '22023', hint = 'invalid_registration_input';
    end if;
  end loop;
  if p_contact is null
     or jsonb_typeof(p_contact) <> 'object'
     or nullif(btrim(p_contact ->> 'parentFirstName'), '') is null
     or nullif(btrim(p_contact ->> 'parentLastName'), '') is null
     or nullif(btrim(p_contact ->> 'parentEmail'), '') is null
     or nullif(btrim(p_contact ->> 'parentPhone'), '') is null
     or nullif(btrim(p_contact ->> 'emergencyName'), '') is null
     or nullif(btrim(p_contact ->> 'emergencyPhone'), '') is null
     or nullif(btrim(p_contact ->> 'waiverSha256'), '') is null then
    raise exception 'A registration needs the parent''s and the emergency contact''s details.'
      using errcode = '22023', hint = 'invalid_registration_input';
  end if;

  -- 6) Every chosen league offered in this period, and still in its organization (a
  --    league moved to another organization is not offered). FOR UPDATE, in id order:
  --    two submits into one league count its registrations one after the other, so
  --    capacity holds.
  select array_agg(distinct (value ->> 'periodLeagueId')::uuid) into v_period_league_ids
    from jsonb_array_elements(p_players);
  perform 1
     from public.registration_period_leagues
    where id = any (v_period_league_ids)
    order by id
    for update;
  select count(*)::integer into v_offered
    from public.registration_period_leagues pl
    join public.leagues l on l.id = pl.league_id
   where pl.id = any (v_period_league_ids)
     and pl.period_id = p_period_id
     and pl.is_offered
     and l.organization_id = v_period.organization_id;
  if v_offered <> cardinality(v_period_league_ids) then
    raise exception 'A chosen league isn''t offered in this registration.'
      using errcode = 'P0001', hint = 'registration_league_not_offered';
  end if;

  -- 7) The submission, then each registration in order.
  insert into public.registration_submissions (
    period_id, idempotency_key, ip_hash,
    parent_first_name, parent_last_name, parent_email, parent_phone,
    emergency_name, emergency_phone, waiver_accepted_at, waiver_sha256
  )
  values (
    p_period_id, p_idempotency_key, p_ip_hash,
    p_contact ->> 'parentFirstName', p_contact ->> 'parentLastName',
    p_contact ->> 'parentEmail', p_contact ->> 'parentPhone',
    p_contact ->> 'emergencyName', p_contact ->> 'emergencyPhone',
    now(), p_contact ->> 'waiverSha256'
  )
  on conflict (idempotency_key) do nothing
  returning id into v_submission_id;

  if v_submission_id is null then
    -- The same submit committed while this one waited: answer as a retry.
    select id, period_id into v_existing_id, v_existing_period_id
      from public.registration_submissions where idempotency_key = p_idempotency_key;
    if v_existing_period_id is distinct from p_period_id then
      raise exception 'This submission key was already used for another registration.'
        using errcode = '22023', hint = 'invalid_registration_input';
    end if;
    return private.registration_submission_result(v_existing_id, true);
  end if;

  for v_player, v_ordinal in
    select e.value, (e.ord - 1)::smallint from jsonb_array_elements(p_players) with ordinality as e(value, ord) order by e.ord
  loop
    v_period_league_id := (v_player ->> 'periodLeagueId')::uuid;

    select capacity into v_capacity
      from public.registration_period_leagues where id = v_period_league_id;
    if v_capacity is null then
      v_waitlisted := false;
    else
      -- Counts this call's earlier registrations too.
      select count(*)::integer into v_taken
        from public.registrations
       where period_league_id = v_period_league_id and status in ('pending', 'accepted');
      v_waitlisted := v_taken >= v_capacity;
    end if;

    insert into public.registrations (
      submission_id, period_league_id, first_name, last_name, date_of_birth, gender,
      answers, ordinal, waitlisted, created_at
    )
    values (
      v_submission_id, v_period_league_id,
      v_player ->> 'firstName', v_player ->> 'lastName',
      (v_player ->> 'dateOfBirth')::date, v_player ->> 'gender',
      coalesce(nullif(v_player -> 'answers', 'null'::jsonb), '[]'::jsonb),
      v_ordinal, v_waitlisted, clock_timestamp()
    )
    returning id into v_registration_id;

    v_registrations := v_registrations || jsonb_build_array(jsonb_build_object(
      'id', v_registration_id,
      'periodLeagueId', v_period_league_id,
      'waitlisted', v_waitlisted));
  end loop;

  return jsonb_build_object(
    'submissionId', v_submission_id,
    'duplicate', false,
    'registrations', v_registrations);
end;
$$;

comment on function public.submit_registration(uuid, uuid, text, jsonb, jsonb) is
  'Stores a public registration form submit and one registration per player, waitlisting past a league''s '
  'capacity. A repeated idempotency key returns the stored answer with duplicate true, checked first (after a '
  'per-address advisory lock that serializes one ip_hash''s submits). Refuses a closed period (HINT '
  'registration_closed), a p_contact waiverSha256 other than the hex SHA-256 of the period''s waiver '
  '(registration_waiver_changed), a p_contact questionsRevision other than the period''s '
  '(registration_questions_changed), 10+ submits an hour from one ip_hash (registration_rate_limited), other '
  'than one to six players or a key already used on another period (22023 invalid_registration_input) and a '
  'league not offered in the period or no longer in its organization (registration_league_not_offered). '
  'Service role only.';

revoke all on function public.submit_registration(uuid, uuid, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.submit_registration(uuid, uuid, text, jsonb, jsonb) to service_role;

-- 4) Replace a period's questions --------------------------------------------------
-- As before, and bumps the period's questions_revision (not its updated_at), so a
-- family that answered the earlier questions is asked to review them.
create or replace function public.replace_registration_questions(
  p_period_id uuid,
  p_questions jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext('registration_questions:' || p_period_id::text));

  if p_questions is null or jsonb_typeof(p_questions) <> 'array' then
    raise exception 'Questions must be a list.'
      using errcode = '22023', hint = 'invalid_registration_input';
  end if;
  if jsonb_array_length(p_questions) > 30 then
    raise exception 'A registration form can have at most 30 questions.'
      using errcode = '22023', hint = 'registration_question_limit';
  end if;

  update public.registration_periods
     set questions_revision = questions_revision + 1
   where id = p_period_id;

  delete from public.registration_questions where period_id = p_period_id;

  insert into public.registration_questions (
    id, period_id, league_ids, label, help_text, kind, options, required, sort_order
  )
  select coalesce(nullif(q ->> 'id', '')::uuid, gen_random_uuid()),
         p_period_id,
         case when jsonb_typeof(q -> 'leagueIds') = 'array'
              then array(select t.league_id::uuid from jsonb_array_elements_text(q -> 'leagueIds') as t(league_id))
         end,
         q ->> 'label',
         nullif(q ->> 'helpText', ''),
         q ->> 'kind',
         case when jsonb_typeof(q -> 'options') = 'array'
              then array(select t.option_text from jsonb_array_elements_text(q -> 'options') as t(option_text))
              else '{}'::text[]
         end,
         coalesce((q ->> 'required')::boolean, false),
         (e.ord - 1)::integer
    from jsonb_array_elements(p_questions) with ordinality as e(q, ord);
end;
$$;

comment on function public.replace_registration_questions(uuid, jsonb) is
  'Replaces a registration period''s questions with p_questions, in order, under a per-period advisory lock, and '
  'bumps the period''s questions_revision (its updated_at is left alone). More than 30 is refused (22023 HINT '
  'registration_question_limit). Service role only.';

revoke all on function public.replace_registration_questions(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.replace_registration_questions(uuid, jsonb) to service_role;
