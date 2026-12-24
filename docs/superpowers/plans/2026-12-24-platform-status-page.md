# Platform Status Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A platform admin page at `/admin/status` showing the health and recent history of the Render web server and the Supabase database.

**Architecture:** A server-rendered page calls one service, which authorizes the actor and then loads independent sections (Render over its REST API, the database through one SQL function and a snapshot table, errors and jobs from existing sources). Each section succeeds or fails alone. A daily `pg_cron` job stores one row of database numbers for trends. Decisions (thresholds, trends, formatting) are pure functions.

**Tech Stack:** Next.js 14 App Router, TypeScript, zod 3, Supabase Postgres 17 (`pg_cron`, `pg_stat_statements`), jest with ts-jest, pgTAP, hand-drawn SVG.

**Spec:** `docs/superpowers/specs/2026-12-24-platform-status-page-design.md`

## Global Constraints

- Platform admins only: `authorizePlatformAdmin` (`lib/services/organizations/authorize.ts`) runs before any other read.
- Render calls are GET only, base `https://api.render.com/v1`, `cache: 'no-store'`, 5-second timeout.
- `RENDER_API_KEY` never reaches the browser, an error message or the error log. It is not in `REQUIRED_ENV` or `RECOMMENDED_ENV`.
- Periods: `1h`, `24h` (default), `7d`, with resolutions 60, 900 and 3600 seconds.
- A value that couldn't be read says "Unknown", never green. An empty series says "No data for this period".
- Themed Tailwind classes or `rgb(var(--dos-...))` only; no hex, no unthemed hues, no `dark:` variants.
- ErrorLog area for a failed section: `admin.status`. A missing key is not reported.
- Never run migrations against production without asking the owner first.
- Paths below starting `src/` are under `apps/web/`. Web tests run with `pnpm --filter web test -- <pattern>`.
- Database tests run in the CI `database` job; there is no local Supabase stack here.

## Review Focus

1. The key is pasted into Render with a trailing newline or spaces: it still works (Task 3).
2. The server stopped sending samples an hour ago: the memory tile says Unknown, not the old healthy value (Task 2).
3. Memory comes in bytes and its limit in GB, or a unit nobody expected: no wrong percentage is shown (Task 2).
4. The database restarted between snapshots, so totals dropped: a gap, not a huge or negative bar (Task 2).
5. A commit message has many lines, or an event's `reason` is an object rather than text: one short readable line (Task 3).

---

### Task 1: Database function, snapshots and job

**Files:**
- Create: `supabase/migrations/20261231220000_admin_database_status.sql` (if `main` has a newer migration by then, use a later timestamp everywhere)
- Create: `supabase/tests/database/admin-database-status.test.sql`
- Modify: `supabase/tests/database/background-jobs.test.sql:120`
- Modify: `packages/database/src/types/supabase.ts` (by hand, alphabetical, matching neighbors)

**Interfaces:**
- Produces: `public.admin_database_status() returns jsonb` with exactly these keys:
  `size_bytes`, `connections` (`{active, idle, other, total}`, this database only), `max_connections`, `cache_hit_pct` (number or null), `longest_active_seconds` (0 when none), `lock_waiters`, `queries_since` (timestamptz), `top_queries` (≤ 10 of `{query, calls, mean_ms, total_ms}`), `largest_tables` (≤ 10 of `{name, size_bytes, row_estimate, dead_rows}`).
- Produces: table `public.database_status_snapshots (captured_on date primary key, captured_at timestamptz not null, size_bytes bigint not null, transactions bigint not null, active_ms double precision not null, stats_reset timestamptz)`.
- Produces: `private.capture_database_status()`, `private.run_capture_database_status()`, cron job `capture-database-status` at `5 0 * * *`.

- [ ] **Step 1: Write the pgTAP test.** Wrapped in `BEGIN; … ROLLBACK;`, with these assertions:

```sql
-- as authenticated
SELECT throws_ok($$ SELECT public.admin_database_status() $$, '42501', NULL, 'authenticated cannot read database status');
SELECT throws_ok($$ SELECT * FROM public.database_status_snapshots $$, '42501', NULL, 'authenticated cannot read snapshots');
-- as service_role
SELECT ok(public.admin_database_status() ?& ARRAY['size_bytes','connections','max_connections','cache_hit_pct','longest_active_seconds','lock_waiters','queries_since','top_queries','largest_tables'], 'every key is present');
SELECT is((SELECT count(*) FROM jsonb_array_elements(public.admin_database_status()->'top_queries') q WHERE q->>'query' !~* '^\s*(select|insert|update|delete|with)\M'), 0::bigint, 'no utility statement is returned');
SELECT ok((SELECT coalesce(max(length(q->>'query')), 0) FROM jsonb_array_elements(public.admin_database_status()->'top_queries') q) <= 300, 'query text is cut at 300 characters');
SELECT throws_ok($$ DELETE FROM public.database_status_snapshots $$, '42501', NULL, 'the service role only reads snapshots');
-- as postgres: DELETE all snapshots, insert one 401 days old and one 399 days old, call private.run_capture_database_status() twice
SELECT is((SELECT count(*) FROM public.database_status_snapshots WHERE captured_on = (now() AT TIME ZONE 'UTC')::date), 1::bigint, 'two captures in a day leave one row');
SELECT is((SELECT count(*) FROM public.database_status_snapshots), 2::bigint, 'rows past 400 days are pruned');
SELECT is((SELECT status_code FROM public.job_runs WHERE job = 'capture-database-status' ORDER BY id DESC LIMIT 1), 200, 'the run is recorded');
SELECT is((SELECT count(*) FROM public.admin_job_health() WHERE job = 'capture-database-status' AND enabled), 1::bigint, 'the Jobs panel lists the job');
```

  In `background-jobs.test.sql`, change the count to `6::bigint` and the text to "reports six jobs".

- [ ] **Step 2: Write the migration.**
  - `admin_database_status`: `language sql stable security definer set search_path = ''`; revoke all from `public, anon, authenticated`; grant execute to `service_role`. Read `extensions.pg_stat_statements` for the current database only, filter with the regex from the test, order by `total_exec_time desc`, `left(query, 300)`. `queries_since` is `extensions.pg_stat_statements_info.stats_reset`. Tables come from `pg_stat_user_tables` in schema `public`, sized with `pg_total_relation_size`. `longest_active_seconds` and `lock_waiters` read `pg_stat_activity` for this database, leaving out `pg_backend_pid()`.
  - Table: RLS on, no policies, `revoke all` from `anon, authenticated, service_role`, then `grant select` to `service_role`.
  - `private.capture_database_status()`: insert from `pg_stat_database` (`xact_commit + xact_rollback`, `active_time`, `stats_reset`) and `pg_database_size`, `on conflict (captured_on) do nothing`, then delete rows with `captured_on < today - 400`.
  - `private.run_capture_database_status()`: copy the shape of `private.run_stamp_player_pro_coverage()` in `20261215000002_player_pro_review_fixes.sql`, with the new job name and area `job.capture-database-status`. Revoke execute on both private functions from `public`.
  - Re-create `admin_job_health()` from that same migration, adding `'capture-database-status'` to its array; keep its revoke and grant.
  - Schedule the job, then `select private.run_capture_database_status();`.

- [ ] **Step 3: Add the types** for the table (`Relationships: []`) and `admin_database_status: { Args: never; Returns: Json }`.

- [ ] **Step 4: Check.** Run `pnpm type-check`; expected: no errors. The pgTAP files run in CI's `database` job once the branch is pushed; report them as not run until then.

- [ ] **Step 5: Commit** `feat(admin): add database status function and daily snapshots`.

---

### Task 2: Pure status logic

**Files:**
- Create: `src/lib/services/platform-status/types.ts`, `period.ts`, `status-levels.ts`, `database-trends.ts`, `format.ts`
- Test: `src/lib/services/platform-status/__tests__/{period,status-levels,database-trends,format}.test.ts`

**Interfaces:**
- Produces, in `types.ts` (no `server-only`, so client-safe):

```ts
export type StatusPeriod = '1h' | '24h' | '7d';
export type StatusLevel = 'ok' | 'warning' | 'critical' | 'unknown';
export interface StatusTile { level: StatusLevel; value: string; detail: string }
export interface MetricPoint { at: string; value: number | null }
export interface MetricSeries { label: string; unit: string; points: MetricPoint[] }
/** A section that loaded, or why it didn't. */
export type Section<T> = { ok: true; data: T } | { ok: false; message: string };
export interface DatabaseSnapshot { capturedOn: string; capturedAt: string; sizeBytes: number; transactions: number; activeMs: number; statsReset: string | null }
export interface DatabaseTrends { since: string | null; size: MetricPoint[]; transactionsPerDay: MetricPoint[]; busyMsPerDay: MetricPoint[] }
```

- Produces: `parsePeriod(value: string | string[] | undefined): StatusPeriod`; `periodWindow(period, now: Date): { start: string; end: string; resolutionSeconds: number }`; `memoryTile(memory: MetricSeries[], limit: MetricSeries[], now: Date): StatusTile`; `processMemoryTile(sample: { heapUsed: number; heapLimit: number }): StatusTile`; `serverTile(input: { suspended: boolean | null; failedAt: string | null; uptimeSec: number; now: Date }): StatusTile`; `databaseTile(input: { responseMs: number | null; connections: number | null; maxConnections: number | null }): StatusTile`; `buildDatabaseTrends(rows: DatabaseSnapshot[]): DatabaseTrends`; `formatMetric(value: number, unit: string): string`; `formatBytes(bytes: number): string`; `formatDuration(ms: number): string`.

- [ ] **Step 1: Write the failing tests.** Cases and expected values:

```ts
// period
expect(parsePeriod(undefined)).toBe('24h'); expect(parsePeriod('30d')).toBe('24h'); expect(parsePeriod(['7d', '1h'])).toBe('7d');
expect(periodWindow('1h', now).resolutionSeconds).toBe(60); // 24h → 900, 7d → 3600; start is now minus the period

// memoryTile: highest instance wins; newest non-null point of each series
// 79.9% → ok, 80% → warning, 89.9% → warning, 90% → critical
// stale when the newest sample is older than the larger of 15 minutes and twice the gap between its last two points
// (60 s → 15 min, 900 s → 30 min, 3600 s → 2 h) → unknown, value 'Unknown'; exactly at the limit is not stale
// memory unit 'bytes' with limit unit 'GB' → unknown level, value is the memory alone, no '%'
// limit 0 or missing, or no series → unknown
// processMemoryTile: same 80/90 edges, detail 'This server process, JavaScript heap'

// serverTile
// suspended true → critical 'Suspended'; suspended null → unknown 'Unknown'
// failedAt 23h59m ago → warning 'Failed recently'; 24h01m ago → ok 'Running'
// uptimeSec 187200 → detail contains 'up 2d 4h'

// databaseTile
// responseMs null → critical 'Not answering'; 500 → ok; 501 → warning
// 47/60 → ok, 48/60 → warning, 54/60 → critical; connections null with responseMs 20 → ok, detail '20 ms'

// buildDatabaseTrends (rows in any order; output oldest first)
// two rows 24h apart: value is the difference, dated by the earlier row's capturedOn
// 19h apart, or 48h (a missed day) → null; a different statsReset → null; a lower total → null
// size keeps every row; one row → size has one point, both daily series are []; no rows → since null

// format
expect(formatBytes(73400320)).toBe('70 MB');
expect(formatDuration(90000)).toBe('1.5 min');
expect(formatMetric(12.5, 'widgets')).toBe('12.5 widgets'); // unknown unit shown as sent
```

- [ ] **Step 2: Run** `pnpm --filter web test -- platform-status`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement the five files.** `formatMetric` treats `bytes` through `formatBytes` and passes other units through. No I/O and no `Date.now()`; callers pass `now`.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): add status levels and database trend logic`.

---

### Task 3: Render client and section

**Files:**
- Create: `src/lib/services/platform-status/render-client.ts`, `load-render-status.ts`
- Test: `src/lib/services/platform-status/__tests__/{render-client,load-render-status}.test.ts`

**Interfaces:**
- Consumes: Task 2 types, `periodWindow`.
- Produces:

```ts
export type RenderFailure = 'not_connected' | 'refused' | 'rate_limited' | 'timeout' | 'failed';
export type RenderResult<T> = { ok: true; data: T } | { ok: false; reason: RenderFailure; missing?: string[] };
export interface RenderClient {
  service(): Promise<RenderResult<RenderService>>;
  metric(name: 'memory' | 'memory-limit' | 'cpu' | 'cpu-limit' | 'http-requests', window: PeriodWindow): Promise<RenderResult<MetricSeries[]>>;
  deploys(): Promise<RenderResult<RenderDeploy[]>>;
  events(window: PeriodWindow): Promise<RenderResult<{ events: RenderEvent[]; truncated: boolean }>>;
}
export function createRenderClient(env?: Record<string, string | undefined>, fetchFn?: typeof fetch): RenderResult<RenderClient>;
export interface RenderService { name: string; suspended: boolean; plan: string | null; region: string | null }
export interface RenderDeploy { id: string; status: string; trigger: string | null; commit: string | null; at: string }
export interface RenderEvent { id: string; at: string; type: string; label: string; detail: string | null }

export interface RenderStatus { service: Section<RenderService>; memory: Section<MetricSeries[]>; memoryLimit: Section<MetricSeries[]>; cpu: Section<MetricSeries[]>; cpuLimit: Section<MetricSeries[]>; requests: Section<MetricSeries[]>; deploys: Section<RenderDeploy[]>; events: Section<{ events: RenderEvent[]; truncated: boolean }>; lastFailureAt: Section<string | null> }
export type RenderSection = { connected: true; status: RenderStatus } | { connected: false; message: string };
export function loadRenderStatus(window: PeriodWindow, now: Date, client?: RenderResult<RenderClient>): Promise<RenderSection>;
```

  (`PeriodWindow` is `ReturnType<typeof periodWindow>`; export it from `period.ts`.)

- [ ] **Step 1: Write the failing client tests** with a fake `fetch`:
  - No `RENDER_API_KEY`: `{ ok: false, reason: 'not_connected', missing: ['RENDER_API_KEY'] }`, and fetch is never called. The same for `RENDER_SERVICE_ID`; both missing lists both.
  - Key `' rnd_test\n'` sends exactly `Authorization: Bearer rnd_test`; the method is GET and `cache` is `'no-store'`.
  - `metric('http-requests', w)` calls `/metrics/http-requests` with `resource`, `startTime`, `endTime`, `resolutionSeconds` and `aggregateBy=statusCode`; the other metrics don't send `aggregateBy`.
  - Body `[{ labels: [{ field: 'instance', value: 'srv-a-1' }], values: [{ timestamp, value }], unit: 'GB' }]` becomes one series labelled `srv-a-1`; two instances give two series; `[]` gives `[]`.
  - 401 and 403 → `refused`; 429 → `rate_limited`; 500 → `failed`; a body of the wrong shape or not JSON → `unexpected_answer`; an aborted call → `timeout`.
  - For every failure, `JSON.stringify(result)` and all `console` output don't contain `rnd_test`.
  - Deploys unwrap `{ deploy, cursor }`; a commit message `'Fix login\n\nLong body'` becomes `'Fix login'`, and a 200-character line is cut to 120 with `…`; no commit gives `null`; `at` is `finishedAt ?? startedAt ?? createdAt`.
  - Events: `server_failed` → label `Server failed`; `reason` `{ nonZeroExit: 134 }` → detail `Exit status 134`; `{ oomKilled: { memoryLimit: '512Mi' } }` → `Out of memory (limit 512Mi)`; a string reason is shown as is; any other object → `null`. An unknown type `disk_moved` has label `disk_moved`. 100 events → `truncated: true`.
- [ ] **Step 2: Run** `pnpm --filter web test -- render-client`. Expected: FAIL.
- [ ] **Step 3: Implement the client.** Starts with `import 'server-only'`. Use `AbortSignal.timeout(5000)`. Labels for `deploy_started`, `deploy_ended`, `build_ended`, `server_failed`, `server_restarted`, `server_available`, `server_hardware_failure`; every other type shows its raw name. zod objects allow unknown keys.
- [ ] **Step 4: Write the failing section tests.** Not connected → message `Render isn't connected. Set RENDER_API_KEY on the web service.` (naming whichever are missing). `refused` → `Render refused the key.` One metric failing leaves the others `ok: true`. `lastFailureAt` is the newest `server_failed` in the last 24 hours (`data: null` when there was none), found by a second events call when the period is `1h`; when that read fails it is `ok: false`, so an unread failure never looks like none.
- [ ] **Step 5: Implement `loadRenderStatus`** with one `Promise.all`. Report each failed part once with `reportError('admin.status', new Error('Render <part> read failed: <reason>'))`; never report `not_connected`.
- [ ] **Step 6: Run** `pnpm --filter web test -- platform-status`. Expected: PASS.
- [ ] **Step 7: Commit** `feat(admin): read Render service status and metrics`.

---

### Task 4: Database section and the page's loader

**Files:**
- Create: `src/lib/services/platform-status/load-database-status.ts`, `load-platform-status.ts`
- Create: `src/lib/services/errors/load-job-health.ts`; Modify: `src/lib/services/errors/load-error-log.ts` (move `JobHealth`, its row type and mapper, and `loadJobs` there, exported as `loadJobHealth(db, actorUserId)`; keep re-exporting the `JobHealth` type)
- Test: `src/lib/services/platform-status/__tests__/{load-database-status,load-platform-status}.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 3.
- Produces:

```ts
export interface DatabaseStatus {
  sizeBytes: number; connections: { active: number; idle: number; other: number; total: number }; maxConnections: number;
  cacheHitPct: number | null; longestActiveSeconds: number; lockWaiters: number; queriesSince: string | null;
  topQueries: { query: string; calls: number; meanMs: number; totalMs: number }[];
  largestTables: { name: string; sizeBytes: number; rowEstimate: number; deadRows: number }[];
}
export interface DatabaseSection { responseMs: number | null; status: Section<DatabaseStatus>; trends: Section<DatabaseTrends> }
export function loadDatabaseSection(db: SupabaseClient, now: Date): Promise<DatabaseSection>;

export interface PlatformStatus {
  checkedAt: string; period: StatusPeriod;
  tiles: { server: StatusTile; memory: StatusTile; database: StatusTile; errors: { count: number | null } };
  render: RenderSection; database: DatabaseSection; jobs: JobHealth[];
}
export function loadPlatformStatus(db: SupabaseClient, actorUserId: string, input: { period?: string | string[] }): Promise<ServiceResult<PlatformStatus>>;
```

- [ ] **Step 1: Write the failing tests.**
  - Database: the RPC's snake_case maps to the shape above; an RPC error or a malformed body gives `status: { ok: false, message: 'Could not read the database status.' }` while `responseMs` and `trends` still load; a failed timing query gives `responseMs: null`; snapshots are read from 90 days before `now`, ordered by `captured_on`.
  - Platform: a non-admin gets `forbidden`, and neither the RPC, the snapshot table nor `fetch` is touched; without a key the memory tile comes from `processMemoryTile` and the server tile says Unknown with this process's uptime; with the service read as not suspended but `lastFailureAt` failed, the server tile is Unknown (pass `suspended: null`), and a suspended service still reads Suspended; a failed errors count gives `count: null`; a failed Render section leaves the database and jobs loaded.
- [ ] **Step 2: Run** `pnpm --filter web test -- platform-status`. Expected: FAIL.
- [ ] **Step 3: Implement.** The timing query is `db.from('user_profiles').select('id').limit(1)`, timed alone before the other reads start, so they don't slow it. Every database read uses `.abortSignal(AbortSignal.timeout(5000))`. Process memory and uptime come from `readMemorySample()` (`lib/errors/memory-watch.ts`). Failures are reported as `admin.status`.
- [ ] **Step 4: Run** `pnpm --filter web test -- platform-status errors`. Expected: PASS, including the unchanged `load-error-log` tests.
- [ ] **Step 5: Commit** `feat(admin): load platform status sections`.

---

### Task 5: Charts

**Files:**
- Create: `src/components/admin/status/chart-geometry.ts`, `StatusChart.tsx`
- Test: `src/components/admin/status/__tests__/{chart-geometry.test.ts,StatusChart.test.tsx}`

**Interfaces:**
- Consumes: `MetricSeries`, `MetricPoint`, `formatMetric`.
- Produces: `linePath(points: MetricPoint[], scale: ChartScale): string`; `chartScale(input: { series: MetricSeries[]; limit?: number; start: string; end: string; width: number; height: number }): ChartScale`; `summarize(points: MetricPoint[], format: (v: number) => string): string`; and

```ts
export interface ChartMarker { at: string; label: string; kind: 'deploy' | 'failure' }
export function StatusChart(props: {
  title: string; series: MetricSeries[]; kind: 'line' | 'bar'; start: string; end: string;
  limit?: { value: number; label: string }; markers?: ChartMarker[]; format: (value: number) => string; emptyText?: string;
}): JSX.Element;
```

- [ ] **Step 1: Load the `dataviz` skill**, then write the failing tests:
  - A null point breaks the line: points 1, null, 3, 4 give a path with two `M` commands.
  - The y axis starts at 0 and includes the limit; all-zero values give no `NaN` in the path; one point draws a dot.
  - `summarize` for 2, 8, 5 → `Lowest 2, highest 8, newest 5`.
  - No points: `No data for this period` shows, with no `<svg>`.
  - With points: the svg has `role="img"` and an accessible name holding the title and the summary; a `failure` marker's label is in the document as text, not only as color.
- [ ] **Step 2: Run** `pnpm --filter web test -- components/admin/status`. Expected: FAIL.
- [ ] **Step 3: Implement.** A server component with no client JavaScript; native `<title>` elements give hover values. The limit is a dashed line. Bars stack the series; a series labelled with a status of 500 or more is red. Times are UTC.
- [ ] **Step 4: Run again, plus** `pnpm --filter web test -- no-raw-colors`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): add status charts`.

---

### Task 6: The page

**Files:**
- Create: `src/components/admin/JobsTable.tsx` (the Jobs table, its heading and empty text, moved unchanged from `src/app/(app)/admin/errors/page.tsx`)
- Create: `src/components/admin/status/{StatusTiles,RenderPanel,DatabasePanel,StatusView}.tsx`
- Create: `src/app/(app)/admin/status/page.tsx`, `src/app/(app)/admin/status/RefreshButton.tsx`
- Modify: `src/app/(app)/admin/errors/page.tsx`, `src/app/(app)/admin/page.tsx`
- Test: `src/components/admin/status/__tests__/StatusView.test.tsx`, `src/components/admin/__tests__/JobsTable.test.tsx`

**Interfaces:**
- Consumes: `loadPlatformStatus`, `StatusChart`, `platformAdminSession`, `pageData`.
- Produces: `StatusView({ status }: { status: PlatformStatus })`, `JobsTable({ jobs }: { jobs: JobHealth[] })`.

- [ ] **Step 1: Write the failing tests** for `StatusView`:
  - Fully loaded: the four tiles, the headings `Web server`, `Database` and `Jobs`, a commit message, a failed event, and `View errors` linking to `/admin/errors`.
  - Not connected: the message from Task 3 shows once, the database section still shows, and there are no empty charts.
  - Partly failed: a failed CPU read shows its message beside a drawn memory chart.
  - Each tile shows its level as a word (`OK`, `Warning`, `Critical`, `Unknown`); a null error count shows `Unknown`.
  - Query figures are labelled `Totals since <date>`; with one snapshot the trends say `Collecting since <date>. The first trend shows after two daily snapshots.`; truncated events say `Showing 100 events. There may be more.`
  - Query text containing `<b>` renders as text.
  - `JobsTable`: one row per job, and `Job health is unavailable.` for an empty list.
- [ ] **Step 2: Run** `pnpm --filter web test -- components/admin`. Expected: FAIL.
- [ ] **Step 3: Implement.** The page is `force-dynamic` with title `Status — Platform Admin`. The period switch is three links (`?period=`) with `aria-current="page"` on the chosen one. `RefreshButton` is the only client component (`router.refresh()` in a transition, disabled while pending). Markers: `deploy_ended` events as `deploy`, `server_failed` as `failure`. The `/admin` card reads "Status" / "Server and database health.", next to Errors.
- [ ] **Step 4: Run** `pnpm --filter web test -- admin no-raw-colors`, `pnpm type-check` and `pnpm lint`. Expected: all pass.
- [ ] **Step 5: Look at it.** Render `StatusView` from the test's fixtures to static HTML with the built CSS and check it at desktop and phone width in Light, Dark and Dugout. Local sign-in is blocked, so say that the live page itself was not opened.
- [ ] **Step 6: Commit** `feat(admin): add the platform status page`.

---

### Task 7: Documentation and final checks

**Files:**
- Modify: `CLAUDE.md`, `.env.example`, `docs/superpowers/runbooks/production-setup.md`

- [ ] **Step 1: Update the docs.**
  - `CLAUDE.md`: a **PlatformStatus** glossary row; `RENDER_API_KEY` in the environment table (optional; Read on services, deploys and monitoring only; `RENDER_SERVICE_ID` is set by Render); the migration note (apply before the web code; until then the database section shows as failed); `admin.status` in the ErrorLog areas; `capture-database-status` in BackgroundJobs.
  - `.env.example`: `RENDER_API_KEY=` with a one-line comment, in the web section.
  - Runbook: creating the key with only those permissions, setting it in Render's environment settings, comparing the page with Render's dashboard, and checking the job two days later.
- [ ] **Step 2: Run everything:** `pnpm test`, `pnpm type-check`, `pnpm lint`, `pnpm build`. Expected: all pass.
- [ ] **Step 3: Commit** `docs(admin): document the platform status page`.
- [ ] **Step 4: Run CodeRabbit:** `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`. Fix real findings and commit.

## After the build (needs the owner)

1. Push and open a pull request; CI's `database` job must pass, since that is the first time the pgTAP tests run.
2. With the owner's go-ahead, apply the migration to `diamondos-prod` and set its recorded version to the file's timestamp. Then merge, which deploys.
3. The owner creates the Render key and sets `RENDER_API_KEY`.
4. Compare units, resolutions and events with Render's dashboard. Fix what the docs left open.
