BEGIN;
SELECT plan(14);

-- Users: 1 A1 and 2 A2 (organization admins), 3 D (L1's own admin),
-- 4 M (L1's manager), 5 D2 (L2's own admin).
-- Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('81000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'organization-seats-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 5) AS n
ON CONFLICT (id) DO NOTHING;

-- Organization O with admins A1 and A2; organization O2 with none.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('82000000-0000-4000-8000-000000000001', 'Seat Test Organization', '81000000-0000-4000-8000-000000000001'),
  ('82000000-0000-4000-8000-000000000002', 'Seat Test Second Organization', '81000000-0000-4000-8000-000000000001');
INSERT INTO public.organization_staff (organization_id, user_id) VALUES
  ('82000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000001'),
  ('82000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000002');

-- L1 and L3 are in O; L2 is not (it gets its own automatic organization).
-- All schedule their own games.
INSERT INTO public.leagues (id, name, slug, created_by, schedules_games, organization_id) VALUES
  ('83000000-0000-4000-8000-000000000001', 'Seat League One', 'seat-league-one-test',
   '81000000-0000-4000-8000-000000000001', true, '82000000-0000-4000-8000-000000000001'),
  ('83000000-0000-4000-8000-000000000002', 'Seat League Two', 'seat-league-two-test',
   '81000000-0000-4000-8000-000000000001', true, NULL),
  ('83000000-0000-4000-8000-000000000003', 'Seat League Three', 'seat-league-three-test',
   '81000000-0000-4000-8000-000000000001', true, '82000000-0000-4000-8000-000000000001');

-- L1 has its own admin D and manager M; L2 its own admin D2. L3 has none.
INSERT INTO public.league_staff (league_id, user_id, role) VALUES
  ('83000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000003', 'league_admin'),
  ('83000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000004', 'league_manager'),
  ('83000000-0000-4000-8000-000000000002', '81000000-0000-4000-8000-000000000005', 'league_admin');

-- role/granted|direct of the user's active seat in the league, else NULL.
CREATE FUNCTION pg_temp.seat(p_league_id uuid, p_user_id uuid)
RETURNS text
LANGUAGE sql
AS $$
  SELECT ls.role::text || '/' || CASE WHEN ls.org_granted THEN 'granted' ELSE 'direct' END
  FROM public.league_staff ls
  WHERE ls.league_id = p_league_id AND ls.user_id = p_user_id AND ls.is_active
$$;

SELECT is(pg_temp.seat('83000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000001'),
  'league_admin/granted', 'org admin gets an admin seat in the organization''s league');
SELECT is(pg_temp.seat('83000000-0000-4000-8000-000000000002', '81000000-0000-4000-8000-000000000001'),
  NULL, 'and none in a league outside it');

-- Attach L2.
UPDATE public.leagues SET organization_id = '82000000-0000-4000-8000-000000000001'
WHERE id = '83000000-0000-4000-8000-000000000002';
SELECT is(pg_temp.seat('83000000-0000-4000-8000-000000000002', '81000000-0000-4000-8000-000000000002'),
  'league_admin/granted', 'attaching a league seats every org admin');

-- L1's manager M becomes an org admin, then stops.
INSERT INTO public.organization_staff (organization_id, user_id)
VALUES ('82000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000004');
SELECT is(pg_temp.seat('83000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000004'),
  'league_admin/granted', 'a manager who becomes org admin is an admin');
SELECT is((SELECT direct_role::text FROM public.league_staff
           WHERE league_id = '83000000-0000-4000-8000-000000000001'
             AND user_id = '81000000-0000-4000-8000-000000000004'),
  'league_manager', 'their own role is remembered');

DELETE FROM public.organization_staff
WHERE organization_id = '82000000-0000-4000-8000-000000000001'
  AND user_id = '81000000-0000-4000-8000-000000000004';
SELECT is(pg_temp.seat('83000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000004'),
  'league_manager/direct', 'and they are a manager again afterwards');
SELECT is(pg_temp.seat('83000000-0000-4000-8000-000000000002', '81000000-0000-4000-8000-000000000004'),
  NULL, 'with no seat left where they had none of their own');

-- Deactivating an org seat revokes like deleting it.
UPDATE public.organization_staff SET is_active = false
WHERE organization_id = '82000000-0000-4000-8000-000000000001'
  AND user_id = '81000000-0000-4000-8000-000000000002';
SELECT is(pg_temp.seat('83000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000002'),
  NULL, 'deactivated org admin loses the seats');

-- Org seats are managed by the organization.
SELECT throws_ok(
  $$DELETE FROM public.league_staff
    WHERE league_id = '83000000-0000-4000-8000-000000000001' AND user_id = '81000000-0000-4000-8000-000000000001'$$,
  'P0001', 'This seat comes from the organization and is managed there.',
  'an org-granted seat cannot be deleted from the league');
SELECT throws_ok(
  $$UPDATE public.league_staff SET role = 'league_manager'
    WHERE league_id = '83000000-0000-4000-8000-000000000001' AND user_id = '81000000-0000-4000-8000-000000000001'$$,
  'P0001', 'This seat comes from the organization and is managed there.',
  'an org-granted seat cannot be demoted from the league');

-- Move L1 to O2.
UPDATE public.leagues SET organization_id = '82000000-0000-4000-8000-000000000002'
WHERE id = '83000000-0000-4000-8000-000000000001';
SELECT is(pg_temp.seat('83000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000001'),
  NULL, 'moving to another organization removes the old one''s seats');
SELECT is(pg_temp.seat('83000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-000000000003'),
  'league_admin/direct', 'and leaves the league''s own admin');

-- L3 has only org-granted admins (A1 now): moving it to O2, which has no
-- admins, would leave it with none.
SELECT throws_ok(
  $$UPDATE public.leagues SET organization_id = '82000000-0000-4000-8000-000000000002'
    WHERE id = '83000000-0000-4000-8000-000000000003'$$,
  'P0001', 'A league must keep at least one league admin.',
  'a league with no admin of its own cannot leave for an organization with no admins');
SELECT is(pg_temp.seat('83000000-0000-4000-8000-000000000003', '81000000-0000-4000-8000-000000000001'),
  'league_admin/granted', 'the refused move changed nothing');

SELECT * FROM finish();
ROLLBACK;
