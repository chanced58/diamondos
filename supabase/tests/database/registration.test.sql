BEGIN;
SELECT plan(66);

-- Rec league registration (20261224000001): the tables' guards, submit_registration
-- and replace_registration_questions.

-- SQLSTATE and HINT of the error a statement raises ('<state>' or '<state> <hint>'),
-- NULL when it succeeds.
CREATE FUNCTION pg_temp.error_of(p_sql text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_state text;
  v_hint text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;
  RETURN v_state || coalesce(' ' || nullif(v_hint, ''), '');
END;
$$;

-- The contact a family sends, with the waiver hash and questions revision the period
-- has now (20261224000004 checks both); PA's by default.
CREATE FUNCTION pg_temp.contact(p_period_id uuid DEFAULT 'ab400000-0000-4000-8000-000000000001')
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT '{"parentFirstName":"Pat","parentLastName":"Parent","parentEmail":"pat@example.test",
           "parentPhone":"555-0100","emergencyName":"Em Contact","emergencyPhone":"555-0101"}'::jsonb
    || jsonb_build_object(
         'waiverSha256', coalesce(
           (SELECT encode(sha256(convert_to(waiver_text, 'UTF8')), 'hex')
              FROM public.registration_periods WHERE id = p_period_id), '0f0f'),
         'questionsRevision', coalesce(
           (SELECT questions_revision FROM public.registration_periods WHERE id = p_period_id), 0))
$$;

CREATE FUNCTION pg_temp.player(p_period_league_id uuid, p_first_name text)
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT jsonb_build_object('periodLeagueId', p_period_league_id, 'firstName', p_first_name,
    'lastName', 'Kid', 'dateOfBirth', '2016-05-01', 'gender', 'female',
    'answers', '[{"questionId":"q1","label":"Shirt size","value":"M"}]'::jsonb)
$$;

-- Users: 1 creator, 2 league admin of A1, 3 league manager of A1.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('ab100000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'registration-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 3) AS n
ON CONFLICT (id) DO NOTHING;

-- Organizations A and B; leagues A1, A2, A3 in A and B1 in B.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('ab200000-0000-4000-8000-000000000001', 'Registration Org A', 'ab100000-0000-4000-8000-000000000001'),
  ('ab200000-0000-4000-8000-000000000002', 'Registration Org B', 'ab100000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('ab300000-0000-4000-8000-000000000001', 'Registration A1', 'registration-a1-test',
   'ab100000-0000-4000-8000-000000000001', 'ab200000-0000-4000-8000-000000000001'),
  ('ab300000-0000-4000-8000-000000000002', 'Registration A2', 'registration-a2-test',
   'ab100000-0000-4000-8000-000000000001', 'ab200000-0000-4000-8000-000000000001'),
  ('ab300000-0000-4000-8000-000000000003', 'Registration A3', 'registration-a3-test',
   'ab100000-0000-4000-8000-000000000001', 'ab200000-0000-4000-8000-000000000001'),
  ('ab300000-0000-4000-8000-000000000004', 'Registration B1', 'registration-b1-test',
   'ab100000-0000-4000-8000-000000000001', 'ab200000-0000-4000-8000-000000000002');

INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('ab300000-0000-4000-8000-000000000001', 'ab100000-0000-4000-8000-000000000002', 'league_admin'),
  ('ab300000-0000-4000-8000-000000000001', 'ab100000-0000-4000-8000-000000000003', 'league_manager');

-- Periods: PA (A, published, open), PD (A, draft, open window), PB (B, published, opens tomorrow).
INSERT INTO public.registration_periods
  (id, organization_id, season_name, opens_at, closes_at, time_zone, age_as_of, waiver_text, contact_email, status)
VALUES
  ('ab400000-0000-4000-8000-000000000001', 'ab200000-0000-4000-8000-000000000001', 'Spring 2027',
   now() - interval '1 day', now() + interval '30 days', 'America/Chicago', '2027-05-01', 'Waiver A',
   'a@example.test', 'published'),
  ('ab400000-0000-4000-8000-000000000002', 'ab200000-0000-4000-8000-000000000001', 'Fall 2027',
   now() - interval '1 day', now() + interval '30 days', 'America/Chicago', '2027-09-01', 'Waiver A',
   'a@example.test', 'draft'),
  ('ab400000-0000-4000-8000-000000000003', 'ab200000-0000-4000-8000-000000000002', 'Spring 2027',
   now() + interval '1 day', now() + interval '2 days', 'America/Chicago', '2027-05-01', 'Waiver B',
   'b@example.test', 'published');

-- Period leagues: PL1 (PA, A1), PL2 (PA, A2, not offered), PL3 (PA, A3, capacity 1),
-- PLD (PD, A1), PLB (PB, B1).
INSERT INTO public.registration_period_leagues (id, period_id, league_id, is_offered, capacity) VALUES
  ('ab500000-0000-4000-8000-000000000001', 'ab400000-0000-4000-8000-000000000001', 'ab300000-0000-4000-8000-000000000001', true, NULL),
  ('ab500000-0000-4000-8000-000000000002', 'ab400000-0000-4000-8000-000000000001', 'ab300000-0000-4000-8000-000000000002', false, NULL),
  ('ab500000-0000-4000-8000-000000000003', 'ab400000-0000-4000-8000-000000000001', 'ab300000-0000-4000-8000-000000000003', true, 1),
  ('ab500000-0000-4000-8000-000000000004', 'ab400000-0000-4000-8000-000000000002', 'ab300000-0000-4000-8000-000000000001', true, NULL),
  ('ab500000-0000-4000-8000-000000000005', 'ab400000-0000-4000-8000-000000000003', 'ab300000-0000-4000-8000-000000000004', true, NULL);

-- ── Access ──────────────────────────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'ab100000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$ SELECT count(*) FROM public.registrations $$,
  '42501', NULL, 'signed-in users cannot read registrations');
SELECT throws_ok(
  $$ SELECT count(*) FROM public.registration_submissions $$,
  '42501', NULL, 'signed-in users cannot read submissions');
SELECT throws_ok(
  $$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', gen_random_uuid(), NULL,
       '{}'::jsonb, '[]'::jsonb) $$,
  '42501', NULL, 'signed-in users cannot call submit_registration');
RESET ROLE;
-- The rest runs as the service role would: no signed-in user.
SELECT set_config('request.jwt.claim.sub', '', true);

SELECT ok(NOT has_table_privilege('anon', 'public.registration_periods', 'SELECT'),
  'anonymous visitors cannot read registration periods');
SELECT ok(NOT has_function_privilege('anon', 'public.replace_registration_questions(uuid, jsonb)', 'EXECUTE'),
  'anonymous visitors cannot replace questions');
SELECT ok(has_function_privilege('service_role', 'public.submit_registration(uuid, uuid, text, jsonb, jsonb)', 'EXECUTE'),
  'the service role can submit registrations');

-- ── Guards ──────────────────────────────────────────────────────────────────
SELECT is(
  pg_temp.error_of($$ INSERT INTO public.registration_period_leagues (period_id, league_id)
    VALUES ('ab400000-0000-4000-8000-000000000001', 'ab300000-0000-4000-8000-000000000004') $$),
  'P0001 registration_league_not_in_organization',
  'a period cannot offer a league of another organization');
SELECT throws_ok(
  $$ INSERT INTO public.registration_periods
       (organization_id, season_name, opens_at, closes_at, time_zone, age_as_of, waiver_text, contact_email, status)
     VALUES ('ab200000-0000-4000-8000-000000000001', 'Summer 2027', now(), now() + interval '1 day',
             'America/Chicago', '2027-06-01', 'Waiver', 'a@example.test', 'published') $$,
  '23505', NULL, 'an organization has at most one published period');
SELECT is(
  pg_temp.error_of($$ UPDATE public.leagues SET registration_age_min = 11, registration_age_max = 10
    WHERE id = 'ab300000-0000-4000-8000-000000000001' $$),
  '23514', 'a league''s minimum age cannot be above its maximum');
SELECT is(
  pg_temp.error_of($$ UPDATE public.leagues SET registration_age_min = 2
    WHERE id = 'ab300000-0000-4000-8000-000000000001' $$),
  '23514', 'a league''s age range starts at 3');
SELECT has_trigger('public', 'registrations', 'trg_registrations_touch_updated_at',
  'registrations keep updated_at current');

-- RLS lets any league staff update leagues; only admins change the age range.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'ab100000-0000-4000-8000-000000000003', true);
SELECT throws_ok(
  $$ UPDATE public.leagues SET registration_age_min = 9, registration_age_max = 10
      WHERE id = 'ab300000-0000-4000-8000-000000000001' $$,
  'P0001', 'Only league admins change a league''s registration ages.',
  'a league manager cannot change the registration ages');
SELECT set_config('request.jwt.claim.sub', 'ab100000-0000-4000-8000-000000000002', true);
SELECT lives_ok(
  $$ UPDATE public.leagues SET registration_age_min = 9, registration_age_max = 10
      WHERE id = 'ab300000-0000-4000-8000-000000000001' $$,
  'a league admin can change the registration ages');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT is(
  (SELECT registration_age_min || '-' || registration_age_max FROM public.leagues
    WHERE id = 'ab300000-0000-4000-8000-000000000001'),
  '9-10', 'the league admin''s age range was saved');

-- ── Closed periods ──────────────────────────────────────────────────────────
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000003', gen_random_uuid(),
    'ip-closed', pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000005', 'Al'))) $$),
  'P0001 registration_closed', 'a submit before the period opens is refused');

UPDATE public.registration_periods
   SET opens_at = now() - interval '2 days', closes_at = now() - interval '1 day'
 WHERE id = 'ab400000-0000-4000-8000-000000000003';
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000003', gen_random_uuid(),
    'ip-closed', pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000005', 'Al'))) $$),
  'P0001 registration_closed', 'a submit after the period closes is refused');

UPDATE public.registration_periods SET closes_at = now() WHERE id = 'ab400000-0000-4000-8000-000000000003';
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000003', gen_random_uuid(),
    'ip-closed', pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000005', 'Al'))) $$),
  'P0001 registration_closed', 'a period is closed at its closing time');

SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000002', gen_random_uuid(),
    'ip-closed', pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000004', 'Al'))) $$),
  'P0001 registration_closed', 'a submit to a draft period is refused');

SELECT is(
  (SELECT count(*)::int FROM public.registration_submissions
    WHERE period_id IN ('ab400000-0000-4000-8000-000000000002', 'ab400000-0000-4000-8000-000000000003')),
  0, 'a refused submit to a closed period writes no submission');

-- ── Refused input on an open period ─────────────────────────────────────────
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', gen_random_uuid(),
    'ip-refused', pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000002', 'Al'))) $$),
  'P0001 registration_league_not_offered', 'a league the period does not offer is refused');
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', gen_random_uuid(),
    'ip-refused', pg_temp.contact(), jsonb_build_array(
      pg_temp.player('ab500000-0000-4000-8000-000000000001', 'Al'),
      pg_temp.player('ab500000-0000-4000-8000-000000000004', 'Bo'))) $$),
  'P0001 registration_league_not_offered', 'a league of another period is refused');
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', gen_random_uuid(),
    'ip-refused', pg_temp.contact(),
    (SELECT jsonb_agg(pg_temp.player('ab500000-0000-4000-8000-000000000001', 'Kid ' || n)) FROM generate_series(1, 7) AS n)) $$),
  '22023 invalid_registration_input', 'seven players in one submit are refused');
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', gen_random_uuid(),
    'ip-refused', pg_temp.contact(), '[]'::jsonb) $$),
  '22023 invalid_registration_input', 'a submit with no players is refused');
SELECT is(
  (SELECT count(*)::int FROM public.registration_submissions WHERE period_id = 'ab400000-0000-4000-8000-000000000001'),
  0, 'refused submits write no submission');

-- ── A valid submit ──────────────────────────────────────────────────────────
CREATE TEMP TABLE first_submit AS
SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', 'ab700000-0000-4000-8000-000000000001',
  'ip-a', pg_temp.contact(), jsonb_build_array(
    pg_temp.player('ab500000-0000-4000-8000-000000000001', 'Ann'),
    pg_temp.player('ab500000-0000-4000-8000-000000000001', 'Ben'))) AS r;

SELECT is((SELECT r ->> 'duplicate' FROM first_submit), 'false', 'a new submit is not a duplicate');
SELECT is((SELECT jsonb_array_length(r -> 'registrations') FROM first_submit), 2,
  'a submit with two players returns two registrations');
SELECT is(
  (SELECT string_agg(g.first_name || ':' || (g.period_league_id::text = x.item ->> 'periodLeagueId')
                     || ':' || (x.item ->> 'waitlisted'), ',' ORDER BY x.ord)
     FROM first_submit f
     CROSS JOIN LATERAL jsonb_array_elements(f.r -> 'registrations') WITH ORDINALITY AS x(item, ord)
     JOIN public.registrations g ON g.id = (x.item ->> 'id')::uuid
    WHERE g.submission_id = (f.r ->> 'submissionId')::uuid),
  'Ann:true:false,Ben:true:false',
  'the registrations come back in the players'' order with their league, none waitlisted');
SELECT is(
  (SELECT status || '/' || paid || '/' || date_of_birth || '/' || gender || '/' || (answers -> 0 ->> 'label')
     FROM public.registrations WHERE first_name = 'Ann'),
  'pending/false/2016-05-01/female/Shirt size',
  'a registration is stored pending and unpaid with its details and answers');
SELECT is(
  (SELECT parent_email || '/' || emergency_name || '/' || ip_hash || '/'
          || (waiver_sha256 = encode(sha256(convert_to('Waiver A', 'UTF8')), 'hex')) || '/' || (waiver_accepted_at = now())
     FROM public.registration_submissions WHERE idempotency_key = 'ab700000-0000-4000-8000-000000000001'),
  'pat@example.test/Em Contact/ip-a/true/true',
  'the submission stores the contacts, the address hash and the waiver accepted');

SELECT is(
  (SELECT string_agg(r.first_name || ':' || r.ordinal, ',' ORDER BY r.ordinal)
     FROM public.registrations r
     JOIN public.registration_submissions s ON s.id = r.submission_id
    WHERE s.idempotency_key = 'ab700000-0000-4000-8000-000000000001'),
  'Ann:0,Ben:1', 'each registration stores its place in the family''s list');

-- A replay answers in the order submitted, even when the clock put Ben first.
UPDATE public.registrations SET created_at = created_at - interval '1 hour'
 WHERE first_name = 'Ben' AND period_league_id = 'ab500000-0000-4000-8000-000000000001';

-- ── The same submit again ───────────────────────────────────────────────────
CREATE TEMP TABLE retry_submit AS
SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', 'ab700000-0000-4000-8000-000000000001',
  'ip-a', pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000001', 'Zed'))) AS r;

SELECT is((SELECT r ->> 'duplicate' FROM retry_submit), 'true', 'a repeated idempotency key is a duplicate');
SELECT is((SELECT r ->> 'submissionId' FROM retry_submit), (SELECT r ->> 'submissionId' FROM first_submit),
  'a duplicate returns the stored submission');
SELECT is((SELECT r -> 'registrations' FROM retry_submit), (SELECT r -> 'registrations' FROM first_submit),
  'a duplicate returns the stored registrations in order');
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000003',
    'ab700000-0000-4000-8000-000000000001', 'ip-a', pg_temp.contact(),
    jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000005', 'Zed'))) $$),
  '22023 invalid_registration_input', 'a key already used on another period is refused');
SELECT is(
  (SELECT count(*)::int FROM public.registrations r
     JOIN public.registration_submissions s ON s.id = r.submission_id
    WHERE s.period_id = 'ab400000-0000-4000-8000-000000000001'),
  2, 'a duplicate writes no registration');

-- ── Capacity ────────────────────────────────────────────────────────────────
CREATE TEMP TABLE capacity_submit AS
SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', 'ab700000-0000-4000-8000-000000000002',
  'ip-b', pg_temp.contact(), jsonb_build_array(
    pg_temp.player('ab500000-0000-4000-8000-000000000003', 'Cal'),
    pg_temp.player('ab500000-0000-4000-8000-000000000003', 'Dee'))) AS r;

SELECT is(
  (SELECT string_agg(x.item ->> 'waitlisted', ',' ORDER BY x.ord)
     FROM capacity_submit f
     CROSS JOIN LATERAL jsonb_array_elements(f.r -> 'registrations') WITH ORDINALITY AS x(item, ord)),
  'false,true', 'two players into a league with room for one: the second is waitlisted');
SELECT is(
  (SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', 'ab700000-0000-4000-8000-000000000003',
     'ip-b', pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000003', 'Eve')))
     -> 'registrations' -> 0 ->> 'waitlisted'),
  'true', 'a later registration into a full league is waitlisted');

UPDATE public.registrations SET status = 'rejected'
 WHERE period_league_id = 'ab500000-0000-4000-8000-000000000003';
SELECT is(
  (SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', 'ab700000-0000-4000-8000-000000000004',
     'ip-b', pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000003', 'Fay')))
     -> 'registrations' -> 0 ->> 'waitlisted'),
  'false', 'rejected registrations do not count toward capacity');
SELECT is(
  (SELECT string_agg(first_name || ':' || waitlisted, ',' ORDER BY created_at)
     FROM public.registrations WHERE period_league_id = 'ab500000-0000-4000-8000-000000000003'),
  'Cal:false,Dee:true,Eve:true,Fay:false', 'each registration stores whether it was waitlisted');

-- ── Rate limit ──────────────────────────────────────────────────────────────
SELECT is(
  (SELECT count(s.r ->> 'submissionId')::int
     FROM (SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', gen_random_uuid(), 'ip-rate',
             pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000001', 'Ray'))) AS r
             FROM generate_series(1, 10)) AS s),
  10, 'ten submits in an hour from one address are taken');
SELECT is(
  (SELECT count(*)::int FROM public.registration_submissions WHERE ip_hash = 'ip-rate'),
  10, 'each of the ten is stored');
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', gen_random_uuid(),
    'ip-rate', pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000001', 'Ray'))) $$),
  'P0001 registration_rate_limited', 'the eleventh submit in an hour from one address is refused');
SELECT is(
  (SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', gen_random_uuid(), NULL,
     pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000001', 'Ray')))
     ->> 'duplicate'),
  'false', 'a submit without an address hash is not rate limited');

UPDATE public.registration_submissions SET created_at = now() - interval '2 hours' WHERE ip_hash = 'ip-rate';
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', gen_random_uuid(),
    'ip-rate', pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000001', 'Ray'))) $$),
  NULL, 'submits older than an hour do not count');

-- ── Questions ───────────────────────────────────────────────────────────────
SELECT lives_ok(
  $$ SELECT public.replace_registration_questions('ab400000-0000-4000-8000-000000000001', '[
       {"id":"ab600000-0000-4000-8000-000000000001","label":"Shirt size","helpText":null,"kind":"single_choice",
        "options":["S","M"],"required":true,"leagueIds":null},
       {"label":"Allergies","helpText":"Anything we should know","kind":"long_text","options":[],"required":false,
        "leagueIds":["ab300000-0000-4000-8000-000000000001"]}
     ]'::jsonb) $$,
  'questions are saved');
SELECT is(
  (SELECT string_agg(label || '@' || sort_order || ':' || kind || ':' || array_to_string(options, '|') || ':'
                     || required || ':' || coalesce(array_to_string(league_ids, '|'), 'all'), ',' ORDER BY sort_order)
     FROM public.registration_questions WHERE period_id = 'ab400000-0000-4000-8000-000000000001'),
  'Shirt size@0:single_choice:S|M:true:all,Allergies@1:long_text::false:ab300000-0000-4000-8000-000000000001',
  'questions are stored in order with their kind, options, required and leagues');
SELECT is(
  (SELECT id FROM public.registration_questions WHERE label = 'Shirt size'),
  'ab600000-0000-4000-8000-000000000001'::uuid, 'a question sent with its id keeps it');

SELECT public.replace_registration_questions('ab400000-0000-4000-8000-000000000001', '[
  {"label":"Allergies","helpText":null,"kind":"long_text","options":[],"required":false,"leagueIds":null}
]'::jsonb);
SELECT is(
  (SELECT string_agg(label, ',') FROM public.registration_questions WHERE period_id = 'ab400000-0000-4000-8000-000000000001'),
  'Allergies', 'replacing the questions removes those left out');

SELECT is(
  pg_temp.error_of($$ SELECT public.replace_registration_questions('ab400000-0000-4000-8000-000000000001',
    (SELECT jsonb_agg(jsonb_build_object('label', 'Question ' || n, 'helpText', NULL, 'kind', 'short_text',
       'options', '[]'::jsonb, 'required', false, 'leagueIds', NULL)) FROM generate_series(1, 31) AS n)) $$),
  '22023 registration_question_limit', 'thirty-one questions are refused');
SELECT is(
  (SELECT count(*)::int FROM public.registration_questions WHERE period_id = 'ab400000-0000-4000-8000-000000000001'),
  1, 'a refused replace leaves the questions as they were');

-- ── save_registration_period ────────────────────────────────────────────────
CREATE TEMP TABLE saved (label text PRIMARY KEY, result jsonb);
CREATE FUNCTION pg_temp.period_json(p_season text)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('seasonName', p_season, 'opensAt', '2027-02-01T00:00:00Z', 'closesAt', '2027-03-01T00:00:00Z',
    'timeZone', 'America/Chicago', 'ageAsOf', '2027-04-30', 'introText', NULL, 'waiverText', 'Waiver',
    'contactEmail', 'a@example.test', 'contactPhone', NULL)
$$;

INSERT INTO saved SELECT 'create', public.save_registration_period(NULL, 'ab200000-0000-4000-8000-000000000001',
  pg_temp.period_json('Created'),
  '[{"leagueId":"ab300000-0000-4000-8000-000000000002","isOffered":true},{"leagueId":"ab300000-0000-4000-8000-000000000003","isOffered":true}]'::jsonb,
  NULL, 'ab100000-0000-4000-8000-000000000002');
SELECT ok((SELECT (result ->> 'periodId')::uuid FROM saved WHERE label = 'create') IN
  (SELECT id FROM public.registration_periods WHERE season_name = 'Created'), 'creating a period returns its id');
SELECT is(
  (SELECT count(*)::int FROM public.registration_period_leagues WHERE period_id = (SELECT (result ->> 'periodId')::uuid FROM saved WHERE label = 'create')),
  2, 'creating a period writes a row per league');

SELECT is(
  pg_temp.error_of($$ SELECT public.save_registration_period('ab400000-0000-4000-8000-000000000002',
    'ab200000-0000-4000-8000-000000000001', pg_temp.period_json('Stale'), '[]'::jsonb,
    '2000-01-01T00:00:00+00:00', 'ab100000-0000-4000-8000-000000000002') $$),
  'P0001 registration_changed', 'a stale stamp is refused');
SELECT is(
  (SELECT season_name FROM public.registration_periods WHERE id = 'ab400000-0000-4000-8000-000000000002'),
  'Fall 2027', 'a refused edit changes nothing');

SELECT is(
  pg_temp.error_of($$ SELECT public.save_registration_period(NULL, 'ab200000-0000-4000-8000-000000000001',
    pg_temp.period_json('Leftover'),
    '[{"leagueId":"ab300000-0000-4000-8000-000000000004","isOffered":true}]'::jsonb,
    NULL, 'ab100000-0000-4000-8000-000000000002') $$),
  'P0001 registration_league_not_in_organization', 'a league of another organization is refused');
SELECT is(
  (SELECT count(*)::int FROM public.registration_periods WHERE season_name = 'Leftover'),
  0, 'a refused create leaves no period');

INSERT INTO saved SELECT 'edit', public.save_registration_period((SELECT (result ->> 'periodId')::uuid FROM saved WHERE label = 'create'),
  'ab200000-0000-4000-8000-000000000001', pg_temp.period_json('Created'),
  '[{"leagueId":"ab300000-0000-4000-8000-000000000002","isOffered":true}]'::jsonb,
  (SELECT result ->> 'updatedAt' FROM saved WHERE label = 'create'), 'ab100000-0000-4000-8000-000000000002');
SELECT ok(
  (SELECT is_offered = false FROM public.registration_period_leagues
    WHERE period_id = (SELECT (result ->> 'periodId')::uuid FROM saved WHERE label = 'create')
      AND league_id = 'ab300000-0000-4000-8000-000000000003'),
  'a league left out of an edit is kept, set not offered');

-- ── save_league_registration_settings ───────────────────────────────────────
SELECT ok(NOT has_function_privilege('authenticated',
    'public.save_league_registration_settings(uuid, uuid, jsonb, text, uuid)', 'EXECUTE'),
  'signed-in users cannot save league registration settings');
SELECT is(
  pg_temp.error_of($$ SELECT public.save_league_registration_settings('ab300000-0000-4000-8000-000000000003',
    'ab500000-0000-4000-8000-000000000003',
    '{"ageMin":8,"ageMax":10,"feeCents":5000,"paymentInstructions":"Venmo","capacity":2}'::jsonb,
    '2000-01-01T00:00:00+00:00', 'ab100000-0000-4000-8000-000000000002') $$),
  'P0001 registration_changed', 'a stale settings stamp is refused');
SELECT is(
  (SELECT coalesce(registration_age_min::text, 'none') FROM public.leagues WHERE id = 'ab300000-0000-4000-8000-000000000003')
    || '/' || (SELECT coalesce(fee_cents::text, 'none') || '/' || capacity FROM public.registration_period_leagues
                WHERE id = 'ab500000-0000-4000-8000-000000000003'),
  'none/none/1', 'a refused settings save changes neither the ages nor the fee and capacity');

INSERT INTO saved SELECT 'settings', public.save_league_registration_settings('ab300000-0000-4000-8000-000000000003',
  'ab500000-0000-4000-8000-000000000003',
  '{"ageMin":8,"ageMax":10,"feeCents":5000,"paymentInstructions":"Venmo","capacity":2}'::jsonb,
  (SELECT updated_at::text FROM public.registration_period_leagues WHERE id = 'ab500000-0000-4000-8000-000000000003'),
  'ab100000-0000-4000-8000-000000000002');
SELECT is(
  (SELECT registration_age_min || '-' || registration_age_max FROM public.leagues WHERE id = 'ab300000-0000-4000-8000-000000000003')
    || '/' || (SELECT fee_cents || '/' || payment_instructions || '/' || capacity FROM public.registration_period_leagues
                WHERE id = 'ab500000-0000-4000-8000-000000000003'),
  '8-10/5000/Venmo/2',
  'a settings save writes the ages to the league and the fee, instructions and capacity to the period league');
SELECT ok(
  (SELECT (result ->> 'updatedAt')::timestamptz FROM saved WHERE label = 'settings')
    = (SELECT updated_at FROM public.registration_period_leagues WHERE id = 'ab500000-0000-4000-8000-000000000003'),
  'a settings save returns the period league''s new stamp');
SELECT is(
  pg_temp.error_of($$ SELECT public.save_league_registration_settings('ab300000-0000-4000-8000-000000000001',
    'ab500000-0000-4000-8000-000000000003', '{"ageMin":null,"ageMax":null,"feeCents":null,"paymentInstructions":null,"capacity":null}'::jsonb,
    (SELECT updated_at::text FROM public.registration_period_leagues WHERE id = 'ab500000-0000-4000-8000-000000000003'),
    'ab100000-0000-4000-8000-000000000002') $$),
  'P0001 registration_league_not_in_period', 'settings for a league the period row is not for are refused');

-- ── A league that moved to another organization ─────────────────────────────
UPDATE public.leagues SET organization_id = 'ab200000-0000-4000-8000-000000000002'
 WHERE id = 'ab300000-0000-4000-8000-000000000001';
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ab400000-0000-4000-8000-000000000001', gen_random_uuid(),
    NULL, pg_temp.contact(), jsonb_build_array(pg_temp.player('ab500000-0000-4000-8000-000000000001', 'Moe'))) $$),
  'P0001 registration_league_not_offered', 'a league moved to another organization is no longer offered');

SELECT is(
  pg_temp.error_of($$ SELECT public.save_registration_period('ab400000-0000-4000-8000-000000000001',
    'ab200000-0000-4000-8000-000000000001', pg_temp.period_json('Spring 2027'),
    '[{"leagueId":"ab300000-0000-4000-8000-000000000001","isOffered":false}]'::jsonb,
    (SELECT updated_at::text FROM public.registration_periods WHERE id = 'ab400000-0000-4000-8000-000000000001'),
    'ab100000-0000-4000-8000-000000000002') $$),
  'P0001 registration_league_not_in_organization',
  'a league already on the period that moved to another organization can''t be re-saved');
SELECT ok(
  (SELECT is_offered FROM public.registration_period_leagues WHERE id = 'ab500000-0000-4000-8000-000000000001'),
  'the moved league''s period row is unchanged after the refused save');

SELECT * FROM finish();
ROLLBACK;
