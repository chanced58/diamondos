-- Rec league registration: an organization's registration periods, the
-- leagues it offers in each, its extra questions, and the families' form
-- submissions with one registration per child.
--
-- leagues.registration_age_min / _max   a league's age range (inclusive, whole
--                                       years); both null = any age
-- registration_periods                  an organization's registration for a season
--                                       (season names may repeat across drafts); at
--                                       most one published at a time
-- registration_period_leagues           a league's part in a period (fee,
--                                       payment instructions, capacity)
-- registration_questions                the organization's extra questions for a
--                                       period (at most 30)
-- registration_submissions              one per form submit (one family)
-- registrations                         one per child per submission; nothing
--                                       reaches players / league_players until
--                                       an admin accepts it
--
-- submit_registration writes a submission and its registrations in one
-- transaction; replace_registration_questions rewrites a period's questions;
-- save_registration_period saves a period and its leagues, and
-- save_league_registration_settings a league's ages, fee and capacity, each in
-- one transaction. Every read and write goes through service-role services, so
-- RLS is on with no policies and every function is service role only.
--
-- Apply before deploying the web code that reads them.

create extension if not exists unaccent with schema extensions;

-- 1) League age range --------------------------------------------------------------
alter table public.leagues
  add column registration_age_min smallint check (registration_age_min between 3 and 99),
  add column registration_age_max smallint check (registration_age_max between 3 and 99),
  add constraint leagues_registration_age_range
    check (registration_age_min is null or registration_age_max is null
           or registration_age_min <= registration_age_max);

comment on column public.leagues.registration_age_min is
  'Youngest age (whole years on the registration period''s age_as_of date) the league registers; null = no minimum.';
comment on column public.leagues.registration_age_max is
  'Oldest age (whole years on the registration period''s age_as_of date) the league registers; null = no maximum.';

-- Only league admins (organization admins hold a league_admin seat), platform
-- admins and the service role change the age range: RLS lets any league staff
-- update `leagues`.
create or replace function public.guard_league_registration_age_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
begin
  if new.registration_age_min is not distinct from old.registration_age_min
     and new.registration_age_max is not distinct from old.registration_age_max then
    return new;
  end if;
  if v_caller is null
     or public.is_platform_admin()
     or public.get_league_role(new.id, v_caller) = 'league_admin' then
    return new;
  end if;
  raise exception 'Only league admins change a league''s registration ages.'
    using errcode = 'P0001', hint = 'registration_age_change_not_allowed';
end;
$$;

comment on function public.guard_league_registration_age_update() is
  'Trigger function: only league admins, platform admins and the service role change a league''s registration ages.';

create trigger leagues_guard_registration_age_update
  before update of registration_age_min, registration_age_max on public.leagues
  for each row execute function public.guard_league_registration_age_update();

revoke execute on function public.guard_league_registration_age_update() from public, anon, authenticated;

-- 2) Periods -----------------------------------------------------------------------
create table public.registration_periods (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id) on delete cascade,
  season_name      text not null check (char_length(season_name) between 1 and 60),
  opens_at         timestamptz not null,
  closes_at        timestamptz not null,
  time_zone        text not null check (char_length(time_zone) between 1 and 100),
  age_as_of        date not null,
  intro_text       text check (char_length(intro_text) <= 2000),
  waiver_text      text not null check (char_length(waiver_text) between 1 and 10000),
  contact_email    text not null check (char_length(contact_email) between 1 and 200),
  contact_phone    text check (char_length(contact_phone) <= 30),
  status           text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint registration_periods_window check (closes_at > opens_at)
);

comment on table public.registration_periods is
  'An organization''s registration for one season. Open while published and opens_at <= now() < closes_at; '
  'at most one published per organization. Service role only.';
comment on column public.registration_periods.age_as_of is
  'The date a child''s age is computed on for every league of the period.';

create unique index registration_periods_one_published
  on public.registration_periods (organization_id) where status = 'published';
create index idx_registration_periods_organization on public.registration_periods (organization_id);

create trigger trg_registration_periods_touch_updated_at
  before update on public.registration_periods
  for each row execute function public.touch_league_snapshot_updated_at();

alter table public.registration_periods enable row level security;
revoke all on public.registration_periods from anon, authenticated;

-- 3) A league's part in a period ---------------------------------------------------
create table public.registration_period_leagues (
  id                    uuid primary key default gen_random_uuid(),
  period_id             uuid not null references public.registration_periods (id) on delete cascade,
  league_id             uuid not null references public.leagues (id) on delete cascade,
  is_offered            boolean not null default true,
  fee_cents             integer check (fee_cents >= 0),
  payment_instructions  text check (char_length(payment_instructions) <= 1000),
  capacity              integer check (capacity >= 1),
  sort_order            integer not null default 0,
  updated_at            timestamptz not null default now(),
  constraint registration_period_leagues_period_league_key unique (period_id, league_id)
);

comment on table public.registration_period_leagues is
  'A league''s part in a registration period. Registrations past capacity are taken waitlisted. Service role only.';

create index idx_registration_period_leagues_league on public.registration_period_leagues (league_id);

create trigger trg_registration_period_leagues_touch_updated_at
  before update on public.registration_period_leagues
  for each row execute function public.touch_league_snapshot_updated_at();

create or replace function public.guard_registration_period_league()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period_organization uuid;
  v_league_organization uuid;
begin
  select organization_id into v_period_organization
    from public.registration_periods where id = new.period_id;
  if not found then
    return new; -- the foreign key reports it
  end if;
  select organization_id into v_league_organization
    from public.leagues where id = new.league_id;
  if not found then
    return new; -- the foreign key reports it
  end if;

  if v_league_organization is distinct from v_period_organization then
    raise exception 'A registration period can only offer leagues of its own organization.'
      using errcode = 'P0001', hint = 'registration_league_not_in_organization';
  end if;
  return new;
end;
$$;

comment on function public.guard_registration_period_league() is
  'Trigger function: a registration period offers only leagues of its own organization.';

create trigger registration_period_leagues_guard
  before insert or update of period_id, league_id on public.registration_period_leagues
  for each row execute function public.guard_registration_period_league();

alter table public.registration_period_leagues enable row level security;
revoke all on public.registration_period_leagues from anon, authenticated;

-- 4) Extra questions ---------------------------------------------------------------
create table public.registration_questions (
  id          uuid primary key default gen_random_uuid(),
  period_id   uuid not null references public.registration_periods (id) on delete cascade,
  league_ids  uuid[],
  label       text not null check (char_length(label) between 1 and 200),
  help_text   text check (char_length(help_text) <= 300),
  kind        text not null check (kind in ('short_text', 'long_text', 'single_choice', 'multi_choice', 'yes_no')),
  options     text[] not null default '{}',
  required    boolean not null default false,
  sort_order  integer not null default 0
);

comment on table public.registration_questions is
  'An organization''s extra questions for a registration period, at most 30. league_ids null = asked of every '
  'player, else only of players registering into one of those leagues. Rewritten whole by '
  'replace_registration_questions. Service role only.';

create index idx_registration_questions_period on public.registration_questions (period_id, sort_order);

alter table public.registration_questions enable row level security;
revoke all on public.registration_questions from anon, authenticated;

-- 5) Submissions -------------------------------------------------------------------
create table public.registration_submissions (
  id                  uuid primary key default gen_random_uuid(),
  period_id           uuid not null references public.registration_periods (id) on delete cascade,
  idempotency_key     uuid not null unique,
  ip_hash             text,
  parent_first_name   text not null check (char_length(parent_first_name) between 1 and 60),
  parent_last_name    text not null check (char_length(parent_last_name) between 1 and 60),
  parent_email        text not null check (char_length(parent_email) between 1 and 200),
  parent_phone        text not null check (char_length(parent_phone) between 1 and 30),
  emergency_name      text not null check (char_length(emergency_name) between 1 and 120),
  emergency_phone     text not null check (char_length(emergency_phone) between 1 and 30),
  waiver_accepted_at  timestamptz not null default now(),
  waiver_sha256       text not null,
  created_at          timestamptz not null default now()
);

comment on table public.registration_submissions is
  'One public registration form submit (one family). ip_hash is a keyed hash of the submitter''s address, '
  'for rate limiting and abuse review only. Service role only.';
comment on column public.registration_submissions.waiver_sha256 is
  'Hex SHA-256 of the waiver text the family accepted.';

create index idx_registration_submissions_period on public.registration_submissions (period_id);
create index idx_registration_submissions_ip_recent
  on public.registration_submissions (ip_hash, created_at) where ip_hash is not null;

alter table public.registration_submissions enable row level security;
revoke all on public.registration_submissions from anon, authenticated;

-- 6) Registrations -----------------------------------------------------------------
create table public.registrations (
  id                uuid primary key default gen_random_uuid(),
  submission_id     uuid not null references public.registration_submissions (id) on delete cascade,
  period_league_id  uuid not null references public.registration_period_leagues (id) on delete cascade,
  first_name        text not null check (char_length(first_name) between 1 and 60),
  last_name         text not null check (char_length(last_name) between 1 and 60),
  date_of_birth     date not null,
  gender            text check (gender in ('female', 'male')),
  answers           jsonb not null default '[]'::jsonb check (jsonb_typeof(answers) = 'array'),
  ordinal           smallint not null default 0,
  status            text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'withdrawn')),
  waitlisted        boolean not null default false,
  paid              boolean not null default false,
  paid_marked_by    uuid references auth.users (id) on delete set null,
  paid_marked_at    timestamptz,
  player_id         uuid references public.players (id) on delete set null,
  decided_by        uuid references auth.users (id) on delete set null,
  decided_at        timestamptz,
  admin_note        text check (char_length(admin_note) <= 500),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

comment on table public.registrations is
  'One child''s registration into one league of a period. answers is [{questionId, label, value}], each with '
  'the label it was answered under. player_id is set when an admin accepts it. Service role only.';
comment on column public.registrations.ordinal is
  'The child''s place (0-based) in the submission''s player list, so a retry answers in the order submitted.';
comment on column public.registrations.waitlisted is
  'Taken when the league''s pending and accepted registrations had reached its capacity. The admin still decides.';

create index idx_registrations_submission on public.registrations (submission_id);
create index idx_registrations_period_league on public.registrations (period_league_id, status);
create index idx_registrations_player on public.registrations (player_id) where player_id is not null;

create trigger trg_registrations_touch_updated_at
  before update on public.registrations
  for each row execute function public.touch_league_snapshot_updated_at();

alter table public.registrations enable row level security;
revoke all on public.registrations from anon, authenticated;

-- 7) Submit ------------------------------------------------------------------------
-- The answer submit_registration gives for a stored submission: its registrations
-- in the order the family listed them (ordinal).
create or replace function private.registration_submission_result(
  p_submission_id uuid,
  p_duplicate boolean
)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'submissionId', p_submission_id,
    'duplicate', p_duplicate,
    'registrations', coalesce(
      (select jsonb_agg(
                jsonb_build_object('id', r.id, 'periodLeagueId', r.period_league_id, 'waitlisted', r.waitlisted)
                order by r.ordinal, r.created_at, r.id)
         from public.registrations r
        where r.submission_id = p_submission_id),
      '[]'::jsonb));
$$;

revoke execute on function private.registration_submission_result(uuid, boolean) from public, anon, authenticated;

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
  -- 1) A retry of a stored submit gets the stored answer, even once the period closed.
  --    A key is only ever a retry within its own period.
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
  --    or unpublishing the period waits for this submit, or this submit sees it closed.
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

  -- 3) At most 10 submissions an hour from one address.
  if p_ip_hash is not null then
    select count(*)::integer into v_recent
      from public.registration_submissions
     where ip_hash = p_ip_hash and created_at > now() - interval '1 hour';
    if v_recent >= 10 then
      raise exception 'Too many registrations from this connection.'
        using errcode = 'P0001', hint = 'registration_rate_limited';
    end if;
  end if;

  -- 4) One to six players, each with the fields the tables need; the contact likewise.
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

  -- 5) Every chosen league offered in this period, and still in its organization (a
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

  -- 6) The submission, then each registration in order.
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
  'capacity. A repeated idempotency key returns the stored answer with duplicate true. Refuses a closed period '
  '(HINT registration_closed), 10+ submits an hour from one ip_hash (registration_rate_limited), other than one '
  'to six players or a key already used on another period (22023 invalid_registration_input) and a league '
  'not offered in the period or no longer in its organization (registration_league_not_offered). Service role only.';

revoke all on function public.submit_registration(uuid, uuid, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.submit_registration(uuid, uuid, text, jsonb, jsonb) to service_role;

-- 8) Replace a period's questions --------------------------------------------------
-- p_questions: [{id?, label, helpText, kind, options, required, leagueIds}] in display
-- order (the shape of registrationQuestionInputSchema in @baseball/shared). A question
-- sent with its id keeps it, so stored answers still point at it.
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
  'Replaces a registration period''s questions with p_questions, in order, under a per-period advisory lock. '
  'More than 30 is refused (22023 HINT registration_question_limit). Service role only.';

revoke all on function public.replace_registration_questions(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.replace_registration_questions(uuid, jsonb) to service_role;

revoke all on function public.guard_registration_period_league() from public, anon, authenticated;

-- 8) Save a period --------------------------------------------------------------------
-- Creates or edits a registration period and its league rows in one transaction.
-- Lock order: the period row, then its league rows. The expected stamp is compared
-- as a timestamptz (microsecond exact). League rows are never deleted (they hold
-- families' registrations): a league left out is set not offered.
create or replace function public.save_registration_period(
  p_period_id uuid,
  p_organization_id uuid,
  p_period jsonb,
  p_leagues jsonb,
  p_expected_updated_at text,
  p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period_id uuid;
  v_existing public.registration_periods%rowtype;
  v_league_ids uuid[];
  v_updated_at timestamptz;
begin
  if p_leagues is null or jsonb_typeof(p_leagues) <> 'array' then
    raise exception 'Leagues must be a list.'
      using errcode = '22023', hint = 'invalid_registration_input';
  end if;

  select coalesce(array_agg((l ->> 'leagueId')::uuid), '{}') into v_league_ids
    from jsonb_array_elements(p_leagues) as l;
  if exists (
    select 1 from unnest(v_league_ids) as ids(league_id)
     where not exists (
       select 1 from public.leagues
        where leagues.id = ids.league_id and leagues.organization_id = p_organization_id)
  ) then
    raise exception 'A registration period can only offer leagues of its own organization.'
      using errcode = 'P0001', hint = 'registration_league_not_in_organization';
  end if;

  if p_period_id is null then
    insert into public.registration_periods (
      organization_id, season_name, opens_at, closes_at, time_zone, age_as_of,
      intro_text, waiver_text, contact_email, contact_phone, created_by)
    values (
      p_organization_id, p_period ->> 'seasonName', (p_period ->> 'opensAt')::timestamptz,
      (p_period ->> 'closesAt')::timestamptz, p_period ->> 'timeZone', (p_period ->> 'ageAsOf')::date,
      nullif(p_period ->> 'introText', ''), p_period ->> 'waiverText', p_period ->> 'contactEmail',
      nullif(p_period ->> 'contactPhone', ''), p_actor)
    returning id into v_period_id;
  else
    select * into v_existing from public.registration_periods where id = p_period_id for update;
    if not found
       or v_existing.organization_id <> p_organization_id
       or p_expected_updated_at is null
       or v_existing.updated_at is distinct from p_expected_updated_at::timestamptz then
      raise exception 'This changed since you opened it.'
        using errcode = 'P0001', hint = 'registration_changed';
    end if;
    update public.registration_periods set
      season_name = p_period ->> 'seasonName',
      opens_at = (p_period ->> 'opensAt')::timestamptz,
      closes_at = (p_period ->> 'closesAt')::timestamptz,
      time_zone = p_period ->> 'timeZone',
      age_as_of = (p_period ->> 'ageAsOf')::date,
      intro_text = nullif(p_period ->> 'introText', ''),
      waiver_text = p_period ->> 'waiverText',
      contact_email = p_period ->> 'contactEmail',
      contact_phone = nullif(p_period ->> 'contactPhone', '')
     where id = p_period_id;
    v_period_id := p_period_id;
  end if;

  insert into public.registration_period_leagues (period_id, league_id, is_offered, sort_order)
  select v_period_id, (e.l ->> 'leagueId')::uuid, coalesce((e.l ->> 'isOffered')::boolean, true), (e.ord - 1)::integer
    from jsonb_array_elements(p_leagues) with ordinality as e(l, ord)
  on conflict (period_id, league_id) do update
    set is_offered = excluded.is_offered, sort_order = excluded.sort_order;

  update public.registration_period_leagues
     set is_offered = false
   where period_id = v_period_id and is_offered and not (league_id = any (v_league_ids));

  select updated_at into v_updated_at from public.registration_periods where id = v_period_id;
  return jsonb_build_object('periodId', v_period_id, 'updatedAt', to_jsonb(v_updated_at));
end;
$$;

comment on function public.save_registration_period(uuid, uuid, jsonb, jsonb, text, uuid) is
  'Creates (p_period_id null) or edits a registration period and upserts its league rows in one transaction. '
  'A stale p_expected_updated_at is refused (P0001 HINT registration_changed); a league outside the organization '
  'too (HINT registration_league_not_in_organization). Leagues left out are set not offered, never deleted. Service role only.';

revoke all on function public.save_registration_period(uuid, uuid, jsonb, jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.save_registration_period(uuid, uuid, jsonb, jsonb, text, uuid) to service_role;

-- 9) A league's settings for a period ---------------------------------------------
-- The league's age range (on leagues, kept for every period) and its fee, payment
-- instructions and capacity in the period, in one transaction. Lock order: the
-- period row, then the period's league row (as save_registration_period). The
-- expected stamp is the period league row's updated_at, compared as a timestamptz;
-- every save bumps it, ages included. leagues_guard_registration_age_update lets
-- the service role through; the web service authorizes the admin and passes them
-- as p_actor.
create or replace function public.save_league_registration_settings(
  p_league_id uuid,
  p_period_league_id uuid,
  p_settings jsonb,
  p_expected_updated_at text,
  p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period_id uuid;
  v_period_organization uuid;
  v_row public.registration_period_leagues%rowtype;
  v_updated_at timestamptz;
begin
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then
    raise exception 'Settings must be an object.'
      using errcode = '22023', hint = 'invalid_registration_input';
  end if;

  select period_id into v_period_id
    from public.registration_period_leagues where id = p_period_league_id;
  if found then
    select organization_id into v_period_organization
      from public.registration_periods where id = v_period_id
      for share;
    select * into v_row
      from public.registration_period_leagues where id = p_period_league_id
      for update;
  end if;
  if v_row.id is null
     or v_row.league_id <> p_league_id
     or v_row.period_id <> v_period_id
     or not exists (
       select 1 from public.leagues
        where id = p_league_id and organization_id = v_period_organization) then
    raise exception 'This league is not part of that registration period.'
      using errcode = 'P0001', hint = 'registration_league_not_in_period';
  end if;
  if p_expected_updated_at is null
     or v_row.updated_at is distinct from p_expected_updated_at::timestamptz then
    raise exception 'This changed since you opened it.'
      using errcode = 'P0001', hint = 'registration_changed';
  end if;

  update public.leagues
     set registration_age_min = (p_settings ->> 'ageMin')::smallint,
         registration_age_max = (p_settings ->> 'ageMax')::smallint
   where id = p_league_id;

  update public.registration_period_leagues
     set fee_cents = (p_settings ->> 'feeCents')::integer,
         payment_instructions = nullif(p_settings ->> 'paymentInstructions', ''),
         capacity = (p_settings ->> 'capacity')::integer
   where id = p_period_league_id
  returning updated_at into v_updated_at;

  return jsonb_build_object('updatedAt', to_jsonb(v_updated_at));
end;
$$;

comment on function public.save_league_registration_settings(uuid, uuid, jsonb, text, uuid) is
  'Saves a league''s registration ages (leagues.registration_age_min / _max) and its fee, payment instructions and '
  'capacity in a period (p_settings keys ageMin, ageMax, feeCents, paymentInstructions, capacity; null clears) in '
  'one transaction, locking the period then its league row. A stale p_expected_updated_at (the period league row''s) '
  'is refused (P0001 HINT registration_changed); a league not in the period, or no longer in its organization, too '
  '(HINT registration_league_not_in_period). Returns the new updatedAt. Service role only.';

revoke all on function public.save_league_registration_settings(uuid, uuid, jsonb, text, uuid) from public, anon, authenticated;
grant execute on function public.save_league_registration_settings(uuid, uuid, jsonb, text, uuid) to service_role;
