BEGIN;
SELECT plan(16);

-- 1. Clients cannot reach the status function or the snapshots.
SET LOCAL ROLE authenticated;
SELECT throws_ok($$ SELECT public.admin_database_status() $$, '42501', NULL, 'authenticated cannot read database status');
SELECT throws_ok($$ SELECT * FROM public.database_status_snapshots $$, '42501', NULL, 'authenticated cannot read snapshots');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok($$ SELECT public.admin_database_status() $$, '42501', NULL, 'anon cannot read database status');
RESET ROLE;

-- 2. The service role reads the status and only reads the snapshots.
SET LOCAL ROLE service_role;
SELECT ok(public.admin_database_status() ?& ARRAY['size_bytes','connections','max_connections','cache_hit_pct','longest_active_seconds','lock_waiters','queries_since','top_queries','largest_tables'], 'every key is present');
SELECT ok(jsonb_array_length(public.admin_database_status()->'top_queries') > 0, 'the top queries are not empty');
SELECT is((SELECT count(*) FROM jsonb_array_elements(public.admin_database_status()->'top_queries') AS t(q) WHERE q->>'query' !~* '^\s*(select|insert|update|delete|with)\M'), 0::bigint, 'no utility statement is returned');
SELECT ok((SELECT coalesce(max(length(q->>'query')), 0) FROM jsonb_array_elements(public.admin_database_status()->'top_queries') AS t(q)) <= 300, 'query text is cut at 300 characters');
SELECT is((SELECT count(*) FROM jsonb_array_elements(public.admin_database_status()->'top_queries') AS t(q) WHERE q->>'query' LIKE '%''%'), 0::bigint, 'no returned query holds a quote');
SELECT throws_ok($$ DELETE FROM public.database_status_snapshots $$, '42501', NULL, 'the service role only reads snapshots');
RESET ROLE;

SELECT is(
  (SELECT count(*) FROM unnest(ARRAY[
    $q$select 'secret-token'$q$,
    $q$SELECT /* owner's query */ 'secret-token'$q$,
    $q$select "owner's name" from t where a = 'secret-token'$q$,
    $q$select E'a\'secret-token'$q$,
    'select $$secret-token$$',
    'select $tag$secret-token$tag$',
    'select * from t where pin = 4321',
    'select * from t where rate > .5',
    'select -1'
  ]) AS t(sql) WHERE NOT private.may_hold_values(sql)),
  0::bigint,
  'text that holds a value is caught, in comments, names and dollar quotes too'
);
SELECT is(
  (SELECT count(*) FROM unnest(ARRAY[
    'select "id", a1.name2 from "public"."t_3" a1 where id = $1 and n > $12',
    'with x as (select $1::text) select * from x /* a note */',
    'select private.collect_job_runs()'
  ]) AS t(sql) WHERE private.may_hold_values(sql)),
  0::bigint,
  'text with only names and parameters is kept'
);

-- 3. The daily capture: one row a day, 400 days kept, the run recorded.
DELETE FROM public.database_status_snapshots;
INSERT INTO public.database_status_snapshots (captured_on, captured_at, size_bytes, transactions, active_ms)
VALUES ((now() AT TIME ZONE 'UTC')::date - 401, now() - interval '401 days', 1, 1, 1),
       ((now() AT TIME ZONE 'UTC')::date - 399, now() - interval '399 days', 1, 1, 1);
SELECT private.run_capture_database_status();
SELECT private.run_capture_database_status();

SELECT is((SELECT count(*) FROM public.database_status_snapshots WHERE captured_on = (now() AT TIME ZONE 'UTC')::date), 1::bigint, 'two captures in a day leave one row');
SELECT ok((SELECT size_bytes > 0 AND transactions > 0 FROM public.database_status_snapshots WHERE captured_on = (now() AT TIME ZONE 'UTC')::date), 'the captured row has a size and transactions');
SELECT is((SELECT count(*) FROM public.database_status_snapshots), 2::bigint, 'rows past 400 days are pruned');
SELECT is((SELECT status_code FROM public.job_runs WHERE job = 'capture-database-status' ORDER BY id DESC LIMIT 1), 200, 'the run is recorded');
SELECT is((SELECT count(*) FROM public.admin_job_health() WHERE job = 'capture-database-status' AND enabled), 1::bigint, 'the Jobs panel lists the job');

SELECT * FROM finish();
ROLLBACK;
