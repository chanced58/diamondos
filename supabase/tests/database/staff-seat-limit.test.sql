BEGIN;
SELECT plan(26);

-- The coaching staff limit in the database (20261223000002): a write
-- that adds a staff seat to a team without unlimited_staff is refused once
-- the team holds 3 (HINT staff_limit_reached); writes filling a seat already
-- counted pass.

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
  RETURN v_hint;
END;
$$;

-- Users: 01 head coach and creator of team F, 02 assistant coach, 03 a new
-- coach, 05 a player, 06 a parent, 07 invited as scorekeeper.
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('c7100000-0000-4000-8000-0000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'staff-seat-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM unnest(ARRAY['01','02','03','05','06','07']) AS n
ON CONFLICT (id) DO NOTHING;

-- Team F is on Free; team U has unlimited staff through an override.
INSERT INTO public.teams (id, name, created_by) VALUES
  ('c7200000-0000-4000-8000-000000000001', 'Seat Limit Free', 'c7100000-0000-4000-8000-000000000001'),
  ('c7200000-0000-4000-8000-000000000002', 'Seat Limit Unlimited', 'c7100000-0000-4000-8000-000000000001');
INSERT INTO public.feature_overrides (entity_type, entity_id, feature, enabled)
VALUES ('team', 'c7200000-0000-4000-8000-000000000002', 'unlimited_staff', true);

INSERT INTO public.team_members (team_id, user_id, role) VALUES
  ('c7200000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000001', 'head_coach'),
  ('c7200000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000002', 'assistant_coach'),
  ('c7200000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000005', 'player'),
  ('c7200000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000006', 'parent');

SELECT is(private.team_has_unlimited_staff('c7200000-0000-4000-8000-000000000001'), false,
  'a Free team does not have unlimited staff');
SELECT is(private.team_has_unlimited_staff('c7200000-0000-4000-8000-000000000002'), true,
  'a force-on override gives a team unlimited staff');
SELECT is(private.team_staff_seat_count('c7200000-0000-4000-8000-000000000001'), 2,
  'players and parents hold no seat');

-- Filling the last seat with a pending staff invitation.
SELECT is(pg_temp.error_hint($$
  INSERT INTO public.team_invitations (team_id, email, role, invited_by, status)
  VALUES ('c7200000-0000-4000-8000-000000000001', 'staff-seat-07@example.test', 'scorekeeper',
          'c7100000-0000-4000-8000-000000000001', 'pending') $$), NULL,
  'a pending staff invitation takes the last seat');
SELECT is(private.team_staff_seat_count('c7200000-0000-4000-8000-000000000001'), 3,
  'pending staff invitations hold a seat');

-- At the limit, every new seat is refused.
SELECT is(pg_temp.error_hint($$
  INSERT INTO public.team_invitations (team_id, email, role, invited_by, status)
  VALUES ('c7200000-0000-4000-8000-000000000001', 'noemail_1@placeholder.internal', 'staff',
          'c7100000-0000-4000-8000-000000000001', 'pending') $$), 'staff_limit_reached',
  'recording a person by name at the limit is refused');
SELECT is(pg_temp.error_hint($$
  INSERT INTO public.team_members (team_id, user_id, role)
  VALUES ('c7200000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000003', 'assistant_coach') $$),
  'staff_limit_reached', 'adding a staff member at the limit is refused');
SELECT throws_ok($$
  INSERT INTO public.team_members (team_id, user_id, role)
  VALUES ('c7200000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000003', 'scorekeeper') $$,
  'P0001', 'Teams on this plan can have up to 3 coaching staff. Upgrade the team''s plan to add more.',
  'the refusal names the limit');
SELECT is(pg_temp.error_hint($$
  UPDATE public.team_members SET role = 'assistant_coach'
  WHERE team_id = 'c7200000-0000-4000-8000-000000000001' AND user_id = 'c7100000-0000-4000-8000-000000000005' $$),
  'staff_limit_reached', 'promoting a player to staff at the limit is refused');
SELECT is(pg_temp.error_hint($$
  INSERT INTO public.team_invitations (team_id, email, role, invited_by, status)
  VALUES ('c7200000-0000-4000-8000-000000000001', 'staff-seat-parent@example.test', 'parent',
          'c7100000-0000-4000-8000-000000000001', 'pending') $$), NULL,
  'parent invitations take no seat');
SELECT is(pg_temp.error_hint($$
  UPDATE public.team_invitations SET role = 'staff'
  WHERE team_id = 'c7200000-0000-4000-8000-000000000001' AND email = 'staff-seat-parent@example.test' $$),
  'staff_limit_reached', 'turning a parent invitation into a staff one at the limit is refused');

-- Writes filling a seat already counted pass at the limit.
SELECT is(pg_temp.error_hint($$
  INSERT INTO public.team_invitations (team_id, email, role, invited_by, status)
  VALUES ('c7200000-0000-4000-8000-000000000001', 'staff-seat-07@example.test', 'scorekeeper',
          'c7100000-0000-4000-8000-000000000001', 'pending')
  ON CONFLICT (team_id, email) DO UPDATE
    SET role = excluded.role, status = excluded.status, invited_at = now() $$), NULL,
  're-sending a pending staff invitation takes no new seat');
SELECT is(pg_temp.error_hint($$
  UPDATE public.team_members SET role = 'scorekeeper'
  WHERE team_id = 'c7200000-0000-4000-8000-000000000001' AND user_id = 'c7100000-0000-4000-8000-000000000002' $$),
  NULL, 'staff changing roles keep their seat');
SELECT is(pg_temp.error_hint($$
  INSERT INTO public.team_members (team_id, user_id, role, is_active)
  VALUES ('c7200000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000007', 'scorekeeper', true)
  ON CONFLICT (team_id, user_id) DO UPDATE SET role = excluded.role, is_active = true $$), NULL,
  'accepting a pending staff invitation at the limit');
SELECT is(pg_temp.error_hint($$
  UPDATE public.team_invitations SET status = 'accepted', accepted_at = now()
  WHERE team_id = 'c7200000-0000-4000-8000-000000000001' AND email = 'staff-seat-07@example.test' $$), NULL,
  'marking the invitation accepted');
SELECT is(private.team_staff_seat_count('c7200000-0000-4000-8000-000000000001'), 3,
  'the new member holds the seat their invitation held');
SELECT is(pg_temp.error_hint($$
  INSERT INTO public.team_members (team_id, user_id, role, is_active)
  VALUES ('c7200000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000007', 'assistant_coach', true)
  ON CONFLICT (team_id, user_id) DO UPDATE SET role = excluded.role, is_active = true $$), NULL,
  'an upsert onto an active staff member takes no new seat');

-- A freed seat can be taken again.
UPDATE public.team_members SET is_active = false
WHERE team_id = 'c7200000-0000-4000-8000-000000000001' AND user_id = 'c7100000-0000-4000-8000-000000000007';
SELECT is(pg_temp.error_hint($$
  INSERT INTO public.team_invitations (team_id, email, role, invited_by, status)
  VALUES ('c7200000-0000-4000-8000-000000000001', 'noemail_2@placeholder.internal', 'staff',
          'c7100000-0000-4000-8000-000000000001', 'pending') $$), NULL,
  'a freed seat can be taken again');

-- Membership self-heal rebuilds a lost membership at the limit.
SELECT is(pg_temp.error_hint($$
  UPDATE public.team_members SET is_active = true
  WHERE team_id = 'c7200000-0000-4000-8000-000000000001' AND user_id = 'c7100000-0000-4000-8000-000000000007' $$),
  NULL, 'a membership rebuilt from an accepted staff invitation');
SELECT is(private.team_staff_seat_count('c7200000-0000-4000-8000-000000000001'), 4,
  'a rebuilt membership may leave the team over the limit');
UPDATE public.team_members SET is_active = false
WHERE team_id = 'c7200000-0000-4000-8000-000000000001' AND user_id = 'c7100000-0000-4000-8000-000000000001';
SELECT is(pg_temp.error_hint($$
  UPDATE public.team_members SET is_active = true
  WHERE team_id = 'c7200000-0000-4000-8000-000000000001' AND user_id = 'c7100000-0000-4000-8000-000000000001' $$),
  NULL, 'the team''s creator rejoining as head coach');

-- A team over the limit keeps its staff but takes no new seat.
SELECT is(pg_temp.error_hint($$
  UPDATE public.team_members SET role = 'staff'
  WHERE team_id = 'c7200000-0000-4000-8000-000000000001' AND user_id = 'c7100000-0000-4000-8000-000000000007' $$),
  NULL, 'a team over the limit keeps its staff');
SELECT is(pg_temp.error_hint($$
  INSERT INTO public.team_members (team_id, user_id, role)
  VALUES ('c7200000-0000-4000-8000-000000000001', 'c7100000-0000-4000-8000-000000000003', 'assistant_coach') $$),
  'staff_limit_reached', 'a team over the limit takes no new staff');
UPDATE public.team_members SET is_active = false
WHERE team_id = 'c7200000-0000-4000-8000-000000000001' AND user_id = 'c7100000-0000-4000-8000-000000000002';
SELECT is(pg_temp.error_hint($$
  UPDATE public.team_members SET is_active = true
  WHERE team_id = 'c7200000-0000-4000-8000-000000000001' AND user_id = 'c7100000-0000-4000-8000-000000000002' $$),
  'staff_limit_reached', 'reactivating a former staff member takes a new seat');

-- Unlimited staff.
SELECT is(pg_temp.error_hint($$
  INSERT INTO public.team_members (team_id, user_id, role) VALUES
    ('c7200000-0000-4000-8000-000000000002', 'c7100000-0000-4000-8000-000000000001', 'head_coach'),
    ('c7200000-0000-4000-8000-000000000002', 'c7100000-0000-4000-8000-000000000002', 'assistant_coach'),
    ('c7200000-0000-4000-8000-000000000002', 'c7100000-0000-4000-8000-000000000003', 'assistant_coach'),
    ('c7200000-0000-4000-8000-000000000002', 'c7100000-0000-4000-8000-000000000007', 'scorekeeper') $$), NULL,
  'a team with unlimited staff takes any number');
SELECT is(pg_temp.error_hint($$
  INSERT INTO public.team_invitations (team_id, email, role, invited_by, status)
  VALUES ('c7200000-0000-4000-8000-000000000002', 'noemail_3@placeholder.internal', 'staff',
          'c7100000-0000-4000-8000-000000000001', 'pending') $$), NULL,
  'and any number of staff invitations');

SELECT * FROM finish();
ROLLBACK;
