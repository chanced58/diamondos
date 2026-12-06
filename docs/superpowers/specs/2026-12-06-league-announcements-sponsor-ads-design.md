# League announcements and sponsor ads — design

Date: 2026-12-06
Status: draft for approval

## Intent

Leagues sell sponsor spots to local businesses to raise money, and they need a place to post league news (registration, tournaments, rainouts). League admins get two new things to manage — **announcements** and **sponsor ads** — that show on the public league page (`/l/[slug]`) and on the mobile league home. For each of the two, the admin picks how it shows: **constant** (every item at once) or **slideshow** (one at a time, rotating).

Because the ad spots are sold, an ad has to link to the sponsor, run only for the term that was paid for, and be shown whole (a sponsor's logo is never cropped).

## Goals

- League admins (and platform admins) create, edit, reorder and delete announcements and sponsor ads, with real photo uploads.
- **Announcement:** title, message text, optional photo, optional "Learn more" link, optional end date. Shown until its end date, or until an admin deletes it.
- **Sponsor ad:** sponsor name, photo (required), optional link to the sponsor's site, optional start and end dates. Shown only between its dates.
- One display setting per kind: announcements **constant** = a list of every current announcement; ads **constant** = a grid of every current ad. **Slideshow** = one at a time, advancing every 6 seconds.
- Shown on the public league page and the mobile league home.
- A paid feature: only leagues whose plan includes league management (`Feature.LEAGUE_MANAGEMENT`) can use it, and everything is hidden as soon as the league loses that plan.

## Non-goals

- Not on the coach dashboard (web `/dashboard` league view or mobile Home).
- No impression or click counting for sponsors (a likely follow-up once sponsors ask for it).
- No editing on mobile; the phone only displays.
- No connection to the league announcement channels in Messages (those are internal to staff and coaches).
- No rich text or HTML in announcements: plain text, line breaks kept.
- No billing or payment for sponsor spots inside the app.

## Anti-goals (would make it a failure even if it works)

- An older iPhone build breaking on the league home. The mobile response's `sections` is parsed with `z.enum(LEAGUE_HOME_SECTIONS)`, and `apiClient` rejects a response that doesn't match, so new section ids on that field would break every installed app (see **AppVersionWarning** compatibility rule).
- An expired ad still showing after the sponsor's term ended, or a scheduled ad showing early.
- A sponsor logo cropped or stretched.
- A slideshow that can't be paused, or that moves for visitors whose device asks for reduced motion.
- Two admins editing at once silently losing each other's items.

## Constraints

- `/l/[slug]` always renders Light; the mobile league home is themed (Light/Dark/Dugout): themed classes only, no raw hex (both `no-raw-colors` tests).
- Light must stay pixel-identical for existing sections (no changes to them).
- `/api/m/v1` responses only gain **optional** fields.
- League admin authorization: `authorizeLeagueStaff(db, actor, leagueId, { requireAdmin: true, allowPlatformAdmin: true })`, as `league-managed-teams.ts` does. RLS lets any staff update the `leagues` row, so the service enforces admin.
- Migrations: apply to prod before merging (merge auto-deploys to Render); regenerate `packages/database/src/types/supabase.ts`.
- Services follow **MobileApiLayer**: `(db, actorUserId, input: unknown) → ServiceResult`, input validated with zod schemas in `packages/shared/src/validation/`.

## Approaches considered

1. **Own records + photo storage (chosen).** Two new tables, one row per announcement and per ad, a new public storage bucket for photos, and two display-mode columns on `leagues`. Each item has its own dates and is edited on its own, so concurrent admins don't clobber each other, and photos can be removed when their item goes.
2. **Inside `leagues.home_theme`.** Fastest, but every Home page settings save rewrites the whole list (concurrent saves lose items), and replaced photos are never cleaned up.
3. **Reuse the league announcement channels.** Those channels are staff/coach-internal, so internal posts would leak publicly, and ads would still need storage.

The user picked approach 1.

## Design

### Data (migration `20261212000000_league_announcements_sponsor_ads.sql`)

`league_announcements`
- `id uuid pk default gen_random_uuid()`
- `league_id uuid not null references leagues on delete cascade`
- `title text not null` (1–120 chars)
- `body text not null default ''` (≤ 2000 chars)
- `image_path text null` (object path in the bucket)
- `link_url text null` (http/https only, ≤ 2048)
- `ends_at timestamptz null`
- `sort_order int not null default 0`
- `created_by uuid null references auth.users on delete set null`, `created_at`, `updated_at` (trigger-maintained)

`league_sponsor_ads`
- `id`, `league_id` as above
- `sponsor_name text not null` (1–80 chars; used as the image's alt text)
- `image_path text not null`
- `link_url text null` (http/https only)
- `starts_at timestamptz null`, `ends_at timestamptz null`, check `ends_at > starts_at` when both set
- `sort_order`, `created_by`, `created_at`, `updated_at`

`leagues` gains `announcements_display text not null default 'constant' check in ('hidden','constant','slideshow')` and `sponsor_ads_display` (same). `hidden` turns the section off, so showing, hiding and the display mode are one setting on the new admin page, and the Home page settings form and its route don't change (`ALL_SECTIONS` stays as it is). Separate columns rather than keys in `home_theme`, so the Home page settings form (which rewrites `home_theme` whole) can't reset them.

Both item tables also carry `time_zone text not null`, the IANA zone the item's dates were entered in (see Dates).

RLS enabled on both tables with **no** policies for `anon` / `authenticated`: every read goes through the service-role loaders that already apply the league's visibility, and every write goes through the services. Index on `(league_id, sort_order)`.

Limits (enforced in the services): at most 20 announcements and 30 ads per league, counting ended ones (so admins clean up).

**Storage:** new public bucket `league-media` (5 MB, `image/png`, `image/jpeg`, `image/webp`; no SVG, since admin-uploaded SVG can carry script). Paths `<leagueId>/announcements/<uuid>.<ext>` and `<leagueId>/ads/<uuid>.<ext>` (a fresh name per upload, so caches never serve a stale photo). No signed-in write policies; the service role writes after the admin check, as `league-logos` does. Deleting an item or replacing its photo removes the old object (a failed removal is reported with `reportError`, not surfaced as a save failure).

### Dates

The admin form takes dates, not times. An end date means "through the end of that day"; a start date means "from the start of that day", both in the admin's browser time zone (sent as a hidden `browserTimeZone`, as **GameTimeZone** does, and converted with `zonedDateTimeToUtc`). Stored as `timestamptz`, together with that zone in `time_zone`. The edit form and the status labels show the dates in the item's stored zone, so editing from another zone never moves a sponsor's term by a day; a save that changes a date re-stamps the zone with the editor's browser zone.

An item is **current** when `(starts_at is null or starts_at <= now) and (ends_at is null or ends_at > now)`; one pure helper `isPromotionCurrent(item, now)` in `@baseball/shared` decides this for the loader and the admin status labels. The admin list labels each item **Showing**, **Scheduled** or **Ended**. Ended items stay until deleted (so a renewing sponsor is just new dates).

### Plan gate

The feature needs `Feature.LEAGUE_MANAGEMENT` on the league's applied plan (`resolveLeagueTier`, the higher of the league's own plan and its organization's, then `hasFeature`).

- **Writes:** every save, delete, reorder, display change and the photo upload route refuse (`forbidden`, "Announcements and sponsor ads need a plan with league management.") when the league lacks it. Platform admins are held to the same rule, since the point is what the league pays for; they change the plan on the same page if needed.
- **Reads:** the league home loader and the mobile response return no announcements and no ads when the league lacks it. Nothing is deleted, so items come back as they were (subject to their dates) if the plan is restored.
- **Admin page:** without the plan, it shows the items read-only under a note that the plan has lapsed (or isn't included) and they're hidden from the league page.

One helper, `leaguePromotionsAllowed(db, leagueId)` in `lib/league-home/promotions.ts`, is used by the services, the upload route and the loader.

### Services and routes (web)

`apps/web/src/lib/services/league-admin/league-announcements.ts` and `league-sponsor-ads.ts`:
`listLeagueAnnouncements`, `saveLeagueAnnouncement` (create or update by optional `id`), `deleteLeagueAnnouncement`, `moveLeagueAnnouncement` (up/down, renumbers `sort_order`); the same four for ads; `setLeaguePromotionDisplay` (`{ leagueId, kind: 'announcements' | 'sponsorAds', display: 'hidden' | 'constant' | 'slideshow' }`). Zod schemas in `packages/shared/src/validation/league-promotions.ts`.

Photo upload: `POST /api/league/media` (multipart: `file`, `leagueId`, `kind`), admin-checked like `/api/league/logo`, returns `{ path, publicUrl }`; the save then sends `imagePath`. The save service checks the path starts with `<leagueId>/<kind>/` so one league can't point at another's photo. An uploaded photo that's never saved is an orphan; acceptable for v1 (small, admin-only).

### Admin UI (web)

New page `(app)/league/admin/announcements` ("Announcements & sponsors"), linked from `/league/admin` next to Home Page. Its client component `LeaguePromotionsManager` (props: `leagueId`) is also rendered on the platform admin league page, as `LeagueSeasonCard` is, so platform admins can manage them. Two panels:

- **Announcements:** Hidden / Constant / Slideshow choice (saves immediately); list with status label, ▲▼ reorder, Edit, Delete (confirm); Add form with title, message, photo, link, end date.
- **Sponsor ads:** same shape; form with sponsor name, photo (required), link, start date, end date, and a preview of the photo shown whole.

Page reached through `resolveAdminLeague` / `pickAdminSeat` with `?leagueId=` like the other admin pages. `/league` is already in `THEMED_PATH_PREFIXES`.

### Public league page (`/l/[slug]`)

The two blocks are placed by rule, the same on web and mobile: announcements right after the hero (at the top when the hero is off); sponsors right after the standings (after announcements when the standings are off). A block whose display is `hidden`, or with no current items, renders nothing. The page's existing sections and their order don't change.

`getLeagueHomeData` adds `announcements: { display, items } | null` and `sponsorAds: { display, items } | null` (null when hidden, empty or not on the plan; current items only, in `sort_order`, with public image URLs), loaded by `loadLeaguePromotions(db, leagueId, now)` in `lib/league-home/promotions.ts`.

- **Announcements constant:** a stack of cards: photo (if any) beside the text on desktop, above it on phones; title; body with line breaks; "Learn more →" link.
- **Sponsors constant:** heading "Our sponsors"; grid 2 columns on phones, 3–4 on desktop; each tile a fixed-ratio box with the photo `object-contain` on white, the sponsor's name under it; the tile links to `link_url` (`target="_blank" rel="sponsored noopener noreferrer"`).
- **Slideshow (both):** client component `PromoSlideshow` — one item at a time, advances every 6 s, wraps around; prev/next buttons and dots; pauses while hovered or focused; no auto-advance under `prefers-reduced-motion` (buttons still work); fixed height taken from the tallest slide so the page doesn't jump. A single item shows without controls.

### Mobile league home

`leagueHomeResponseSchema` gains **optional** `announcements` and `sponsorAds` (same shapes as the web, with `imageUrl`, `display` limited to `constant` / `slideshow`), present only when shown and with current items. `sections` and `LEAGUE_HOME_SECTIONS` stay unchanged, so older builds are unaffected (zod strips the unknown keys).

The app places them by the same rule as the web. Constant: announcement cards, sponsor 2-column grid. Slideshow: horizontal paging list that auto-advances every 6 s, pauses while touched, doesn't auto-advance when `AccessibilityInfo.isReduceMotionEnabled()`, with page dots. Sponsor tiles and announcement photos sit on a white surface in every theme (a Light island, `<ThemeScope theme="light" statusBar={false}>`, around each tile/photo frame), because sponsor logos are made for white and a dark logo would vanish on a Dark or Dugout background. Images `resizeMode="contain"`; tapping a sponsor or "Learn more" opens the link with `Linking.openURL`. Themed classes; no new WatermelonDB tables (online-only, React Query as today).

### Tests

- Shared: zod schemas (link must be http/https, lengths, end after start), `isPromotionCurrent`, the placement rule, a pure next-slide helper.
- Web services: admin required (manager refused, platform admin allowed), plan required (refused without league management, for platform admins too), limits, path-prefix check, reorder, photo removal on delete/replace.
- Loader: only current items, order, hidden display omitted, nothing returned without the plan.
- Mobile: model placement rule, response parse with and without the new fields.
- Database: anon/authenticated can't read or write either table.

### Docs

CLAUDE.md: glossary entries **LeagueAnnouncement** and **SponsorAd**, the migration note (apply before deploying the web), and the `league-media` bucket.

## Decided with the user

- Ads are sold sponsor spots: link to the sponsor, run between set dates.
- Shown on the public league page and the mobile league home only.
- Announcements: title, text, optional photo, optional link, optional end date.
- Constant = everything at once (list / grid); slideshow = one at a time, rotating.
- Approach 1: own records with photo uploads.
- Paid feature (league management); hidden as soon as the league loses the plan.

## Calls made by Claude (open to change)

- Announcements under the hero; sponsors after standings.
- League admins and platform admins manage; league managers don't.
- 6-second rotation; pause on hover/touch; reduced-motion respected.
- Ads shown whole (`contain`); no SVG uploads.
- Date-only start/end in the admin's time zone; ended items kept until deleted.
- Limits of 20 announcements and 30 ads per league.
- Display modes as `leagues` columns, not in `home_theme`, with `hidden` as the on/off switch (so platform admins can hide them too, without touching Home page settings).
- Fixed placement (announcements after the hero, sponsors after standings) rather than reorderable sections.
- Each item stores the time zone its dates were entered in.
- On mobile, sponsor tiles and announcement photos stay on white in Dark and Dugout.
- The plan gate applies to platform admins too.
- No click/impression tracking in v1.

## Left to the builder

- Exact component file names and styling within the themed palette.
- Fixed ratio of the sponsor tile (something near 3:2).
- How reorder is presented beyond ▲▼.
- Whether orphaned uploads get a later cleanup job.
