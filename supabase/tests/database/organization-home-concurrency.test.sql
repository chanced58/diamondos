BEGIN;
SELECT plan(15);

-- Users: 1 admin, 2 creator. Email-provider signups pass enforce_invite_only_signup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
SELECT ('dc000000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000',
       'organization-home-concurrency-' || n || '@example.test', 'authenticated', 'authenticated',
       '{"provider":"email","providers":["email"]}'::jsonb, now(), now()
FROM generate_series(1, 2) AS n
ON CONFLICT (id) DO NOTHING;

-- Organizations X and Y; league L1 in X, L2 in Y.
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('dd000000-0000-4000-8000-000000000001', 'Concurrency Org X', 'dc000000-0000-4000-8000-000000000002'),
  ('dd000000-0000-4000-8000-000000000002', 'Concurrency Org Y', 'dc000000-0000-4000-8000-000000000002');
INSERT INTO public.leagues (id, name, slug, created_by, organization_id) VALUES
  ('de000000-0000-4000-8000-000000000001', 'Concurrency League 1', 'concurrency-league-1-test',
   'dc000000-0000-4000-8000-000000000002', 'dd000000-0000-4000-8000-000000000001'),
  ('de000000-0000-4000-8000-000000000002', 'Concurrency League 2', 'concurrency-league-2-test',
   'dc000000-0000-4000-8000-000000000002', 'dd000000-0000-4000-8000-000000000002');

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

SET LOCAL ROLE service_role;

-- Hiding: only a league of the organization, under the league row's lock.
SELECT is(
  public.set_organization_home_league_hidden('dd000000-0000-4000-8000-000000000001', 'de000000-0000-4000-8000-000000000001', true, 'dc000000-0000-4000-8000-000000000001'),
  true, 'an organization hides its own league');
SELECT is(
  (SELECT organization_id || '/' || hidden_by FROM public.organization_home_hidden_leagues WHERE league_id = 'de000000-0000-4000-8000-000000000001'),
  'dd000000-0000-4000-8000-000000000001/dc000000-0000-4000-8000-000000000001', 'the row records the organization and who hid it');
SELECT is(
  public.set_organization_home_league_hidden('dd000000-0000-4000-8000-000000000001', 'de000000-0000-4000-8000-000000000002', true, 'dc000000-0000-4000-8000-000000000001'),
  false, 'another organization''s league is not found');
SELECT is(
  (SELECT count(*)::int FROM public.organization_home_hidden_leagues WHERE league_id = 'de000000-0000-4000-8000-000000000002'),
  0, 'nothing is written for another organization''s league');
SELECT is(
  public.set_organization_home_league_hidden('dd000000-0000-4000-8000-000000000001', 'de000000-0000-4000-8000-000000000001', false, 'dc000000-0000-4000-8000-000000000001'),
  true, 'an organization shows its league again');
SELECT is(
  (SELECT count(*)::int FROM public.organization_home_hidden_leagues WHERE league_id = 'de000000-0000-4000-8000-000000000001'),
  0, 'showing deletes the row');

-- Adding: the limit and the position are decided under the per-kind lock.
SELECT isnt(
  public.insert_organization_promotion('announcements', 'dd000000-0000-4000-8000-000000000001',
    '{"title":"First","body":"","time_zone":"UTC","show_on_league_homes":true}'::jsonb, 2, 'dc000000-0000-4000-8000-000000000001'),
  NULL, 'the first announcement is added');
SELECT isnt(
  public.insert_organization_promotion('announcements', 'dd000000-0000-4000-8000-000000000001',
    '{"title":"Second","body":"","time_zone":"UTC","show_on_league_homes":false}'::jsonb, 2, 'dc000000-0000-4000-8000-000000000001'),
  NULL, 'the second announcement is added');
SELECT is(
  (SELECT string_agg(title || '@' || sort_order || ':' || show_on_league_homes || ':' || (created_by IS NOT NULL), ',' ORDER BY sort_order)
     FROM public.organization_announcements WHERE organization_id = 'dd000000-0000-4000-8000-000000000001'),
  'First@0:true:true,Second@1:false:true', 'each goes last, with its fields and who added it');
SELECT is(
  pg_temp.error_hint($$SELECT public.insert_organization_promotion('announcements', 'dd000000-0000-4000-8000-000000000001',
    '{"title":"Third","body":"","time_zone":"UTC","show_on_league_homes":false}'::jsonb, 2, 'dc000000-0000-4000-8000-000000000001')$$),
  'promotion_limit_reached', 'a third past the limit of two is refused');
SELECT is(
  (SELECT count(*)::int FROM public.organization_announcements WHERE organization_id = 'dd000000-0000-4000-8000-000000000001'),
  2, 'the refused one was not added');
SELECT isnt(
  public.insert_organization_promotion('sponsorAds', 'dd000000-0000-4000-8000-000000000001',
    '{"sponsor_name":"Acme","image_path":"organizations/x/ads/a.png","link_url":null,"starts_at":null,"ends_at":null,"time_zone":"UTC","show_on_league_homes":false}'::jsonb,
    30, 'dc000000-0000-4000-8000-000000000001'),
  NULL, 'a sponsor ad is added');
SELECT throws_ok(
  $$SELECT public.insert_organization_promotion('banners', 'dd000000-0000-4000-8000-000000000001', '{}'::jsonb, 2, NULL)$$,
  '22023', NULL, 'an unknown kind is refused');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'dc000000-0000-4000-8000-000000000001', true);
SELECT throws_ok(
  $$SELECT public.set_organization_home_league_hidden('dd000000-0000-4000-8000-000000000001', 'de000000-0000-4000-8000-000000000001', true, NULL)$$,
  '42501', NULL, 'signed-in users cannot call the hiding function directly');
SELECT throws_ok(
  $$SELECT public.insert_organization_promotion('announcements', 'dd000000-0000-4000-8000-000000000001', '{}'::jsonb, 20, NULL)$$,
  '42501', NULL, 'signed-in users cannot call the add function directly');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
