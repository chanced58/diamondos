BEGIN;
SELECT plan(20);

-- Facilities in the database (20270104000004): a new or changed facility or
-- booking is refused for a team whose plan lacks `facilities` (HINT
-- facilities_not_in_plan). Deleting, cascades and account deletion still work.

-- HINT of the error a statement raises, NULL when it succeeds.
CREATE FUNCTION pg_temp.error_hint(p_sql text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_hint text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  -- An error with no hint is still a failure, not a success.
  RETURN coalesce(nullif(v_hint, ''), SQLSTATE || ' ' || SQLERRM);
END;
$$;

CREATE FUNCTION pg_temp.id(p_kind int, n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
  $$ SELECT ('fc' || p_kind || '00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- Users: 1 coaches team 1, 2 coaches team 2, 3 only created some rows.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT pg_temp.id(1, n), '00000000-0000-0000-0000-000000000000', 'facility-plan-' || n || '@example.test',
       'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 3) n
ON CONFLICT (id) DO NOTHING;

-- Team 1 ends up on Free, team 2 is on Starter.
INSERT INTO public.teams (id, name, created_by) VALUES
  (pg_temp.id(2, 1), 'Facility Free', pg_temp.id(1, 1)),
  (pg_temp.id(2, 2), 'Facility Starter', pg_temp.id(1, 2));
INSERT INTO public.team_members (team_id, user_id, role) VALUES
  (pg_temp.id(2, 1), pg_temp.id(1, 1), 'head_coach'),
  (pg_temp.id(2, 2), pg_temp.id(1, 2), 'head_coach');
INSERT INTO public.subscriptions (entity_type, team_id, tier, status) VALUES
  ('team', pg_temp.id(2, 1), 'starter', 'active'),
  ('team', pg_temp.id(2, 2), 'starter', 'active');

-- What team 1 made before it dropped to Free.
INSERT INTO public.facilities (id, team_id, name, kind, created_by) VALUES
  (pg_temp.id(3, 1), pg_temp.id(2, 1), 'Old cage', 'cage', pg_temp.id(1, 3)),
  (pg_temp.id(3, 2), pg_temp.id(2, 1), 'Old field', 'field', NULL);
INSERT INTO public.practices (id, team_id, scheduled_at, created_by)
VALUES (pg_temp.id(5, 1), pg_temp.id(2, 1), '2027-04-03 18:00:00+00', pg_temp.id(1, 1));
INSERT INTO public.facility_bookings (id, facility_id, starts_at, ends_at, practice_id, title, created_by) VALUES
  (pg_temp.id(4, 1), pg_temp.id(3, 1), '2027-04-01 18:00:00+00', '2027-04-01 19:00:00+00', NULL, 'Hitting', pg_temp.id(1, 3)),
  (pg_temp.id(4, 2), pg_temp.id(3, 1), '2027-04-02 18:00:00+00', '2027-04-02 19:00:00+00', NULL, 'Pitching', NULL),
  (pg_temp.id(4, 3), pg_temp.id(3, 1), '2027-04-03 18:00:00+00', '2027-04-03 19:00:00+00', pg_temp.id(5, 1), 'Practice', NULL),
  (pg_temp.id(4, 4), pg_temp.id(3, 2), '2027-04-04 18:00:00+00', '2027-04-04 19:00:00+00', NULL, 'Fielding', NULL);

DELETE FROM public.subscriptions WHERE team_id = pg_temp.id(2, 1);

-- 1. A Free team's coach.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', pg_temp.id(1, 1)::text, true);

SELECT is(pg_temp.error_hint($$ INSERT INTO public.facilities (team_id, name, kind) VALUES (pg_temp.id(2, 1), 'New cage', 'cage') $$),
  'facilities_not_in_plan', 'a Free team cannot add a facility');
SELECT throws_ok($$ INSERT INTO public.facilities (team_id, name, kind) VALUES (pg_temp.id(2, 1), 'New cage', 'cage') $$,
  'P0001', 'This team''s plan doesn''t include Facilities.', 'the refusal names the feature');
SELECT is(pg_temp.error_hint($$ UPDATE public.facilities SET name = 'Renamed' WHERE id = pg_temp.id(3, 1) $$),
  'facilities_not_in_plan', 'a Free team cannot change a facility');
SELECT is(pg_temp.error_hint($$ INSERT INTO public.facility_bookings (facility_id, starts_at, ends_at, title)
    VALUES (pg_temp.id(3, 1), '2027-05-01 18:00:00+00', '2027-05-01 19:00:00+00', 'New') $$),
  'facilities_not_in_plan', 'a Free team cannot book a facility');
SELECT is(pg_temp.error_hint($$ UPDATE public.facility_bookings SET title = 'Moved' WHERE id = pg_temp.id(4, 1) $$),
  'facilities_not_in_plan', 'a Free team cannot change a booking');

SELECT is(pg_temp.error_hint($$ DELETE FROM public.facility_bookings WHERE id = pg_temp.id(4, 2) $$), NULL,
  'a Free team can delete a booking');
SELECT is((SELECT count(*)::int FROM public.facility_bookings WHERE id = pg_temp.id(4, 2)), 0, 'and it is gone');
SELECT is(pg_temp.error_hint($$ DELETE FROM public.practices WHERE id = pg_temp.id(5, 1) $$), NULL,
  'a Free team can delete a practice that booked a facility');
SELECT is((SELECT count(*)::int FROM public.facility_bookings WHERE id = pg_temp.id(4, 3)), 0, 'and its booking goes with it');
SELECT is(pg_temp.error_hint($$ DELETE FROM public.facilities WHERE id = pg_temp.id(3, 2) $$), NULL,
  'a Free team can delete a facility');
SELECT is((SELECT count(*)::int FROM public.facility_bookings WHERE id = pg_temp.id(4, 4)), 0, 'and its bookings go with it');

-- 2. A Starter team's coach.
SELECT set_config('request.jwt.claim.sub', pg_temp.id(1, 2)::text, true);

SELECT is(pg_temp.error_hint($$ INSERT INTO public.facilities (id, team_id, name, kind)
    VALUES (pg_temp.id(3, 3), pg_temp.id(2, 2), 'Cage', 'cage') $$), NULL, 'a Starter team adds a facility');
SELECT is(pg_temp.error_hint($$ UPDATE public.facilities SET name = 'Cage 1' WHERE id = pg_temp.id(3, 3) $$), NULL,
  'and changes it');
SELECT is(pg_temp.error_hint($$ INSERT INTO public.facility_bookings (id, facility_id, starts_at, ends_at, title)
    VALUES (pg_temp.id(4, 5), pg_temp.id(3, 3), '2027-05-01 18:00:00+00', '2027-05-01 19:00:00+00', 'Hitting') $$),
  NULL, 'a Starter team books it');
SELECT is(pg_temp.error_hint($$ UPDATE public.facility_bookings SET title = 'Bunting' WHERE id = pg_temp.id(4, 5) $$), NULL,
  'and changes the booking');
SELECT is(pg_temp.error_hint($$ DELETE FROM public.facility_bookings WHERE id = pg_temp.id(4, 5) $$), NULL,
  'and deletes the booking');
SELECT is(pg_temp.error_hint($$ DELETE FROM public.facilities WHERE id = pg_temp.id(3, 3) $$), NULL,
  'and deletes the facility');

-- 3. Deleting the account that made a Free team's rows clears created_by.
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);

SELECT is(pg_temp.error_hint($$ DELETE FROM auth.users WHERE id = pg_temp.id(1, 3) $$), NULL,
  'an account that made a Free team''s facility and booking can be deleted');
SELECT results_eq($$ SELECT id, created_by FROM public.facilities WHERE id = pg_temp.id(3, 1) $$,
  $$ VALUES (pg_temp.id(3, 1), NULL::uuid) $$, 'the facility stays, without its creator');
SELECT results_eq($$ SELECT id, created_by FROM public.facility_bookings WHERE id = pg_temp.id(4, 1) $$,
  $$ VALUES (pg_temp.id(4, 1), NULL::uuid) $$, 'so does the booking');

SELECT * FROM finish();
ROLLBACK;
