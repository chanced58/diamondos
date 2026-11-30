-- find_auth_user_id_by_email (20260306000001) is SECURITY DEFINER and returns
-- the auth.users id for any email. It was never revoked from PUBLIC, so anyone
-- holding the anon key could call it as a PostgREST RPC and learn whether an
-- address has an account. Every caller (web server actions, roster page,
-- members service, /api/m/v1 routes) uses the service-role client, so only
-- service_role keeps EXECUTE.
--
-- The body already names auth.users in full, so an empty search_path is safe
-- and stops a caller-controlled search_path from shadowing anything it uses.

ALTER FUNCTION public.find_auth_user_id_by_email(text) SET search_path = '';

REVOKE ALL ON FUNCTION public.find_auth_user_id_by_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_auth_user_id_by_email(text) TO service_role;
