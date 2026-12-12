BEGIN;
SELECT plan(22);

-- Registration review fixes (20261224000004): a league move keeps registration
-- history, submit_registration checks the waiver and the questions revision in its
-- transaction and serializes one address's submits, and replacing questions bumps
-- the revision without moving the period's updated_at.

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

-- The contact a family sends, with the period's current waiver hash and questions revision.
CREATE FUNCTION pg_temp.contact(p_period_id uuid)
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT '{"parentFirstName":"Pat","parentLastName":"Parent","parentEmail":"pat@example.test",
           "parentPhone":"555-0100","emergencyName":"Em Contact","emergencyPhone":"555-0101"}'::jsonb
    || jsonb_build_object(
         'waiverSha256', (SELECT encode(sha256(convert_to(waiver_text, 'UTF8')), 'hex')
                            FROM public.registration_periods WHERE id = p_period_id),
         'questionsRevision', (SELECT questions_revision FROM public.registration_periods WHERE id = p_period_id))
$$;

CREATE FUNCTION pg_temp.players(p_period_league_id uuid)
RETURNS jsonb
LANGUAGE sql
AS $$
  SELECT jsonb_build_array(jsonb_build_object('periodLeagueId', p_period_league_id, 'firstName', 'Kit',
    'lastName', 'Kid', 'dateOfBirth', '2016-05-01', 'answers', '[]'::jsonb))
$$;

-- Users: 1 creator. Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('ae100000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'registration-fixes-1@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

-- Organizations made by hand: T (with league LT and its own published period) and U
-- (league LU, no period). LS1 and LS2 name no organization, so each gets its own
-- automatic one.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('ae200000-0000-4000-8000-000000000001', 'Fixes Org T', 'ae100000-0000-4000-8000-000000000001'),
  ('ae200000-0000-4000-8000-000000000002', 'Fixes Org U', 'ae100000-0000-4000-8000-000000000001');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('ae300000-0000-4000-8000-000000000001', 'Fixes LT', 'fixes-lt-test',
   'ae100000-0000-4000-8000-000000000001', 'ae200000-0000-4000-8000-000000000001'),
  ('ae300000-0000-4000-8000-000000000002', 'Fixes LU', 'fixes-lu-test',
   'ae100000-0000-4000-8000-000000000001', 'ae200000-0000-4000-8000-000000000002'),
  ('ae300000-0000-4000-8000-000000000003', 'Fixes LS1', 'fixes-ls1-test',
   'ae100000-0000-4000-8000-000000000001', NULL),
  ('ae300000-0000-4000-8000-000000000004', 'Fixes LS2', 'fixes-ls2-test',
   'ae100000-0000-4000-8000-000000000001', NULL);

CREATE TEMP TABLE auto_orgs ON COMMIT DROP AS
SELECT id AS league_id, organization_id AS id FROM public.leagues
 WHERE id IN ('ae300000-0000-4000-8000-000000000003', 'ae300000-0000-4000-8000-000000000004');

-- Periods: PT (T, published, open, stamped in 2020), P1 (LS1's organization,
-- published), P1D (LS1's organization, draft, no leagues), P2 (LS2's organization,
-- published).
INSERT INTO public.registration_periods
  (id, organization_id, season_name, opens_at, closes_at, time_zone, age_as_of, waiver_text, contact_email,
   status, updated_at)
VALUES
  ('ae400000-0000-4000-8000-000000000001', 'ae200000-0000-4000-8000-000000000001', 'Spring 2027',
   now() - interval '1 day', now() + interval '30 days', 'America/Chicago', '2027-05-01', 'Waiver T — signé',
   't@example.test', 'published', '2020-01-01 00:00:00+00'),
  ('ae400000-0000-4000-8000-000000000002',
   (SELECT id FROM auto_orgs WHERE league_id = 'ae300000-0000-4000-8000-000000000003'), 'Spring 2027',
   now() - interval '1 day', now() + interval '30 days', 'America/Chicago', '2027-05-01', 'Waiver S1',
   's1@example.test', 'published', now()),
  ('ae400000-0000-4000-8000-000000000003',
   (SELECT id FROM auto_orgs WHERE league_id = 'ae300000-0000-4000-8000-000000000003'), 'Fall 2027',
   now() - interval '1 day', now() + interval '30 days', 'America/Chicago', '2027-09-01', 'Waiver S1',
   's1@example.test', 'draft', now()),
  ('ae400000-0000-4000-8000-000000000004',
   (SELECT id FROM auto_orgs WHERE league_id = 'ae300000-0000-4000-8000-000000000004'), 'Spring 2027',
   now() - interval '1 day', now() + interval '30 days', 'America/Chicago', '2027-05-01', 'Waiver S2',
   's2@example.test', 'published', now());

INSERT INTO public.registration_period_leagues (id, period_id, league_id) VALUES
  ('ae500000-0000-4000-8000-000000000001', 'ae400000-0000-4000-8000-000000000001', 'ae300000-0000-4000-8000-000000000001'),
  ('ae500000-0000-4000-8000-000000000002', 'ae400000-0000-4000-8000-000000000002', 'ae300000-0000-4000-8000-000000000003'),
  ('ae500000-0000-4000-8000-000000000003', 'ae400000-0000-4000-8000-000000000004', 'ae300000-0000-4000-8000-000000000004');

-- P1's family: one submission and an accepted registration.
INSERT INTO public.registration_submissions
  (id, period_id, idempotency_key, parent_first_name, parent_last_name, parent_email, parent_phone,
   emergency_name, emergency_phone, waiver_sha256)
VALUES ('ae600000-0000-4000-8000-000000000001', 'ae400000-0000-4000-8000-000000000002',
        'ae600000-0000-4000-8000-0000000000ff', 'Pat', 'Parent', 'pat@example.test', '555-0100',
        'Em Contact', '555-0101', '0f0f');
INSERT INTO public.registrations (id, submission_id, period_league_id, first_name, last_name, date_of_birth, status)
VALUES ('ae700000-0000-4000-8000-000000000001', 'ae600000-0000-4000-8000-000000000001',
        'ae500000-0000-4000-8000-000000000002', 'Ann', 'Lee', '2016-01-01', 'accepted');

-- ── The organization delete trigger ─────────────────────────────────────────
SELECT has_trigger('public', 'organizations', 'organizations_keep_registration_history',
  'deleting an organization first moves its registration periods');
SELECT ok(NOT has_function_privilege('authenticated',
    'private.keep_registration_history_on_organization_delete()', 'EXECUTE'),
  'signed-in users cannot call the history trigger function');

-- ── LS1 leaves its automatic organization for T ─────────────────────────────
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT is(
  public.move_league_to_organization('ae300000-0000-4000-8000-000000000003', 'ae200000-0000-4000-8000-000000000001'),
  'ae200000-0000-4000-8000-000000000001'::uuid, 'a standalone league moves into T');
SELECT is(
  (SELECT count(*)::int FROM public.organizations
    WHERE id = (SELECT id FROM auto_orgs WHERE league_id = 'ae300000-0000-4000-8000-000000000003')),
  0, 'the automatic organization it left is deleted');
SELECT is(
  (SELECT organization_id FROM public.registration_periods WHERE id = 'ae400000-0000-4000-8000-000000000002'),
  'ae200000-0000-4000-8000-000000000001'::uuid, 'its registration period survives, now T''s');
SELECT is(
  (SELECT status FROM public.registration_periods WHERE id = 'ae400000-0000-4000-8000-000000000002'),
  'archived', 'a published period arriving in an organization with a published period is archived');
SELECT is(
  (SELECT count(*)::int FROM public.registration_submissions WHERE period_id = 'ae400000-0000-4000-8000-000000000002'),
  1, 'its submission survives');
SELECT is(
  (SELECT status || '/' || period_league_id FROM public.registrations WHERE id = 'ae700000-0000-4000-8000-000000000001'),
  'accepted/ae500000-0000-4000-8000-000000000002', 'its accepted registration survives unchanged');
SELECT is(
  (SELECT organization_id || '/' || status FROM public.registration_periods WHERE id = 'ae400000-0000-4000-8000-000000000001'),
  'ae200000-0000-4000-8000-000000000001/published', 'T''s own period is unchanged');
SELECT is(
  (SELECT count(*)::int FROM public.registration_periods WHERE id = 'ae400000-0000-4000-8000-000000000003'),
  0, 'a period with no league in another organization goes with the deleted organization');

-- ── LS2 leaves its automatic organization for U (no published period) ───────
SELECT public.move_league_to_organization('ae300000-0000-4000-8000-000000000004', 'ae200000-0000-4000-8000-000000000002');
SELECT is(
  (SELECT organization_id || '/' || status FROM public.registration_periods WHERE id = 'ae400000-0000-4000-8000-000000000004'),
  'ae200000-0000-4000-8000-000000000002/published',
  'a published period arriving in an organization without one stays published');

-- ── Questions revision ──────────────────────────────────────────────────────
SELECT is(
  (SELECT questions_revision FROM public.registration_periods WHERE id = 'ae400000-0000-4000-8000-000000000001'),
  0, 'a period starts at questions revision 0');
SELECT public.replace_registration_questions('ae400000-0000-4000-8000-000000000001', '[
  {"label":"Shirt size","helpText":null,"kind":"short_text","options":[],"required":false,"leagueIds":null}
]'::jsonb);
SELECT is(
  (SELECT questions_revision FROM public.registration_periods WHERE id = 'ae400000-0000-4000-8000-000000000001'),
  1, 'replacing the questions bumps the revision');
SELECT is(
  (SELECT updated_at FROM public.registration_periods WHERE id = 'ae400000-0000-4000-8000-000000000001'),
  '2020-01-01 00:00:00+00'::timestamptz, 'replacing the questions leaves the period''s updated_at alone');

UPDATE public.registration_periods SET contact_phone = '555-0199' WHERE id = 'ae400000-0000-4000-8000-000000000001';
SELECT is(
  (SELECT updated_at FROM public.registration_periods WHERE id = 'ae400000-0000-4000-8000-000000000001'),
  now(), 'any other change to the period still moves its updated_at');

-- ── Waiver and questions checked in the transaction ─────────────────────────
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ae400000-0000-4000-8000-000000000001', gen_random_uuid(),
    'ip-fixes', pg_temp.contact('ae400000-0000-4000-8000-000000000001') || '{"questionsRevision":0}'::jsonb,
    pg_temp.players('ae500000-0000-4000-8000-000000000001')) $$),
  'P0001 registration_questions_changed', 'a submit answering an earlier revision of the questions is refused');
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ae400000-0000-4000-8000-000000000001', gen_random_uuid(),
    'ip-fixes', pg_temp.contact('ae400000-0000-4000-8000-000000000001')
      || jsonb_build_object('waiverSha256', encode(sha256(convert_to('Waiver T', 'UTF8')), 'hex')),
    pg_temp.players('ae500000-0000-4000-8000-000000000001')) $$),
  'P0001 registration_waiver_changed', 'a submit accepting another waiver text is refused');
SELECT is(
  (SELECT count(*)::int FROM public.registration_submissions WHERE period_id = 'ae400000-0000-4000-8000-000000000001'),
  0, 'refused submits store nothing');

-- ── One address's submits, counted under its lock ───────────────────────────
SELECT is(
  (SELECT count(s.r ->> 'submissionId')::int
     FROM (SELECT public.submit_registration('ae400000-0000-4000-8000-000000000001',
             ('ae800000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'ip-fixes',
             pg_temp.contact('ae400000-0000-4000-8000-000000000001'),
             pg_temp.players('ae500000-0000-4000-8000-000000000001')) AS r
             FROM generate_series(1, 10) AS n) AS s),
  10, 'ten submits from one address with the current waiver and questions are taken');
SELECT is(
  pg_temp.error_of($$ SELECT public.submit_registration('ae400000-0000-4000-8000-000000000001', gen_random_uuid(),
    'ip-fixes', pg_temp.contact('ae400000-0000-4000-8000-000000000001'),
    pg_temp.players('ae500000-0000-4000-8000-000000000001')) $$),
  'P0001 registration_rate_limited', 'the eleventh is refused');
SELECT is(
  (SELECT public.submit_registration('ae400000-0000-4000-8000-000000000001',
     'ae800000-0000-4000-8000-000000000001', 'ip-fixes', '{}'::jsonb, '[]'::jsonb) ->> 'duplicate'),
  'true', 'a retry of a stored key past the limit still gets its stored answer');
SELECT is(
  (SELECT count(*)::int FROM public.registration_submissions WHERE ip_hash = 'ip-fixes'),
  10, 'the address has exactly ten submissions');

SELECT * FROM finish();
ROLLBACK;
