BEGIN;
SELECT plan(5);

SELECT ok(
  NOT has_function_privilege('anon', 'public.find_auth_user_id_by_email(text)', 'EXECUTE'),
  'anon cannot execute find_auth_user_id_by_email'
);
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.find_auth_user_id_by_email(text)', 'EXECUTE'),
  'authenticated cannot execute find_auth_user_id_by_email'
);
SELECT ok(
  has_function_privilege('service_role', 'public.find_auth_user_id_by_email(text)', 'EXECUTE'),
  'service_role can execute find_auth_user_id_by_email'
);
SELECT ok(
  (SELECT proconfig @> ARRAY['search_path=""']
     FROM pg_proc
    WHERE oid = 'public.find_auth_user_id_by_email(text)'::regprocedure),
  'find_auth_user_id_by_email runs with an empty search_path'
);

SET LOCAL ROLE service_role;
SELECT lives_ok(
  $$SELECT public.find_auth_user_id_by_email('nobody@example.invalid')$$,
  'service_role can still call find_auth_user_id_by_email'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
