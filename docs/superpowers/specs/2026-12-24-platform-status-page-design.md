# Platform status page

Status: design approved 2026-12-24 with database trends added (approach 2).

## Intent

A platform admin opens one page, `/admin/status`, and sees whether the web server and the database
are healthy, what changed recently, and what is close to a limit. The first use is the web server:
Render restarted it twice with exit status 134 (how Node ends when its heap passes the limit), and
seeing memory beside deploys and restarts should help find the cause.

**Goals**

- Answer "is anything wrong right now?" in the first row, without reading a chart.
- Show memory, CPU and traffic over time, with deploys and failures marked on the same time axis.
- Show database size, connections, slow queries and largest tables, and how size and activity change
  from day to day.
- Keep working when one source fails: each section loads, and fails, on its own.

**Not goals**

- Uptime alerts. The page runs on the server and database it reports on, so it can't load when
  either is down. An outside monitor on `/api/health` is a separate job.
- A public status page, a mobile screen, or any control (no restart, deploy, rollback or query kill).
- Supabase's Management API (service health, advisors).

## What was checked

- Production, read-only, 2026-12-24: 70 MB database, 14 of 60 connections, `pg_stat_statements` on
  (schema `extensions`, counting since 2026-02-20), readable in full by `postgres`, so a
  `security definer` function owned by `postgres` can read it. Newest migration `20261231210000`.
  The Supabase organization is on the Free plan.
- Render's docs: the endpoints below, and that Render sets `RENDER_SERVICE_ID`, `RENDER_GIT_COMMIT`
  and `RENDER_INSTANCE_ID` itself. No call has been made against the real account.

## Approaches

1. **Read everything live when the page opens (first proposal).** Render already keeps its own history
   (7 days on Hobby, 14 on Pro), so its charts work from day one. Nothing new is stored. The
   database section shows current values and totals only, with no trend.
2. **Live, plus a daily snapshot of database numbers (chosen by the owner).** Adds database trend
   charts, for one more table, a job and pruning. The charts start empty and fill a day at a time.
3. **Send metrics to an outside tool** (Grafana, Datadog). Better charts and alerts, but another
   account and possible cost, and the data isn't in the admin panel, which was the request.

## The page

`/admin/status`, platform admins only, with a card on the `/admin` index. Rendered on the server at
each load, with a Refresh button, "Checked <time>", and a period switch: 1 hour, 24 hours (default),
7 days (`?period=1h|24h|7d`; anything else reads as 24h).

```
Status                                   Checked 14:02:10 UTC  [Refresh]
[ 1 hour | 24 hours | 7 days ]

 Web server        Memory           Database         Errors, 24h
 Running           61% of limit     Answering        3
 up 2d 4h          312 of 512 MB    18 ms            View errors ->

WEB SERVER (Render)
 Memory    ~~~~~~~/|~~~~~~    dashed line = limit
 CPU       __/\____|__/\__
 Requests  ▂▃▅▂▁▂▃|▅▂▁       5xx in red
           ^deploy ^failed
 Recent events: time, what happened, detail
 Recent deploys: time, status, commit message, trigger

DATABASE
 Size 70 MB   Connections 14 of 60   Cache hits 100%   Longest query 0 s
 Queries taking the most time: query, calls, average, total
 Largest tables: table, size, rows (estimate), dead rows
 Last 90 days:  Size ___/~~   Transactions a day ▂▃▂▅   Busy time a day ▁▂▁▃

BACKGROUND JOBS   the panel from /admin/errors
```

(Numbers in the sketch, other than the database's, are examples.)

**Top row.** Each tile has a word as well as a color.

| Tile | Amber | Red |
|---|---|---|
| Web server | a `server_failed` event in the last 24 h | suspended |
| Memory (newest Render sample of the last hour, whatever the period; this process's own reading without a key) | 80% | 90% |
| Database (time for one small query from the web server) | over 500 ms, or connections at 80% | the query fails, or connections at 90% |
| Errors | never colored: a count and a link | |

A value that couldn't be read says "Unknown", never green. When the test query answers but the
connections couldn't be read, the database tile is Unknown, not OK: it still says "Answering", with
"connections unknown" (a query over 500 ms is amber as usual).

**Missing or refused key.** Without `RENDER_API_KEY` or `RENDER_SERVICE_ID` (always so in local
development) the Render section says "Render isn't connected" and names the missing variable; the
rest of the page works. A 401 or 403 says the key was refused. A failed read says which part failed.
An answer that isn't in the expected form (not JSON, a missing field, a time that can't be read) is a
failed read with its own message, "Render's answer wasn't in the expected form."
An empty series says "No data for this period", never a line at zero.

## Render

`lib/services/platform-status/render-client.ts`, server only, GET only, base
`https://api.render.com/v1`, `cache: 'no-store'`, a 5-second timeout per call.

| Shown | Endpoint |
|---|---|
| Service state, plan, region | `/services/{id}` |
| Memory and its limit | `/metrics/memory`, `/metrics/memory-limit` |
| CPU and its limit | `/metrics/cpu`, `/metrics/cpu-limit` |
| Requests by status code | `/metrics/http-requests?aggregateBy=statusCode` |
| Deploys (newest 10) | `/services/{id}/deploys` |
| Events in the period | `/services/{id}/events` |

- Metrics take `resource`, `startTime`, `endTime` and `resolutionSeconds`: 60, 900 and 3600 for the
  three periods. The docs give only a minimum of 30, so the first real call must confirm these.
- The memory tile answers "right now", so memory and its limit are also read for the last hour at
  60 seconds when another period is shown. An instance with no sample in the last 15 minutes doesn't
  count.
- Units come from each response's `unit`; the docs don't define them for memory and CPU. An unknown
  unit is shown as sent, and no percentage is worked out from two different units.
- Several instances give several series: one line each, and the tile uses the highest. When the
  highest is OK but another live instance has no limit to compare with, the tile is Unknown. A limit
  goes stale as a reading does.
- Responses are parsed with zod, unknown event types show by their raw name, and events are read up
  to 100. A full list says "Showing 100 events. There may be more.", since Render's order isn't
  documented.
- Response time is left out: Render's docs put it behind a Pro workspace. It is a small addition
  if the workspace has it.

**The key.** The owner creates it in Render and sets `RENDER_API_KEY` in the web service's
environment; it is never pasted in chat or committed. It needs Read on services, deploys and
monitoring only, not the blanket "Read only" preset, which covers every resource type in the
workspace. `RENDER_SERVICE_ID` is set by Render. The key is optional: it is not in `REQUIRED_ENV` or
`RECOMMENDED_ENV`. It never reaches the browser, an error message or the error log.

## Database

Migration `20261231220000_admin_database_status.sql` adds
`public.admin_database_status() returns jsonb`: `stable`, `security definer`, `search_path = ''`,
execute for `service_role` only. The web call gives up after 5 seconds and shows the section as
failed. It returns:

- database size, connections by state (every database's, since `max_connections` covers the whole
  server), `max_connections`, cache hit rate, statistics start date;
- this database's longest-running active query's duration and sessions waiting on a lock;
- the ten statements with the most total time: calls, average, total, and the first 300 characters.
  Only `select`, `insert`, `update`, `delete` and `with` statements, whose values
  `pg_stat_statements` normally replaces with `$1`; other commands can hold literal secrets. It can
  keep a statement's raw text when the entry is evicted while the statement runs, so text
  that may hold a value (a single quote, dollar quoting or a number) is left out whole and the page
  says so. Finding just the values isn't safe: a quote in a comment or a quoted name misleads it;
- the ten largest `public` tables: total size, estimated rows, dead rows.

Query figures are totals since the date shown, not for the chosen period, and the page says so. The
text of running queries is never returned, since it holds real values.

### Daily snapshots

The same migration adds `public.database_status_snapshots` (RLS on, no policies, service role may
only read): `captured_on` (UTC date, primary key), `captured_at`, `size_bytes`, and three running
totals from `pg_stat_database`: `transactions` (committed and rolled back), `active_ms`
(`active_time`, time spent running statements) and `stats_reset`.

The job `capture-database-status` runs at 00:05 UTC, in SQL only, like `stamp-player-pro-coverage`:
one row a day (a second run the same day changes nothing), rows older than 400 days removed, the run
recorded in `job_runs`, a failure in the ErrorLog as `job.capture-database-status`. It joins
`admin_job_health`. The migration takes the first snapshot itself.

The page charts the last 90 days, whatever the period switch says:

- **Size**, one point per snapshot.
- **Transactions a day** and **busy time a day**, the difference between two snapshots, dated by the
  earlier one. No value (a gap, never a zero or a negative) when the snapshots are not 20 to 28 hours
  apart, when `stats_reset` differs, or when a total went down.

With fewer than two points a chart says "Collecting since <date>. The first trend shows after two
daily snapshots."

Left out on purpose: connections, because one reading a day at midnight says nothing about the busy
hours; the cache hit rate, which is already 100%; and totals from `pg_stat_statements`, which drops
rarely used statements when it is full (eight times so far in production), so its sums can fall.

The size tile shows the size alone. It doesn't compare it with a plan allowance, because the plan can
change without the code knowing.

## Code

- `lib/services/platform-status/`: `render-client.ts`, `load-render-status.ts`,
  `load-database-status.ts`, `database-trends.ts` (pure: snapshots to daily values),
  `load-platform-status.ts` (authorizes with `authorizePlatformAdmin` before any read, then loads the
  database section, then Render, job health and the error count in parallel, each failing on its
  own), `status-levels.ts` (pure: thresholds and tile wording), `period.ts`, `format.ts`, `types.ts`
  and `shared.ts`.
- `app/(app)/admin/status/` (`page.tsx`, `RefreshButton.tsx`) and `components/admin/status/`
  (`StatusView`, `StatusTiles`, `RenderPanel`, `DatabasePanel`, `StatusTable`, `StatusChart` with
  `chart-geometry.ts` and `chart-series.ts`). Charts are hand-drawn SVG, as the app's other charts
  are, in themed colors, so Light, Dark and Dugout all work. Each chart has a text summary for screen
  readers (lowest, highest, newest).
- Shared with `/admin/errors`: `components/admin/JobsTable.tsx`,
  `lib/services/errors/load-job-health.ts` and `lib/format-utc-timestamp.ts`.
- The Jobs table moves out of `/admin/errors` into a shared component that both pages use, with no
  visible change there.
- A failed section is reported as ErrorLog area `admin.status`, without the key or any of Render's
  answer. Render parts that fail for the same reason in one load are one report naming them all. A
  missing key is not reported.
- CLAUDE.md (glossary entry, environment variable, migration note, ErrorLog area),
  `.env.example` and the production runbook are updated.

## Tests

- `status-levels`: every threshold edge, and unknown values.
- Render client against fixtures: success, 401, 429, 500, timeout, a malformed body, no data, two
  instances, an unknown event type, unreadable times; the key never appears in an error.
- Loader: a non-admin is refused before any read; one failing section leaves the others.
- Database trends: a normal day, a missed day, a statistics reset, a total that went down, fewer than
  two snapshots.
- Page: not connected, partly failed, fully loaded.
- pgTAP: only `service_role` can call the function; the result has every key; no utility statement
  appears; text that may hold a value is left out; two captures in a day leave one row; old rows are pruned;
  `admin_job_health` lists the job.

## Rollout

1. Apply the migration to production, after confirming with the owner, before merging: merging to
   `main` deploys.
2. Merge. The page works without the key.
3. The owner creates the key and sets it in Render, which restarts the service.
4. Open the page and compare memory, CPU and events with Render's own dashboard. Units, resolutions
   and the plan's limits are unconfirmed until then.
5. Two days later, check that the Jobs panel shows `capture-database-status` succeeding and that the
   trend charts have points.

## Left to the builder

Chart sizes, exact wording outside this document, and how deploy markers behave when several fall
close together.
