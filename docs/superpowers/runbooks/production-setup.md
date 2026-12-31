# Production setup

What the owner sets by hand for the Phase 1 safety net (error log, background jobs, app version
warning, CI), and how to run it afterwards. Design: `docs/superpowers/specs/2026-11-14-phase-1-safety-net-design.md`.

Production is the only Supabase environment (`diamondos-prod`). The web app runs on Render.
No secret value goes into this repo, a migration or the error log.

## First-time rollout, in order

Each step is safe on its own; applied early, the jobs log one `job.config` row and skip the call.

- [ ] Generate `INTERNAL_JOB_SECRET` (random, 32+ characters, e.g. `openssl rand -hex 32`).
- [ ] Set it on Render (web service environment) and as an edge-function secret
      (`supabase secrets set INTERNAL_JOB_SECRET=<value>`, or Dashboard → Edge Functions → Secrets).
- [ ] Store the four Vault secrets (see **Supabase Vault secrets**).
- [ ] Deploy the web, so `sendPush` sends the `x-internal-secret` header.
- [ ] Redeploy `push-notifications`, `message-notifications`, `practice-notifications-dispatch` and
      `pitch-count-calculator` with `verify_jwt` false (see **Edge-function secrets and deploy**).
- [ ] Apply `20261114000000_app_error_log.sql` and `20261114000001_background_jobs.sql`, then set
      `supabase_migrations.schema_migrations.version` on each applied row to its file's timestamp
      (`20261114000000`, `20261114000001`), since the MCP tool records the apply time instead.
      Apply outside game hours; if it fails with a lock timeout, retry later.
- [ ] Verify: `select * from admin_job_health();` shows a successful `rebuild-league-snapshots`
      and `practice-notifications-dispatch` run (allow up to six hours for the rebuild, or call the
      cron route once by hand), and `pitch-count-calculator` as off (see **Turning pitch counting on**).
- [ ] Send a test push from the web and confirm it arrives.

Rollback for the jobs: `select cron.unschedule('rebuild-league-snapshots');` and
`select cron.unschedule('practice-notifications-dispatch');`.

## Turning pitch counting on

In this order; nothing alerts until the last step. Outside game hours.

- [ ] Apply `20261231100000_pitch_counts_from_live_games.sql` (done 2026-12-20), then
      `20261231100001_pitch_count_rest_and_locking.sql`, before the web code that needs it is
      deployed (a merge to `main` deploys the web). Set each one's
      `supabase_migrations.schema_migrations.version` to the file's timestamp, as above.
- [ ] Deploy the web, then `pitch-count-calculator` with `verify_jwt` false. The older deployed
      version counts undone pitches and must not be the one the trigger calls.
- [ ] Backfill: `select * from public.backfill_pitch_counts();` answers every row it changed (old
      count null = newly counted). It sends no alerts and leaves imported games alone. Run it again:
      it must answer no rows.
- [ ] Apply `20261231100002_enable_pitch_count_trigger.sql` (and set its version). It refuses with
      HINT `pitch_counts_not_backfilled` if a game was scored since the backfill: run the backfill
      again. On a lock timeout, retry later.
- [ ] Apply `20261231110000_pitch_counts_other_teams_book.sql` (and set its version), then run
      `select * from public.backfill_pitch_counts();` again: it answers the pitchers of league games
      only the other team scored. A second run must answer no rows, and so must
      `select * from private.stale_pitch_counts();`.
- [ ] Verify: `admin_job_health()` shows `pitch-count-calculator` enabled. After the first scored
      half-inning, the Jobs panel shows its calls succeeding and `pitch_counts` has the pitcher.

Turn it off at any time, without losing plays:
`alter table public.game_events disable trigger game_events_notify_pitch_count;`. Finalizing a game
still counts it; the backfill catches up the rest.

Games imported from GameChanger with no season (any time after `20261231100001`):

- [ ] Apply `20261231120000_seasonless_import_workload.sql` (and set its version) before the web code
      that needs it is deployed. On a lock timeout, retry later.
- [ ] Once that web code is live: `select * from public.backfill_imported_workload();` answers every
      row it added. Run it again: it must answer no rows.

## Releasing the four plans

Free, Starter, Pro and All-Star. Design: `docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md`.
In this order, outside game hours, in one sitting. Every step from 2 on changes production, so
step 2 needs the owner's go-ahead. Change no plan, feature override or tier cell, and add no team,
from step 1 until the merge in step 4 is live.

The check in steps 1 and 3 expects every team to be on a paid plan (or to be a tournament team), as
all were on 2026-12-30. A team on Free would show as four differences by design, all "lost": it loses
parent access and doesn't get the three new features.

- [ ] **0. The pull request's CI is green**, the `database` job included. These migrations have
      run nowhere else, and production is the only database.

- [ ] **1. Save what each team has now.** Run in the SQL editor and keep the one value it returns
      (every team's enabled features) in a file outside the repository:

      ```sql
      select jsonb_object_agg(t.id, coalesce(
        (select jsonb_agg(f.feature order by f.feature)
         from public.resolve_entity_features('team', array[t.id]) f
         where f.enabled), '[]'::jsonb))
      from public.teams t;
      ```

      Keep these three results too; undoing the release needs them:

      ```sql
      select id, entity_type, tier, status from public.subscriptions order by id;
      select tier, feature from public.plan_tier_features order by 1, 2;
      select 'lead' as kind, id, plan_interest from public.leads where plan_interest in ('starter', 'pro')
      union all
      select 'follow-up', id, plan_interest from public.lead_inquiries where plan_interest in ('starter', 'pro');
      ```

- [ ] **Check the number of teams**: `select count(*) from public.teams;` must answer **40 or fewer**
      (25 on 2026-12-30). Between steps 2 and 4 the old web asks the database for the features of up
      to 45 teams in one call; with 25 features each, a call for 41 or more is cut at the 1000-row
      limit and some teams would lose features. If there are more, stop.
- [ ] **2. With the owner's go-ahead, apply the six migrations**, one at a time and in order, each
      in its own transaction (the second uses the enum value the first adds, and fails if they run
      together):

      1. `20270104000000_all_star_tier.sql`
      2. `20270104000001_four_plan_matrix.sql`
      3. `20270104000002_free_game_limit.sql`
      4. `20270104000003_tournament_plan_check.sql`
      5. `20270104000004_facility_plan_check.sql`
      6. `20270104000005_game_limit_ignores_resets.sql` (added in review; it changes only how the
         game limit counts cancelled games, so it may also go on by itself later)

      Then set `supabase_migrations.schema_migrations.version` on each applied row to its file's
      timestamp, as above. On a lock timeout, retry that file later.

- [ ] **3. Compare.** Paste the value from step 1 in place of `PASTE_STEP_1_HERE`, between the
      quotes (if a tool cut the value short, the cast fails; copy it whole):

      ```sql
      with before as (
        select key::uuid as team_id, value as features
        from jsonb_each('PASTE_STEP_1_HERE'::jsonb)
      ),
      expected as (
        select b.team_id, x.feature
        from before b
        cross join lateral (
          select jsonb_array_elements_text(b.features)
          union
          select unnest(array['unlimited_games', 'tournaments', 'facilities'])
        ) as x (feature)
      ),
      actual as (
        select t.id as team_id, f.feature
        from public.teams t
        cross join lateral public.resolve_entity_features('team', array[t.id]) f
        where f.enabled
      )
      select coalesce(e.team_id, a.team_id) as team_id,
             coalesce(e.feature, a.feature) as feature,
             case when a.feature is null then 'lost' else 'unexpected' end as difference
      from expected e
      full join actual a on a.team_id = e.team_id and a.feature = e.feature
      where e.feature is null or a.feature is null
      order by 1, 2;
      ```

      **It must return no rows**: every team has exactly its earlier features plus
      `unlimited_games`, `tournaments` and `facilities`. If it returns any row, **stop: do not
      merge.** Find out why first (a team created or changed since step 1 also shows here).

- [ ] **4. Merge the pull request**, which deploys the web. Until the deploy is live the old web
      takes features from the database, so teams keep them, but it may label an All-Star team or
      league "Free", and its `/pricing` page shows the new tier map under the old plan names and
      prices. When it is live, check that `/pricing` shows four plans and that a team's Billing
      page or `/admin/organizations` names its plan correctly.
- [ ] **5. Redeploy `pitch-count-calculator`, `message-notifications` and
      `practice-notifications-dispatch`**, each with `verify_jwt` false
      (`supabase functions deploy <name> --no-verify-jwt`, see **Edge-function secrets and deploy**).
- [ ] **6. Publish the phone update**, never before step 4 is live (an older web doesn't send the
      `tournaments` and `facilities` features, so the updated phone would hide both from every
      coach), from `main` (see **Over-the-air updates**), `preview` first:
      `pnpm --filter mobile update:publish --channel preview --message "Four plans"`, try it, then
      `pnpm --filter mobile update:publish --channel production --message "Four plans" --rollout 10`
      and raise it. It has no native change. Older installed apps keep working: they are sent All-Star
      as `pro`.

**Undoing it.** If step 6 was published, roll the phone update back **first** (see **Over-the-air
updates**). Rolling the web back or undoing the migrations removes `tournaments` and `facilities` from
what `/api/m/v1/me` sends, and an updated phone would then hide both rows from every paying coach.
Phones follow a rollback at their next launch and restart.

There is no down script for the database; it would be a new migration, written and checked like any
other. Before the merge the old web keeps running on the new database, so there is no hurry to
write one badly. It would:

- put `subscriptions.tier`, `leads.plan_interest` and `lead_inquiries.plan_interest` back from the
  values saved in step 1 (the move can't be worked out backwards: an `enterprise` plan and a `pro`
  one both became `all_star`), restoring the two lead check constraints to the old list;
- put `plan_tier_features` back from step 1, and delete the three new `plan_features` rows (their tier
  rows and overrides go with them);
- re-create `private.effective_tier`, `public.set_tier_feature` and `private.entity_plan_tier` as in
  `20261221000000`, `private.refuse_staff_seat_over_limit` as in `20261223000002`, and
  `public.create_tournament` as in `20261016000003`;
- drop the triggers `games_guard_team_game_limit`, `facilities_guard_plan` and
  `facility_bookings_guard_plan`.

The `all_star` value added to `subscription_tier` can't be removed (Postgres has no way to drop an
enum value). It is harmless while no row uses it. If the web was already deployed, roll it and the
edge functions back first: the new code expects the new database.

## Releasing the league plans

League tools on every paid league or organization plan, league prices and `/pricing/leagues`. Design:
**League plans** in `docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md`. The six four-plan
migrations above are applied, and on 2026-12-31 there were 25 teams and one organization, all on
All-Star. In this order; every step from 3 on changes production, so step 3 needs the owner's
go-ahead. Change no plan, feature override or tier cell, and add no team, league or organization, from step 2 until the
comparison in step 4 has passed.

The two migrations are safe to apply before the web deploy: the old web ignores the new table and the
`league_plan` source (at most, `/admin/features` labels such a row "Not in ..." until the deploy,
though it still shows it on). The new web needs both first: without `20270105000000` a paid Starter or
Pro league gets no league tools while `/pricing/leagues` says it does (the page falls back to the
built-in list and reports `pricing.load`) and `/admin/plans` fails to load; without `20270105000001`
a contact form naming a league plan answers "Failed to save".

- [ ] **1. The pull request's CI is green**, the `database` job included. These migrations have
      run nowhere else, and production is the only database.
- [ ] **2. Save what each team, league and organization has now.** Run in the SQL editor and keep
      the one value it returns in a file outside the repository:

      ```sql
      with entities as (
        select 'team' as type, id from public.teams
        union all select 'league', id from public.leagues
        union all select 'organization', id from public.organizations
      )
      select jsonb_object_agg(e.type || ':' || e.id, coalesce(
        (select jsonb_agg(f.feature order by f.feature)
         from public.resolve_entity_features(e.type, array[e.id]) f
         where f.enabled), '[]'::jsonb))
      from entities e;
      ```

- [ ] **3. With the owner's go-ahead, apply the two migrations**, in order:

      1. `20270105000000_league_plan_features.sql`
      2. `20270105000001_league_lead_plans.sql`

      Then set `supabase_migrations.schema_migrations.version` on each applied row to its file's
      timestamp. On a lock timeout, retry that file later.

- [ ] **4. Compare.** Paste the value from step 2 in place of `PASTE_STEP_2_HERE`, between the
      quotes (if a tool cut the value short, the cast fails; copy it whole):

      ```sql
      with before as (
        select key as entity, value as features
        from jsonb_each('PASTE_STEP_2_HERE'::jsonb)
      ),
      expected as (
        select b.entity, x.feature
        from before b
        cross join lateral jsonb_array_elements_text(b.features) as x (feature)
      ),
      entities as (
        select 'team' as type, id from public.teams
        union all select 'league', id from public.leagues
        union all select 'organization', id from public.organizations
      ),
      actual as (
        select e.type || ':' || e.id as entity, f.feature
        from entities e
        cross join lateral public.resolve_entity_features(e.type, array[e.id]) f
        where f.enabled
      )
      select coalesce(e.entity, a.entity) as entity,
             coalesce(e.feature, a.feature) as feature,
             case when a.feature is null then 'lost' else 'unexpected' end as difference
      from expected e
      full join actual a on a.entity = e.entity and a.feature = e.feature
      where e.feature is null or a.feature is null
      order by 1, 2;
      ```

      **It must return no rows**: All-Star already has the league tools, so nothing is gained or
      lost. Only where `league_management` comes from changes (`source` reads `league_plan` for
      whoever takes their plan from a league or organization). If it returns any row, **stop: do
      not merge.** Find out why first (something created or changed since step 2 also shows here).

- [ ] **5. Merge the pull request**, which deploys the web. When it is live, check that
      `/pricing/leagues` shows three plans, each with a base fee and a price per team, and that an
      organization's Billing page (`/organization/<slug>/billing`; a platform admin can open it
      read-only) prices plans the same way.
- [ ] **6. No edge function deploy and no phone update.**

**Undoing it.** Roll the web back first: the old web runs on the new database as it is, and the new
web would fail contact requests naming a league plan once their check is restored. There is no down
script; if the database must go back too, write a new migration that:

- empties `plan_league_features` (`delete from public.plan_league_features;`), which alone ends the
  grant; the table and the new resolver can stay. A Starter or Pro league plan sold since would lose
  its league tools;
- only if the old lead check constraints are wanted, first sets `plan_interest` to `league` wherever
  `leads` or `lead_inquiries` holds a `league_starter`, `league_pro` or `league_all_star`, then
  restores both constraints without those three.

## Render environment variables

Checked at boot by `apps/web/src/instrumentation.ts` (`apps/web/src/lib/env/required-env.ts`). A
missing **required** name writes a `config` row to the error log; a missing **recommended** name
logs a warning. Neither stops the server.

Required:

- [ ] `NEXT_PUBLIC_SUPABASE_URL` — every Supabase call fails without it.
- [ ] `NEXT_PUBLIC_SUPABASE_ANON_KEY` — sign-in and every signed-in page fail.
- [ ] `SUPABASE_SERVICE_ROLE_KEY` — service-role reads and writes fail: the mobile API, admin pages,
      the error log, finalize and league snapshots.
- [ ] `NEXT_PUBLIC_APP_URL` (or `APP_URL`) — invitations are refused ("Invitations are
      unavailable: the site address is not configured.").
- [ ] `CRON_SECRET` — the league snapshot rebuild route refuses the scheduler. Same value as the
      Vault `job_cron_secret`.
- [ ] `INTERNAL_JOB_SECRET` — pushes from the web fall back to the service-role bearer, and fail if
      that key differs from the function's own.

Recommended:

- [ ] `RESEND_API_KEY` — no sales notification for landing-page leads (the lead is still saved).
      Invitations and magic links are sent by Supabase Auth, not Resend: set custom SMTP under
      Authentication → Emails → SMTP Settings, since the built-in sender allows only a few emails
      an hour.
- [ ] `ANTHROPIC_API_KEY` — AI practice plans, summaries and scouting cards fail.
- [ ] `GOOGLE_MAPS_SERVER_API_KEY` — the mobile venue search answers 503; venues save without
      coordinates.
- [ ] `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` — the web address autocomplete is off.
- [ ] `ICS_FEED_SECRET` — calendar subscription links cannot be signed.
- [ ] `ICS_FEED_BASE_URL` — optional override; unset derives the feed URL from the Supabase URL.

Optional, not checked at boot: `RENDER_API_KEY` (see **Platform status page**).

## Platform status page

`/admin/status`, platform admins only. It works without a Render key: the Web server section then
says which variable is missing.

- [ ] Apply `20261231220000_admin_database_status.sql` (and set its version) before the web code
      that needs it is deployed (a merge to `main` deploys the web). Until it is applied, the
      database section shows as failed.
- [ ] Create an API key in Render with Read on services, deploys and monitoring (metrics and events)
      only, not the blanket "Read only" preset, which covers every resource type in the workspace.
- [ ] Set it as `RENDER_API_KEY` in the web service's Environment settings in Render, which restarts
      the service. Never paste it in chat or commit it. Render sets `RENDER_SERVICE_ID` itself.
- [ ] Open the page and compare it with Render's dashboard for the same period: service state, plan
      and region, memory and CPU with their limits and units, requests by status code, recent events
      (their order, and a failed server's detail) and deploys. Try all three periods (1 hour,
      24 hours, 7 days): Render's units, resolutions, label names and event order are unconfirmed
      until then. "Render's answer wasn't in the expected form." means Render's API differs from its
      documentation: `/admin/errors` (area `admin.status`, `unexpected_answer`) names the parts, never
      the answer.
- [ ] Two days later, check that the Jobs panel shows `capture-database-status` succeeding and that
      the charts under "Last 90 days" have points.

## Supabase Vault secrets

Run once in the SQL editor. `private.job_config` reads them; a missing one logs a `job.config`
row and skips the call.

- [ ] `select vault.create_secret('https://<project-ref>.supabase.co/functions/v1', 'job_functions_base_url');`
- [ ] `select vault.create_secret('https://<render web origin>', 'job_web_base_url');`
- [ ] `select vault.create_secret('<INTERNAL_JOB_SECRET value>', 'job_internal_secret');`
- [ ] `select vault.create_secret('<CRON_SECRET value>', 'job_cron_secret');`

To change one later: `select vault.update_secret(id, '<new value>') from vault.secrets where name = '<name>';`

## Edge-function secrets and deploy

- [ ] Edge-function secrets include `INTERNAL_JOB_SECRET` (same value as Render) and
      `EXPO_ACCESS_TOKEN`.
- [ ] `push-notifications`, `message-notifications`, `practice-notifications-dispatch` and
      `pitch-count-calculator` are deployed with `verify_jwt` **false**, however they are deployed:
      the Supabase MCP `deploy_edge_function` with `verify_jwt: false`, or
      `supabase functions deploy <name> --no-verify-jwt`. `supabase/config.toml` sets it only for a
      CLI deploy from the repo. They check the caller themselves: header `x-internal-secret` equal
      to `INTERNAL_JOB_SECRET`, or a bearer equal to the service-role key; anything else gets 401.
- [ ] After a deploy, confirm the function's settings show JWT verification off; with it on, the
      database jobs get 401 and the Jobs panel shows the failure.

## Android push notifications (Firebase)

Android pushes go web or edge function → Expo → Firebase Cloud Messaging (FCM) → phone. Firebase is
used for nothing else. Do the first two steps before the next Android build: EAS refuses an Android
build without `GOOGLE_SERVICES_JSON`. iPhones and iOS builds don't need any of this.

- [ ] In the Firebase console, create a project (Analytics is not needed) and add an Android app with
      package name `com.baseballcoachesapp`. Download its `google-services.json`; never commit it.
- [ ] On expo.dev → the project → Environment variables, add `GOOGLE_SERVICES_JSON` as a **file**
      variable in the `production` environment (both build profiles use it), uploading that file.
- [ ] In Firebase → Project settings → Service accounts, generate a private key. Upload it on
      expo.dev → the project → Credentials → Android → `com.baseballcoachesapp` → FCM V1 service
      account key (or `eas credentials -p android`). It is a secret: never commit it or paste it in
      chat, and delete the download afterwards.
- [ ] Redeploy `push-notifications` with `verify_jwt` false (see **Edge-function secrets and deploy**).
- [ ] Build (`eas build -p android --profile preview`), install it, sign in and allow notifications.
      `push_tokens` then has an `android` row for that user.
- [ ] Send a test push to that token from https://expo.dev/notifications and confirm it arrives with
      the app closed. If it doesn't, look at the push **receipt** there: some FCM errors
      (`InvalidCredentials`, `MismatchSenderId`) can appear only in the receipt, which the app's own
      sending doesn't read. Errors in the immediate answer show on `/admin/errors` as `edge.push`.

## Over-the-air updates

Fixes to the app's JavaScript, styles and images can reach installed apps without a new build.
Only builds of 1.3.9 and later receive them, and only updates published from the same app version,
native project and database schema (`apps/mobile/native-runtime.json`).

Before the first one:

- [ ] Build and release 1.3.9 for each platform (`eas build -p ios --profile production
      --auto-submit`; `eas build -p android --profile production-apk` for an APK to hand out until
      the app is on Google Play, then `--profile production`). Both follow the `production`
      channel.
- [ ] Replace any Android APK from `--profile preview` that a coach uses for real games with a
      `production-apk` one. `preview` gets unfinished code from any branch: keep it to test phones.
- [ ] In the EAS `production` environment, the three `EXPO_PUBLIC_*` variables must not have
      Secret visibility: updates are bundled on your machine, which can't read secret ones. The
      publish stops and names any it is missing.
- [ ] Update the store privacy answers, since the app now sends Expo a random install ID and
      update crash details. App Store: Device ID (App Functionality, Analytics) and Crash Data (App
      Functionality), neither linked to the user nor used for tracking. Google Play: Device or
      other IDs, and Crash logs. Expo's list:
      https://docs.expo.dev/eas-update/store-privacy-declarations
- [ ] Try an update and a rollback on a real iPhone and Android phone with a `preview` build.
      The `preview` profile has no iOS setup of its own yet, so an iPhone needs its device
      registered first (`eas device:create`), or test on TestFlight with a small rollout.

To publish a fix:

- [ ] If it calls a new or changed web route, deploy the web first.
- [ ] `pnpm --filter mobile update:publish --channel preview --message "Fix ..."`, then close and
      reopen the preview build twice (the first launch downloads, the second runs it).
- [ ] From `main`: `pnpm --filter mobile update:publish --channel production --message "Fix ..."
      --rollout 10`.
- [ ] Before raising the rollout, check all three, for iOS and Android each:
      - expo.dev → the project → Updates → this update: installs, and failed launches or crashes.
        An update that breaks at startup shows **only** here, since it never gets far enough to
        report to `/admin/errors`.
      - `/admin/errors` (source `mobile`; `updateId` in the details names the update).
      - A real phone running the update that starts, signs in and opens a game.
- [ ] Then raise it with `eas update:edit`. No installs yet is not a pass: wait for some.
- [ ] If `main` has moved to a newer app version, a fix for the installed one goes on a
      `release/<version>` branch cut from that release, since an update from `main` would reach
      nobody.

To undo one: `eas update:rollback` from `apps/mobile`, or `eas update:revert-update-rollout` while
it is still rolling out. Phones follow at their next launch and restart. This can't lose plays,
because an update only reaches builds with the same database schema.

When CI says the native project or schema changed: raise `version` in `apps/mobile/app.json` (a schema
change also needs its own new version and migration), run
`pnpm --filter mobile runtime:record`, commit both, and release it as a build, not an update.

## GitHub branch protection

- [ ] On `main`, require the status checks `checks`, `edge-functions` and `database`
      (`.github/workflows/ci.yml`) before merging.
- [ ] The `database` job pins the Supabase CLI to 2.84.2 (newer CLIs reject the `[inbucket]`
      section). Raise it only together with a `config.toml` that the new CLI accepts.

## Reading `/admin/errors` and the Jobs panel

Platform admins only. The admin index shows the error count for the last 24 hours.

- [ ] The table lists the newest 200 rows from the last 7 days; filter by source (`web`,
      `web_client`, `mobile`, `edge`, `db`) and area (`league.refresh`, `league.snapshot`,
      `finalize.snapshot`, `finalize.pitch-counts`, `finalize.failed`, `push.send`, `cron.rebuild`, `service.failed`,
      `admin.job-health`, `admin.status`, `scoring.record`, `sync.failed`, `config`, `render`, `edge.push`,
      `edge.practice-dispatch`, `edge.pitch-count`, `job.config`, `job.<job name>`). Pitch-count
      trigger call failures are counted in the Jobs panel (`job_runs`), not written to the error log. Expand a row for its details (ids and
      context; sanitized, no tokens or emails).
- [ ] Rows are kept 30 days (`prune-logs`, daily).
- [ ] Jobs panel (`admin_job_health()`): for the snapshot rebuild and the practice dispatch, the
      last run, its result (HTTP status, or the error) and the last success. A request with no
      response after 10 minutes is marked failed. For `pitch-count-calculator`: whether the
      `game_events_notify_pitch_count` trigger is on (see **Turning pitch counting on**) and its calls
      and failures in 24 hours.
- [ ] A `job.config` row means a Vault secret is missing. A `job.<name>` row is a failed run.
- [ ] If `rebuild-league-snapshots` shows "timed out" although Render's logs show the rebuild
      finished, the follow-up is to make the cron route answer 202 and run the rebuild in the
      background.

## Turning a job off

- [ ] `select cron.unschedule('<name>');` with `rebuild-league-snapshots`,
      `practice-notifications-dispatch`, `collect-job-runs`, `prune-logs` or `capture-database-status`.
- [ ] To bring it back, re-run its `cron.schedule` call from
      `supabase/migrations/20261114000001_background_jobs.sql`
      (`capture-database-status`: `20261231220000_admin_database_status.sql`).

## Raising the minimum app version

- [ ] Ship the new TestFlight build first and wait until it is available to testers.
- [ ] Then edit `MIN_SUPPORTED_MOBILE_VERSION` in `packages/shared/src/constants/app-version.ts`
      and deploy the web. Builds below it show a dismissible update banner on Home (never in the
      scorer); nothing is blocked.
- [ ] `MOBILE_APP_UPDATE_URL` (today `itms-beta://`, TestFlight) is the banner's link; change it
      there when the app moves to the App Store.
- [ ] Within `/api/m/v1`, responses only gain optional fields and requests only gain optional
      inputs. A breaking change needs a new route, or waits until the minimum is past every build
      that uses the old shape.

## CodeRabbit CLI

- [ ] If `~/.local/bin/coderabbit review` reports an authentication error, run
      `coderabbit auth login` and retry.
