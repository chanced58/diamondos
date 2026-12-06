# League Announcements and Sponsor Ads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** League admins on a league-management plan post announcements and sold sponsor ads (with photos, links and dates) that show, as a constant list/grid or a rotating slideshow, on the public league page and the mobile league home.

**Architecture:** Two new tables (`league_announcements`, `league_sponsor_ads`) plus two display columns on `leagues` and a public `league-media` bucket. Services in `lib/services/league-admin/` (admin + plan gate) back a new web admin page that is also embedded on the platform admin league page. `getLeagueHomeData` loads the current items; the web page and the mobile `/api/m/v1` league home (as new optional fields) render them at fixed spots decided by one shared helper.

**Tech Stack:** Supabase (Postgres, Storage, pgTAP), Next.js 14 App Router, zod in `@baseball/shared`, Expo React Native (NativeWind, React Query), jest.

**Spec:** `docs/superpowers/specs/2026-12-06-league-announcements-sponsor-ads-design.md`

## Global Constraints

- Plan gate: `hasFeature(await resolveLeagueTier(db, leagueId), Feature.LEAGUE_MANAGEMENT)`; without it writes answer `forbidden` "Announcements and sponsor ads need a plan with league management." and reads return nothing. Platform admins are held to it too.
- Admin gate: `authorizeLeagueStaff(db, actor, leagueId, { requireAdmin: true, allowPlatformAdmin: true, forbiddenMessage: 'Only league admins can manage announcements and sponsor ads.' })`.
- Limits: 20 announcements, 30 sponsor ads per league (ended ones count). Title 1–120, body ≤ 2000, sponsor name 1–80, link ≤ 2048 and http/https only.
- Photos: bucket `league-media`, public, 5 MB, `image/png`, `image/jpeg`, `image/webp` only (no SVG). Paths `<leagueId>/announcements/<uuid>.<ext>` and `<leagueId>/ads/<uuid>.<ext>`.
- Display values: `hidden` | `constant` | `slideshow`, default `constant`. Slideshow interval 6000 ms.
- Dates are date-only, entered in the admin's browser zone and stored as `timestamptz` plus `time_zone`. Start = start of that day; end = through the end of that day (stored as the next day's 00:00, exclusive).
- `/api/m/v1` responses only gain optional fields: `LEAGUE_HOME_SECTIONS` and the response's `sections` must not change.
- `/l/[slug]` is always Light. Mobile league home is themed: themed classes only, no raw hex (`no-raw-colors` tests on web and mobile). Light must stay pixel-identical for existing sections.
- Services follow `(db, actorUserId, input: unknown) → ServiceResult` (`lib/services/result.ts`), never throw for expected failures, log with league id and actor.
- Conventional Commits; commit after each task with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never apply the migration without asking the user which database (prod is the only environment); after an MCP `apply_migration`, reconcile `supabase_migrations.schema_migrations.version` to the file's timestamp.

## Review Focus

1. An ad whose end date is today keeps showing until midnight in the zone it was entered in, including on a daylight-saving change day; one that ended yesterday is gone. (Task 2 test.)
2. An installed older iPhone build keeps loading the league home: `sections` never carries a new id, and the new fields are optional. (Task 8 test.)
3. An admin editing from another time zone sees the dates as entered, and re-saving without touching them doesn't move them. (Task 2 round-trip test; Task 6 form uses stored zone.)
4. A save pointing `imagePath` at another league's (or the other kind's) folder, or a `javascript:` link, is refused. (Task 2 schema test, Task 4 service test.)
5. A slideshow with one item shows no controls and never rotates; a block with zero current items renders nothing (no empty heading). (Task 7 and Task 9 tests.)

---

### Task 1: Database migration, bucket and types

**Files:**
- Create: `supabase/migrations/20261212000000_league_announcements_sponsor_ads.sql`
- Create: `supabase/tests/database/league-promotions.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (add both tables and the two `leagues` columns to Row/Insert/Update)

**Interfaces:**
- Produces: tables `public.league_announcements(id, league_id, title, body, image_path, link_url, ends_at, time_zone, sort_order, created_by, created_at, updated_at)` and `public.league_sponsor_ads(id, league_id, sponsor_name, image_path, link_url, starts_at, ends_at, time_zone, sort_order, created_by, created_at, updated_at)`; `leagues.announcements_display`, `leagues.sponsor_ads_display`; bucket `league-media`.

- [ ] **Step 1: Write the pgTAP test** (style of `supabase/tests/database/playing-fields.test.sql` for users, a league and `SET LOCAL ROLE authenticated` with `request.jwt.claims`):
  - `has_table` for both tables; `col_default_is('public','leagues','announcements_display', 'constant'::text)` and the same for `sponsor_ads_display`.
  - `throws_ok` inserting `announcements_display = 'banner'` (check violation 23514).
  - `throws_ok` inserting an ad with `ends_at <= starts_at` (23514); `throws_ok` an announcement with a 121-char title (23514); `throws_ok` a `link_url` of `'javascript:alert(1)'` (23514).
  - As `authenticated` league admin: `is_empty('select * from public.league_announcements')` after the service-role insert of one row; `throws_ok` an insert into `league_sponsor_ads` (42501). Same `is_empty` as `anon`.
  - `ok(exists(select 1 from storage.buckets where id = 'league-media' and public and file_size_limit = 5242880 and not ('image/svg+xml' = any(allowed_mime_types))))`.
  - Updating a row bumps `updated_at` (set it to `now() - interval '1 day'` first with the trigger disabled, then update and compare).
  - Deleting the league cascades both tables.

- [ ] **Step 2: Run it to see it fail**

Run: `supabase test db` (or the CI `database` job). Without a local stack (see memory: no Docker), rely on CI for this task and continue.
Expected: FAIL — tables don't exist.

- [ ] **Step 3: Write the migration**
  - Both tables as in the spec, with checks: `char_length(title) between 1 and 120`, `char_length(body) <= 2000`, `char_length(sponsor_name) between 1 and 80`, `link_url is null or (char_length(link_url) <= 2048 and link_url ~* '^https?://')`, `ends_at is null or starts_at is null or ends_at > starts_at`, `time_zone <> ''`. `league_id ... references public.leagues(id) on delete cascade`, `created_by ... references auth.users(id) on delete set null`.
  - Index `(league_id, sort_order)` on each.
  - `updated_at` triggers using the existing `public.touch_league_snapshot_updated_at()`.
  - `alter table public.league_announcements enable row level security;` (same for ads) and no policies. `revoke all ... from anon, authenticated`.
  - `alter table public.leagues add column announcements_display text not null default 'constant' check (announcements_display in ('hidden','constant','slideshow'))`, same for `sponsor_ads_display`.
  - Bucket insert as in `20261208000000` (`league-media`, public, 5242880, `array['image/png','image/jpeg','image/webp']`, `on conflict (id) do nothing`). No storage policies.
  - Header comment: what the tables are, why no RLS policies (service-role loaders/services), apply before deploying the web.

- [ ] **Step 4: Update `packages/database/src/types/supabase.ts`** by hand to match (Row/Insert/Update and the `leagues` columns as `string`).

- [ ] **Step 5: Verify**

Run: `pnpm type-check` — Expected: PASS. `supabase test db` in CI — Expected: PASS.

- [ ] **Step 6: Commit** — `feat(league): add announcement and sponsor ad tables and media bucket`

---

### Task 2: Shared schemas and pure helpers

**Files:**
- Create: `packages/shared/src/validation/league-promotions.ts`
- Create: `packages/shared/src/utils/league-promotions.ts`
- Modify: `packages/shared/src/validation/index.ts`, `packages/shared/src/utils/index.ts` (export both)
- Modify: `packages/shared/src/validation/league-home.ts` (optional response fields)
- Test: `packages/shared/src/validation/__tests__/league-promotions.test.ts`, `packages/shared/src/utils/__tests__/league-promotions.test.ts`

**Interfaces:**
- Produces (validation):
  - `PROMOTION_DISPLAYS = ['hidden','constant','slideshow'] as const`, `type PromotionDisplay`; `PROMOTION_KINDS = ['announcements','sponsorAds'] as const`, `type PromotionKind`.
  - `MAX_LEAGUE_ANNOUNCEMENTS = 20`, `MAX_LEAGUE_SPONSOR_ADS = 30`, `SLIDESHOW_INTERVAL_MS = 6000`, `LEAGUE_MEDIA_MAX_BYTES = 5 * 1024 * 1024`, `LEAGUE_MEDIA_TYPES = ['image/png','image/jpeg','image/webp'] as const`.
  - `leaguePromotionsInputSchema` `{ leagueId: uuid }`.
  - `saveLeagueAnnouncementInputSchema` `{ leagueId: uuid; id?: uuid; title: string (trimmed 1–120); body: string (≤2000, default ''); imagePath: string | null; linkUrl: string | null; endsOn: 'YYYY-MM-DD' | null; timeZone: string (1–64) }`.
  - `saveLeagueSponsorAdInputSchema` `{ leagueId; id?; sponsorName (trimmed 1–80); imagePath: string (min 1); linkUrl: string | null; startsOn: date | null; endsOn: date | null; timeZone }`, refined `endsOn >= startsOn` when both set (message "The end date can't be before the start date.").
  - `leaguePromotionItemInputSchema` `{ leagueId; id }`; `moveLeaguePromotionInputSchema` `{ leagueId; id; direction: 'up' | 'down' }`; `setLeaguePromotionDisplayInputSchema` `{ leagueId; kind: PromotionKind; display: PromotionDisplay }`.
  - Link field: trimmed, empty string → null, `.url()`, max 2048, protocol `http:`/`https:` only (message "Links must start with http:// or https://.").
- Produces (utils):
  - `promotionWindow(input: { startsOn: string | null; endsOn: string | null; timeZone: string }): { startsAt: string | null; endsAt: string | null }` — `zonedDateTimeToUtc(startsOn,'00:00',tz)`; end = `zonedDateTimeToUtc(dayAfter(endsOn),'00:00',tz)`.
  - `promotionDatesForForm(input: { startsAt: string | null; endsAt: string | null; timeZone: string }): { startsOn: string | null; endsOn: string | null }` — inverse, via `utcToZonedDateTime`; end = local date of `endsAt − 1 ms`.
  - `isPromotionCurrent(item: { startsAt: string | null; endsAt: string | null }, now: Date): boolean` — `(startsAt null or startsAt <= now) and (endsAt null or endsAt > now)`.
  - `promotionStatus(item, now): 'showing' | 'scheduled' | 'ended'`.
  - `nextSlideIndex(current: number, count: number, step: 1 | -1): number` — wraps; returns 0 when `count <= 1`.
  - `withPromotionBlocks(sectionIds: readonly string[]): string[]` — inserts `'announcements'` after `'hero'` (at index 0 without a hero) and `'sponsors'` after `'standings'` (else right after `'announcements'`).
- Produces (wire, `league-home.ts`): `leagueHomeAnnouncementSchema` `{ id, title, body, imageUrl: string | null, linkUrl: string | null }`; `leagueHomeSponsorAdSchema` `{ id, sponsorName, imageUrl: string, linkUrl: string | null }`; response gains `announcements?: { display: 'constant' | 'slideshow'; items: LeagueHomeAnnouncement[] }` and `sponsorAds?: { display: 'constant' | 'slideshow'; items: LeagueHomeSponsorAd[] }` with exported types `LeagueHomeAnnouncement`, `LeagueHomeSponsorAd`, `LeagueHomePromotionBlock<T>`.

- [ ] **Step 1: Write the failing tests**

```ts
it('should end an ad at midnight after its end date in the zone it was entered in', () => {
  expect(promotionWindow({ startsOn: '2027-03-14', endsOn: '2027-03-14', timeZone: 'America/New_York' }))
    .toEqual({ startsAt: '2027-03-14T05:00:00.000Z', endsAt: '2027-03-15T04:00:00.000Z' }); // DST starts 3/14
});
it('should give back the dates as entered whatever zone the editor is in', () => {
  const w = promotionWindow({ startsOn: '2027-04-01', endsOn: '2027-06-30', timeZone: 'America/Los_Angeles' });
  expect(promotionDatesForForm({ ...w, timeZone: 'America/Los_Angeles' })).toEqual({ startsOn: '2027-04-01', endsOn: '2027-06-30' });
});
it('should treat the end instant as no longer current', () => {
  expect(isPromotionCurrent({ startsAt: null, endsAt: '2027-01-02T00:00:00.000Z' }, new Date('2027-01-02T00:00:00.000Z'))).toBe(false);
  expect(isPromotionCurrent({ startsAt: null, endsAt: '2027-01-02T00:00:00.000Z' }, new Date('2027-01-01T23:59:59.999Z'))).toBe(true);
});
it('should label scheduled, showing and ended', () => { /* three cases with promotionStatus */ });
it('should wrap the slideshow both ways and stay put with one slide', () => {
  expect(nextSlideIndex(2, 3, 1)).toBe(0); expect(nextSlideIndex(0, 3, -1)).toBe(2); expect(nextSlideIndex(0, 1, 1)).toBe(0);
});
it('should place announcements after the hero and sponsors after the standings', () => {
  expect(withPromotionBlocks(['hero','standings','leaders'])).toEqual(['hero','announcements','standings','sponsors','leaders']);
  expect(withPromotionBlocks(['leaders','recent'])).toEqual(['announcements','sponsors','leaders','recent']);
  expect(withPromotionBlocks(['hero','leaders'])).toEqual(['hero','announcements','sponsors','leaders']);
});
```

Schema tests: rejects `javascript:alert(1)` and `ftp://x` links; accepts `''` as null; rejects a 121-char title and an 81-char sponsor name; rejects an ad ending before it starts, accepts same-day start and end; rejects `display: 'banner'`.

- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- league-promotions` — Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the two files and the `league-home.ts` additions per the Interfaces block.
- [ ] **Step 4: Run** the same command — Expected: PASS. Then `pnpm --filter @baseball/shared type-check` — PASS.
- [ ] **Step 5: Commit** — `feat(shared): schemas and helpers for league announcements and sponsor ads`

---

### Task 3: Plan gate and league home loader

**Files:**
- Create: `apps/web/src/lib/league-home/promotions.ts`
- Modify: `apps/web/src/lib/league-home/load.ts` (league select gains `announcements_display, sponsor_ads_display`; `LeagueHomeData` ok-branch gains `announcements`, `sponsorAds`)
- Test: `apps/web/src/lib/league-home/__tests__/promotions.test.ts`; update fixtures in `load.test.ts` / `load-scheduled.test.ts` if their league row mocks need the new columns

**Interfaces:**
- Consumes: Task 2 `isPromotionCurrent`, types `LeagueHomeAnnouncement`, `LeagueHomeSponsorAd`, `LeagueHomePromotionBlock`.
- Produces:
  - `LEAGUE_MEDIA_BUCKET = 'league-media'`
  - `leaguePromotionsAllowed(db: SupabaseClient, leagueId: string): Promise<boolean>`
  - `leagueMediaPublicUrl(db: SupabaseClient, path: string): string`
  - `loadLeaguePromotions(db, league: { id: string; announcements_display: string; sponsor_ads_display: string }, now: Date): Promise<{ announcements: LeagueHomePromotionBlock<LeagueHomeAnnouncement> | null; sponsorAds: LeagueHomePromotionBlock<LeagueHomeSponsorAd> | null }>`
  - `LeagueHomeData` ok-branch: `announcements: LeagueHomePromotionBlock<LeagueHomeAnnouncement> | null; sponsorAds: LeagueHomePromotionBlock<LeagueHomeSponsorAd> | null`.

- [ ] **Step 1: Write the failing tests** (fake db like `league-minors.test.ts`; mock `@/lib/league-tier` `resolveLeagueTier`):
  - `'should return only current items in sort order with public image urls'` — rows ended, scheduled and current; expects the current ones, `imageUrl` from `getPublicUrl`.
  - `'should return null for a hidden display without querying its table'`.
  - `'should return null for a block with no current items'`.
  - `'should return nothing when the league plan lacks league management'` — tier `starter` → both null, no item queries.
  - `'should return nothing and report the error when a read fails'` — expects `reportError('league.promotions', …, { … })` called and both null (page still renders).
- [ ] **Step 2: Run** `pnpm --filter web test -- league-home/__tests__/promotions` — FAIL.
- [ ] **Step 3: Implement** `promotions.ts`; call `loadLeaguePromotions(db, league, new Date())` in `getLeagueHomeData` alongside its other reads and add the two fields to the return.
- [ ] **Step 4: Run** `pnpm --filter web test -- league-home` — Expected: PASS (all league-home tests).
- [ ] **Step 5: Commit** — `feat(league): load current announcements and sponsor ads for the league home`

---

### Task 4: Admin services

**Files:**
- Create: `apps/web/src/lib/services/league-admin/league-promotions.ts`
- Create: `apps/web/src/lib/services/league-admin/league-announcements.ts`
- Create: `apps/web/src/lib/services/league-admin/league-sponsor-ads.ts`
- Test: `apps/web/src/lib/services/league-admin/__tests__/league-promotions.test.ts`, `league-announcements.test.ts`, `league-sponsor-ads.test.ts`

**Interfaces:**
- Consumes: Task 2 schemas, constants, `promotionWindow`; Task 3 `leaguePromotionsAllowed`, `leagueMediaPublicUrl`, `LEAGUE_MEDIA_BUCKET`; `authorizeLeagueStaff`.
- Produces (`league-promotions.ts`):
  - `authorizePromotionWrite(db, actorUserId, leagueId): Promise<ServiceResult<LeagueStaffAccess>>` — admin gate, then plan gate.
  - `ownsMediaPath(leagueId: string, kind: PromotionKind, path: string): boolean` — `path` starts with `` `${leagueId}/${kind === 'announcements' ? 'announcements' : 'ads'}/` ``, contains no `..`, one file segment.
  - `removeLeagueMedia(db, paths: string[], context: { leagueId: string; actorUserId: string }): Promise<void>` — storage remove; failure → `reportError('league.promotions', …)`, never throws.
  - `interface AdminAnnouncement { id; title; body; imagePath: string | null; imageUrl: string | null; linkUrl: string | null; endsAt: string | null; timeZone: string; sortOrder: number }`
  - `interface AdminSponsorAd { id; sponsorName; imagePath: string; imageUrl: string; linkUrl: string | null; startsAt: string | null; endsAt: string | null; timeZone: string; sortOrder: number }`
  - `interface LeaguePromotionsAdminView { allowed: boolean; announcementsDisplay: PromotionDisplay; sponsorAdsDisplay: PromotionDisplay; announcements: AdminAnnouncement[]; sponsorAds: AdminSponsorAd[] }`
  - `listLeaguePromotions(db, actorUserId, input: unknown): Promise<ServiceResult<LeaguePromotionsAdminView>>` — admin gate only (so a lapsed plan still lists, read-only, with `allowed: false`).
  - `setLeaguePromotionDisplay(db, actorUserId, input: unknown): Promise<ServiceResult<{ kind: PromotionKind; display: PromotionDisplay }>>`
- Produces (`league-announcements.ts`): `saveLeagueAnnouncement(db, actor, input) → ServiceResult<{ id: string }>`, `deleteLeagueAnnouncement(db, actor, input) → ServiceResult<{ id: string }>`, `moveLeagueAnnouncement(db, actor, input) → ServiceResult<{ id: string }>`.
- Produces (`league-sponsor-ads.ts`): `saveLeagueSponsorAd`, `deleteLeagueSponsorAd`, `moveLeagueSponsorAd`, same shapes.

Rules: create puts the item last (`max(sort_order) + 1`) and refuses at the limit with `conflict` "A league can have at most 20 announcements. Delete one first." / "…30 sponsor ads…"; update or delete of an id not in this league → `not_found`; `imagePath` failing `ownsMediaPath` → `invalid` "That photo doesn't belong to this league."; after a successful update that changed the photo, or a delete, `removeLeagueMedia` the old path; move swaps with the neighbor by rewriting `sort_order` as list index for the whole list (no-op `ok` at either end); `created_by` = actor on create; `time_zone` from input; dates through `promotionWindow`. Every DB error → log `[league-promotions] <fn> failed league=… actor=…` and `failed`.

- [ ] **Step 1: Write the failing tests** (fake db pattern of `league-minors.test.ts`, mock `@/lib/league-tier`):
  - promotions: `'should refuse a league manager'`, `'should let a platform admin save'`, `'should refuse a platform admin when the league plan lacks league management'` (forbidden, plan message), `'should list read-only with allowed false when the plan lapsed'`, `'should save the display choice for one kind only'` (update payload `{ sponsor_ads_display: 'slideshow' }`), `ownsMediaPath` cases (own folder ok; other league, other kind, `../` refused).
  - announcements: `'should create last in order with the end of the end date in the entry zone'` (asserts insert `ends_at` and `sort_order`), `'should refuse a 21st announcement'`, `'should refuse a photo from another league'`, `'should remove the old photo after replacing it'`, `'should remove the photo when deleting'`, `'should still succeed and report when removing the photo fails'`, `'should answer not found for another league's announcement'`, `'should move an announcement up by renumbering the list'`.
  - sponsor ads: create with start and end, 31st refused, photo required, delete removes photo.
- [ ] **Step 2: Run** `pnpm --filter web test -- services/league-admin/__tests__/league-` — FAIL.
- [ ] **Step 3: Implement** the three files.
- [ ] **Step 4: Run** the same — PASS.
- [ ] **Step 5: Commit** — `feat(league-admin): services for announcements and sponsor ads`

---

### Task 5: Photo upload route

**Files:**
- Create: `apps/web/src/app/api/league/media/route.ts`
- Test: `apps/web/src/app/api/league/media/__tests__/route.test.ts`

**Interfaces:**
- Consumes: Task 4 `authorizePromotionWrite`; Task 3 `LEAGUE_MEDIA_BUCKET`, `leagueMediaPublicUrl`; Task 2 `LEAGUE_MEDIA_TYPES`, `LEAGUE_MEDIA_MAX_BYTES`, `PROMOTION_KINDS`.
- Produces: `POST /api/league/media` multipart `file`, `leagueId`, `kind` (`announcements` | `sponsorAds`) → 200 `{ path: string; publicUrl: string }`; errors `{ error }` with 400 (missing/invalid field, type, size: "Use a PNG, JPEG or WebP photo." / "Photos can be at most 5 MB."), 401, 403/404 from the service result, 500.

Path: `` `${leagueId}/${kind === 'announcements' ? 'announcements' : 'ads'}/${crypto.randomUUID()}.${ext}` `` with `ext` from the MIME type (`png`, `jpg`, `webp`), never from the file name; upload with `upsert: false`.

- [ ] **Step 1: Write the failing tests** (mock `@/lib/supabase/server` and `@supabase/supabase-js` as other route tests do): `'should upload an admin's photo under the league's folder for its kind'` (asserts path regex `^<leagueId>/ads/[0-9a-f-]{36}\.webp$`), `'should refuse an SVG'`, `'should refuse a file over 5 MB'`, `'should refuse a signed-out caller'`, `'should refuse when the plan lacks league management'`.
- [ ] **Step 2: Run** `pnpm --filter web test -- api/league/media` — FAIL.
- [ ] **Step 3: Implement** the route.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `feat(league-admin): photo upload for announcements and sponsor ads`

---

### Task 6: Admin page and manager UI

**Files:**
- Create: `apps/web/src/app/(app)/league/admin/announcements/page.tsx`
- Create: `apps/web/src/app/(app)/league/admin/announcements/actions.ts`
- Create: `apps/web/src/app/(app)/league/admin/announcements/LeaguePromotionsManager.tsx`
- Create: `apps/web/src/app/(app)/league/admin/announcements/AnnouncementForm.tsx`, `SponsorAdForm.tsx`, `PromotionPhotoInput.tsx`, `DisplayChoice.tsx`
- Modify: `apps/web/src/app/(app)/league/admin/page.tsx` (link "Announcements & sponsors →" to `/league/admin/announcements?leagueId=…` in the Home Page section, admins only)
- Modify: `apps/web/src/app/(app)/admin/organizations/[organizationId]/leagues/[leagueId]/page.tsx` (section "Announcements & sponsors" rendering the manager from `listLeaguePromotions`)
- Modify: `apps/web/src/lib/league-admin/league-switch-destination.ts` (add `/league/admin/announcements` to `LIST_PAGES`)
- Test: `apps/web/src/app/(app)/league/admin/announcements/__tests__/LeaguePromotionsManager.test.tsx`; extend `league-switch-destination` test

**Interfaces:**
- Consumes: Task 4 services and `LeaguePromotionsAdminView`, `AdminAnnouncement`, `AdminSponsorAd`; Task 5 route; Task 2 `promotionStatus`, `promotionDatesForForm`.
- Produces: `actions.ts` (`'use server'`, each returns `Promise<string | null>` — the error message or null, via the `run` helper pattern of `league/admin/actions.ts`, revalidating `/league/admin/announcements` and `/admin/organizations`, layout): `saveLeagueAnnouncementAction(input)`, `deleteLeagueAnnouncementAction(leagueId, id)`, `moveLeagueAnnouncementAction(leagueId, id, direction)`, `saveLeagueSponsorAdAction(input)`, `deleteLeagueSponsorAdAction(leagueId, id)`, `moveLeagueSponsorAdAction(leagueId, id, direction)`, `setLeaguePromotionDisplayAction(leagueId, kind, display)`.
- Produces: `LeaguePromotionsManager({ leagueId: string; initial: LeaguePromotionsAdminView }): JSX.Element`.

Behavior: page resolves the league with `resolveAdminLeague` (as `fields/page.tsx`), redirects to `/league/admin?leagueId=…` on `forbidden`/`not_found`. Manager: two panels "Announcements" and "Sponsor ads"; each with `DisplayChoice` (Hidden / Constant / Slideshow, saves on change); items with status badge from `promotionStatus` (Showing / Scheduled / Ended), ▲▼, Edit, Delete (`window.confirm`); Add button opens the form. Forms prefill dates with `promotionDatesForForm` in the item's stored `timeZone`; on save send `timeZone` = stored zone when no date changed, else `Intl.DateTimeFormat().resolvedOptions().timeZone`. Photo input uploads on pick and shows the image `object-contain` in a fixed 3:2 box. When `allowed` is false: a note "Your league's plan doesn't include announcements and sponsor ads, so they're hidden from the league page." and every control disabled. Themed classes only.

- [ ] **Step 1: Write the failing tests** (React Testing Library; mock `./actions` and `fetch`):
  - `'should show each item's status'`, `'should save the display choice when changed'`, `'should keep the entered zone when dates are untouched'` (edit an ad stored in `America/Los_Angeles` with jest's zone set elsewhere; the action receives `timeZone: 'America/Los_Angeles'` and the same dates), `'should disable everything and explain when the plan lapsed'`, `'should show the action's error message'`.
  - switch destination: `/league/admin/announcements` keeps its path with the new `leagueId`.
- [ ] **Step 2: Run** `pnpm --filter web test -- announcements league-switch-destination` — FAIL.
- [ ] **Step 3: Implement** the files and the two page modifications.
- [ ] **Step 4: Run** the same, then `pnpm --filter web test -- no-raw-colors themed-paths` — PASS.
- [ ] **Step 5: Commit** — `feat(league-admin): manage announcements and sponsor ads`

---

### Task 7: Public league page blocks

**Files:**
- Create: `apps/web/src/app/l/[slug]/_components/PromoSlideshow.tsx` (client)
- Create: `apps/web/src/app/l/[slug]/_components/Announcements.tsx`, `Sponsors.tsx`
- Modify: `apps/web/src/app/l/[slug]/page.tsx` (render ids from `withPromotionBlocks(enabled ids)`; `sectionNode` cases `'announcements'` and `'sponsors'`; keep `notStartedNoteAfter` on the original section list)
- Test: `apps/web/src/app/l/[slug]/_components/__tests__/PromoSlideshow.test.tsx`, `Announcements.test.tsx`, `Sponsors.test.tsx`

**Interfaces:**
- Consumes: Task 3 `LeagueHomeData.announcements` / `.sponsorAds`; Task 2 `withPromotionBlocks`, `nextSlideIndex`, `SLIDESHOW_INTERVAL_MS`.
- Produces: `PromoSlideshow({ label: string; slides: ReactNode[] })`, `Announcements({ block: LeagueHomePromotionBlock<LeagueHomeAnnouncement> | null })`, `Sponsors({ block: LeagueHomePromotionBlock<LeagueHomeSponsorAd> | null })` — both return `null` for a null block or no items.

Rendering: announcements constant = stacked cards (photo beside the text from `md:`, above it below; title; body with `whitespace-pre-line`; "Learn more →" when a link). Sponsors: heading "Our sponsors"; constant = grid `grid-cols-2 md:grid-cols-4`; tile = 3:2 box, white background, `NextImage unoptimized` with `object-contain`, `alt` = sponsor name, name under it; tile is an `<a target="_blank" rel="sponsored noopener noreferrer">` when linked. Slideshow = all slides in one CSS grid cell (`[grid-area:1/1]`), non-active ones `invisible` and `aria-hidden`, so height = tallest slide; Previous/Next buttons and dots (`aria-label="Show slide N of M"`); advances every `SLIDESHOW_INTERVAL_MS`; pauses on `mouseenter`/`focusin` until `mouseleave`/`focusout`; no timer when `matchMedia('(prefers-reduced-motion: reduce)').matches`; one slide → no controls, no timer. Container `role="region"`, `aria-roledescription="carousel"`, `aria-label={label}`.

- [ ] **Step 1: Write the failing tests** (jest fake timers; stub `matchMedia`):
  - `'should advance every six seconds and wrap'`, `'should pause while hovered'`, `'should not rotate when the visitor prefers reduced motion'` (buttons still move it), `'should show one slide without controls or a timer'`.
  - `'should render nothing without current items'` (both components); `'should link a sponsor in a new tab as sponsored'`; `'should keep an announcement's line breaks and show Learn more only with a link'`.
- [ ] **Step 2: Run** `pnpm --filter web test -- l/\\[slug\\]/_components` — FAIL.
- [ ] **Step 3: Implement** the components and the page change.
- [ ] **Step 4: Run** the same plus `pnpm --filter web test -- no-raw-colors` — PASS.
- [ ] **Step 5: Commit** — `feat(league): show announcements and sponsor ads on the league page`

---

### Task 8: Mobile league home response

**Files:**
- Modify: `apps/web/src/lib/services/league-home/load-league-home.ts` (add `announcements`, `sponsorAds` when non-null; leave `sections` as is)
- Test: `apps/web/src/lib/services/league-home/__tests__/league-home.test.ts`

**Interfaces:**
- Consumes: Task 3 data fields; Task 2 response schema.
- Produces: `LeagueHomeResponse.announcements?` / `.sponsorAds?`, omitted (not `null`) when the loader gives null.

- [ ] **Step 1: Write the failing tests:** `'should include current announcements and sponsor ads'` (parses with `leagueHomeResponseSchema`); `'should omit the fields when the league shows none'` (`not.toHaveProperty('announcements')`); `'should never add the new blocks to sections'` (`sections` ⊆ `LEAGUE_HOME_SECTIONS`).
- [ ] **Step 2: Run** `pnpm --filter web test -- services/league-home` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `feat(mobile-api): announcements and sponsor ads on the league home response`

---

### Task 9: Mobile league home blocks

**Files:**
- Create: `apps/mobile/src/features/league/promotions/PromoCarousel.tsx`, `AnnouncementsBlock.tsx`, `SponsorsBlock.tsx`
- Modify: `apps/mobile/app/(tabs)/more/league/home.tsx` (map `withPromotionBlocks(home.sections)`; cases `'announcements'` and `'sponsors'`)
- Test: `apps/mobile/src/features/league/promotions/__tests__/PromoCarousel.test.tsx`; extend `apps/mobile/app/(tabs)/more/league/__tests__/home-and-team.test.tsx`

**Interfaces:**
- Consumes: Task 2 types, `withPromotionBlocks`, `nextSlideIndex`, `SLIDESHOW_INTERVAL_MS`; `ThemeScope` (`apps/mobile/src/theme/ThemeScope.tsx`).
- Produces: `PromoCarousel({ label: string; count: number; renderItem: (index: number) => ReactElement })`, `AnnouncementsBlock({ block?: LeagueHomePromotionBlock<LeagueHomeAnnouncement> })`, `SponsorsBlock({ block?: LeagueHomePromotionBlock<LeagueHomeSponsorAd> })` — null when absent or empty.

Rendering: carousel = horizontal paging `FlatList` sized by `onLayout` width, auto-advances (`scrollToIndex`) every `SLIDESHOW_INTERVAL_MS`, pauses on `onTouchStart` until `onTouchEnd` / `onMomentumScrollEnd`, no timer when `AccessibilityInfo.isReduceMotionEnabled()` (and its `reduceMotionChanged` listener) says so, page dots; one item → plain view, no timer. Sponsor constant = 2-column grid. Each sponsor tile frame and announcement photo frame wrapped in `<ThemeScope theme="light" statusBar={false}>` with `bg-white` inside; `Image resizeMode="contain"`; taps call `Linking.openURL(linkUrl)` (catch and ignore a failed open). Themed classes elsewhere.

- [ ] **Step 1: Write the failing tests:**
  - carousel: `'should advance after six seconds'`, `'should not auto-advance with reduce motion on'`, `'should show one item without dots'`.
  - home: `'should show announcements right after the hero and sponsors right after the standings'` (order of testIDs); `'should render as before when the response has no announcements or sponsor ads'`; `'should open a sponsor's link when tapped'`.
- [ ] **Step 2: Run** `pnpm --filter mobile test -- promotions home-and-team` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same plus `pnpm --filter mobile test -- no-raw-colors` — PASS.
- [ ] **Step 5: Commit** — `feat(mobile): show league announcements and sponsor ads on the league home`

---

### Task 10: Docs, full checks, review

**Files:**
- Modify: `CLAUDE.md` — glossary rows **LeagueAnnouncement** and **SponsorAd** (tables, display columns, plan and admin gates, placement rule, `league-media` bucket, services and page paths, optional mobile fields); Database bullet: "Migration `20261212000000` … apply before deploying the web code that reads it"; add `league-media` beside the other buckets where they're mentioned; add `league.promotions` to the **ErrorLog** area list.

- [ ] **Step 1: Update CLAUDE.md.**
- [ ] **Step 2: Run** `pnpm test`, `pnpm type-check`, `pnpm lint` — Expected: all PASS.
- [ ] **Step 3: Run** `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`; fix real findings, commit each fix.
- [ ] **Step 4: Commit** — `docs: league announcements and sponsor ads`
- [ ] **Step 5: Ask the user** which database to apply `20261212000000` to before any merge (merge to main auto-deploys); after applying via MCP, reconcile `schema_migrations.version` to `20261212000000`.
