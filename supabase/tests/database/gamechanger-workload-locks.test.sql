BEGIN;
SELECT plan(6);

-- What the workload backfill and a schedule edit lock, so that neither can
-- deadlock with, or miss, the other. In a file of its own because an import
-- function takes the pitch count lock for the rest of its transaction.
CREATE EXTENSION IF NOT EXISTS pgrowlocks WITH SCHEMA extensions;

INSERT INTO auth.users (id, instance_id, email, aud, role, raw_app_meta_data, created_at, updated_at)
VALUES ('c7b10000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000',
        'gamechanger-workload-locks-1@example.test', 'authenticated', 'authenticated',
        '{"provider":"email","providers":["email"]}'::jsonb, now(), now())
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.teams (id, name, created_by) VALUES
  ('c7b20000-0000-4000-8000-000000000001', 'Workload Locks Team', 'c7b10000-0000-4000-8000-000000000001');
INSERT INTO public.seasons (id, team_id, name, start_date, end_date, is_active) VALUES
  ('c7b30000-0000-4000-8000-000000000001', 'c7b20000-0000-4000-8000-000000000001', 'Summer 2026', '2026-05-01', '2026-08-31', true);
INSERT INTO public.players (id, team_id, first_name, last_name, is_active) VALUES
  ('c7b40000-0000-4000-8000-000000000001', 'c7b20000-0000-4000-8000-000000000001', 'Pat', 'Pitcher', true);

-- Games 1 and 2 were imported with no season and no workload; game 3 has no log.
INSERT INTO public.games (id, team_id, opponent_name, scheduled_at, time_zone, status, created_by)
SELECT ('c7b50000-0000-4000-8000-00000000000' || n)::uuid, 'c7b20000-0000-4000-8000-000000000001', 'Opponent ' || n,
       '2026-06-01 18:00:00+00'::timestamptz + n * interval '7 days', 'UTC',
       CASE WHEN n < 3 THEN 'completed' ELSE 'scheduled' END::public.game_status, 'c7b10000-0000-4000-8000-000000000001'
FROM generate_series(1, 3) n;
SELECT set_config('app.game_import', 'on', true);
INSERT INTO public.game_events (id, game_id, sequence_number, event_type, inning, is_top_of_inning, payload, occurred_at, created_by, device_id)
SELECT gen_random_uuid(), ('c7b50000-0000-4000-8000-00000000000' || n)::uuid, line.seq, line.event_type, 1, true,
       line.payload, now(), 'c7b10000-0000-4000-8000-000000000001', 'test-device'
FROM generate_series(1, 2) n
CROSS JOIN (VALUES
  (1, 'imported_game_summary', '{"ourSide":"home"}'::jsonb),
  (2, 'imported_player_line',
   '{"playerId":"c7b40000-0000-4000-8000-000000000001","pitching":{"pitches":50},"fielding":{"outsByPosition":{"C":6}}}'::jsonb)
) AS line(seq, event_type, payload);
SELECT set_config('app.game_import', '', true);

-- Whether this transaction holds the lock every pitch_counts write takes.
CREATE FUNCTION pg_temp.holds_lock() RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (
    SELECT 1 FROM pg_locks
    WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND granted
      AND ((classid::bigint << 32) | objid::bigint) = hashtextextended('pitch_counts', 0));
$$;

-- ── A schedule edit ──────────────────────────────────────────────────────────

UPDATE public.games SET scheduled_at = scheduled_at + interval '1 hour' WHERE id = 'c7b50000-0000-4000-8000-000000000003';
SELECT ok(NOT pg_temp.holds_lock(), 'editing a game that was never pitched in takes no pitch count lock');
UPDATE public.games SET scheduled_at = scheduled_at + interval '1 hour' WHERE id = 'c7b50000-0000-4000-8000-000000000002';
SELECT ok(pg_temp.holds_lock(),
  'editing an imported game waits for a backfill, even with nothing stored for it yet');

-- ── The backfill ─────────────────────────────────────────────────────────────

SELECT is((SELECT count(*) FROM public.backfill_imported_workload()), 2::bigint, 'the backfill adds both games'' workload');
SELECT is(
  (SELECT array_agg(DISTINCT mode ORDER BY mode)
   FROM extensions.pgrowlocks('public.games') held
   CROSS JOIN LATERAL unnest(held.modes) mode
   JOIN public.games g ON g.ctid = held.locked_row
   WHERE g.id = 'c7b50000-0000-4000-8000-000000000001'),
  ARRAY['For Key Share'],
  'it holds a game no more strongly than a foreign key check, so never in the way of a schedule or season edit');

UPDATE public.games SET season_id = 'c7b30000-0000-4000-8000-000000000001'
WHERE team_id = 'c7b20000-0000-4000-8000-000000000001' AND season_id IS NULL;
SELECT is(
  (SELECT count(*) FROM public.pitch_counts
   WHERE player_id = 'c7b40000-0000-4000-8000-000000000001' AND season_id = 'c7b30000-0000-4000-8000-000000000001'),
  2::bigint, 'a season taking the games in afterwards takes their pitch counts');
SELECT is(
  (SELECT count(*) FROM public.catcher_innings
   WHERE player_id = 'c7b40000-0000-4000-8000-000000000001' AND season_id = 'c7b30000-0000-4000-8000-000000000001'),
  2::bigint, 'and their catcher innings');

SELECT * FROM finish();
ROLLBACK;
