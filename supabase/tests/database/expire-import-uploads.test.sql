BEGIN;
SELECT plan(19);

-- A league admin and a league that finished setup.
INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('e1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'expire-imports@example.test',
        'authenticated', 'authenticated', '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.leagues (id, name, slug, created_by, setup_completed_at)
VALUES ('e2000000-0000-4000-8000-000000000001', 'Expire League', 'expire-imports-league-test',
        'e1000000-0000-4000-8000-000000000001', now());

INSERT INTO public.league_staff (league_id, user_id, role)
VALUES ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'league_admin');

-- Batches: 1 old previewed, 2 old analyzing, 3 old failed with files, 4 old failed
-- without files, 5 old completed, 6 recent previewed, 7 recent failed with files.
INSERT INTO public.import_batches (id, league_id, source_platform, file_name, status, storage_path, created_by, created_at)
VALUES
  ('e3000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001', 'home_team', 'old-previewed.csv',
   'previewed', '[{"path":"e2/e3-1/0-a.csv","name":"a.csv"}]', 'e1000000-0000-4000-8000-000000000001', now() - interval '10 days'),
  ('e3000000-0000-4000-8000-000000000002', 'e2000000-0000-4000-8000-000000000001', 'home_team', 'old-analyzing.csv',
   'analyzing', NULL, 'e1000000-0000-4000-8000-000000000001', now() - interval '10 days'),
  ('e3000000-0000-4000-8000-000000000003', 'e2000000-0000-4000-8000-000000000001', 'home_team', 'old-failed.csv',
   'failed', '[{"path":"e2/e3-3/0-c.csv","name":"c.csv"}]', 'e1000000-0000-4000-8000-000000000001', now() - interval '10 days'),
  ('e3000000-0000-4000-8000-000000000004', 'e2000000-0000-4000-8000-000000000001', 'home_team', 'old-failed-empty.csv',
   'failed', NULL, 'e1000000-0000-4000-8000-000000000001', now() - interval '10 days'),
  ('e3000000-0000-4000-8000-000000000005', 'e2000000-0000-4000-8000-000000000001', 'home_team', 'old-completed.csv',
   'completed', '[{"path":"e2/e3-5/0-e.csv","name":"e.csv"}]', 'e1000000-0000-4000-8000-000000000001', now() - interval '10 days'),
  ('e3000000-0000-4000-8000-000000000006', 'e2000000-0000-4000-8000-000000000001', 'home_team', 'new-previewed.csv',
   'previewed', '[{"path":"e2/e3-6/0-f.csv","name":"f.csv"}]', 'e1000000-0000-4000-8000-000000000001', now() - interval '1 day'),
  ('e3000000-0000-4000-8000-000000000007', 'e2000000-0000-4000-8000-000000000001', 'home_team', 'new-failed.csv',
   'failed', '[{"path":"e2/e3-7/0-g.csv","name":"g.csv"}]', 'e1000000-0000-4000-8000-000000000001', now() - interval '2 days');

-- Files: the old batches' files, an old file whose batch is gone, a recent file,
-- and an old file in another bucket, which is never touched.
INSERT INTO storage.buckets (id, name, public) VALUES ('expire-imports-other', 'expire-imports-other', false);
INSERT INTO storage.objects (bucket_id, name, created_at) VALUES
  ('expire-imports-other', 'e2/e3-1/0-other.csv', now() - interval '10 days'),
  ('imports', 'e2/e3-1/0-a.csv', now() - interval '10 days' + interval '1 second'),
  ('imports', 'e2/e3-3/0-c.csv', now() - interval '10 days' + interval '2 seconds'),
  ('imports', 'e2/e3-5/0-e.csv', now() - interval '10 days' + interval '3 seconds'),
  ('imports', 'e2/gone-batch/0-x.csv', now() - interval '9 days'),
  ('imports', 'e2/e3-6/0-f.csv', now() - interval '1 day');

-- 1. Clients cannot call it.
SET LOCAL ROLE authenticated;
SELECT throws_ok($$ SELECT * FROM public.expire_import_uploads(7) $$, '42501', NULL,
                 'authenticated cannot execute expire_import_uploads');
RESET ROLE;

-- 2. Bad arguments.
SELECT throws_ok($$ SELECT * FROM public.expire_import_uploads(0) $$, '22023', NULL,
                 'a retention under one day is refused');
SELECT throws_ok($$ SELECT * FROM public.expire_import_uploads(7, 0) $$, '22023', NULL,
                 'a limit under one is refused');

-- 3. It names every file older than the cutoff, oldest first, and no recent one.
SELECT results_eq(
  $$ SELECT path FROM public.expire_import_uploads(7) $$,
  $$ VALUES ('e2/e3-1/0-a.csv'::text), ('e2/e3-3/0-c.csv'), ('e2/e3-5/0-e.csv'), ('e2/gone-batch/0-x.csv') $$,
  'returns the expired files, oldest first'
);

-- 4. Unfinished old batches are closed.
SELECT is((SELECT status::text FROM public.import_batches WHERE id = 'e3000000-0000-4000-8000-000000000001'),
          'failed', 'an old previewed batch is marked failed');
SELECT is((SELECT storage_path FROM public.import_batches WHERE id = 'e3000000-0000-4000-8000-000000000001'),
          NULL, 'an old previewed batch no longer points at its files');
SELECT is((SELECT error_log -> -1 ->> 'code' FROM public.import_batches WHERE id = 'e3000000-0000-4000-8000-000000000001'),
          'upload_expired', 'an old previewed batch notes why it failed');
SELECT is((SELECT error_log -> -1 ->> 'message' FROM public.import_batches WHERE id = 'e3000000-0000-4000-8000-000000000001'),
          'The uploaded files expired after 7 days without an import. Upload them again.',
          'the note says the upload expired, not that the files are already removed');
SELECT is((SELECT status::text FROM public.import_batches WHERE id = 'e3000000-0000-4000-8000-000000000002'),
          'failed', 'an old analyzing batch is marked failed');
SELECT is((SELECT storage_path FROM public.import_batches WHERE id = 'e3000000-0000-4000-8000-000000000003'),
          NULL, 'an old failed batch no longer points at its files');
SELECT is((SELECT jsonb_array_length(error_log) FROM public.import_batches WHERE id = 'e3000000-0000-4000-8000-000000000004'),
          0, 'an old failed batch with no files is left alone');

-- 5. Completed and recent batches are untouched.
SELECT is((SELECT status::text || ' ' || coalesce(storage_path, 'null') FROM public.import_batches
            WHERE id = 'e3000000-0000-4000-8000-000000000005'),
          'completed [{"path":"e2/e3-5/0-e.csv","name":"e.csv"}]', 'a completed batch is left alone');
SELECT is((SELECT status::text FROM public.import_batches WHERE id = 'e3000000-0000-4000-8000-000000000006'),
          'previewed', 'a recent batch is left alone');

-- 6. A second run notes nothing twice and honors the limit.
SELECT results_eq(
  $$ SELECT path FROM public.expire_import_uploads(7, 2) $$,
  $$ VALUES ('e2/e3-1/0-a.csv'::text), ('e2/e3-3/0-c.csv') $$,
  'a second run names the files still there, up to the limit'
);
SELECT is((SELECT jsonb_array_length(error_log) FROM public.import_batches WHERE id = 'e3000000-0000-4000-8000-000000000001'),
          1, 'a second run adds no second note');

-- 7. A commit refuses an expired batch under its row lock, even with rows
-- read before the files expired, and still retries a failed batch that has
-- its files.
SELECT throws_ok(
  $$ SELECT public.fn_commit_historical_import('e3000000-0000-4000-8000-000000000001',
       'e1000000-0000-4000-8000-000000000001', '[]'::jsonb, '[]'::jsonb, '{}'::jsonb) $$,
  '55000', 'BATCH_UPLOAD_EXPIRED', 'a commit refuses a batch whose upload expired'
);
SELECT lives_ok(
  $$ SELECT public.fn_commit_historical_import('e3000000-0000-4000-8000-000000000007',
       'e1000000-0000-4000-8000-000000000001', '[]'::jsonb, '[]'::jsonb, '{}'::jsonb) $$,
  'a failed batch that still has its files can be committed again'
);

-- 8. Scheduled and shown in the Jobs panel.
SELECT is((SELECT schedule::text FROM cron.job WHERE jobname = 'prune-import-uploads'),
          '45 9 * * *', 'the prune-import-uploads job runs daily');
SELECT ok(EXISTS (SELECT 1 FROM public.admin_job_health() WHERE job = 'prune-import-uploads'),
          'admin_job_health reports the prune-import-uploads job');

SELECT * FROM finish();
ROLLBACK;
