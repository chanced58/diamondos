# Organization home page — design

Date: 2026-12-08 · Status: draft for review

## Intent

An organization runs several leagues, but today it has no public face: only
the admin-only overview at `/organization/[orgSlug]`. Each organization gets a
public home page that:

- carries **announcements that span leagues** (one post instead of one per
  league),
- has a **button for each of its leagues**, leading to that league's home
  (`/l/[slug]`),
- lets an organization admin **hide a league** from the page,
- offers the **same announcements and sponsor ads** as the league home
  (**LeagueAnnouncement**, **SponsorAd** in CLAUDE.md): photos, links, dates,
  ordering, and hidden / all-at-once / slideshow display.

## Decisions made with the user

| Question | Decision |
|---|---|
| Do organization items reach league pages? | **The admin picks per item**: each organization announcement and sponsor ad has an "Also show on league home pages" checkbox. |
| Who sees the organization home? | **Public**: anyone, signed in or not. |
| Paid? | **Same rule as leagues**: announcements and sponsor ads need a plan with league management (`Feature.LEAGUE_MANAGEMENT`). Without one the editor is read-only and nothing shows publicly. The page itself, the league buttons and hiding leagues are free. |
| Platforms | **Web only.** No new mobile screen (but see "League home" below: flagged items reach the mobile league home through the existing response). |
| Storage approach | **A: sibling tables, shared code** (below). |
| Automatic (one-league) organizations? | **Real organizations only.** An organization with `auto_created = true` has no public page (`/o/[slug]` answers 404) and no Home page editor or link; it gains both once a second league makes it a real organization. This avoids hundreds of one-button pages and two announcement editors for the same league. It also keeps a league that moves out of its automatic organization (which `move_league_to_organization` deletes) from losing posts. |

## Goals, non-goals, anti-goals

Goals
- A public `/o/[slug]` page per organization: hero, announcements, league buttons, sponsors.
- Organization admins (and platform admins) manage the page's announcements, sponsor ads, display choice and hidden leagues.
- Organization items flagged for league pages appear on every one of the organization's league homes, web and mobile.

Non-goals
- A mobile organization screen.
- An organization visibility setting (public / signed-in only).
- Org-wide standings, stats or schedules on the page.
- Listing organizations in the `/leagues` directory.

Anti-goals (a failure even if it works)
- Any visible change to a league home that has no flagged organization items, other than the deliberate "Part of <Organization> →" footer link for leagues in a real (not automatic) organization. Light stays pixel-identical otherwise.
- A league manager or coach being able to change organization content or display settings by writing the tables directly.
- Revealing a league that its organization admin hid. That league's own `/l/[slug]` page stays reachable as it is today: hiding only removes the button.
- Breaking the shipped league announcements feature: its tables, guards, services and tests keep working unchanged in behaviour.

## Approaches considered

- **A. Sibling tables, shared code (picked).** New `organization_announcements` and `organization_sponsor_ads` tables mirroring the league ones, plus a `show_on_league_homes` flag. Display columns on `organizations`, and a reorder function. The TypeScript services and the admin manager UI are generalized over an *owner* (league or organization), so editing rules and screens stay one implementation. The league tables are untouched, foreign keys stay simple, and organization deletion cascades. The cost is two near-identical sets of SQL, and a league home reading two tables.
- **B. One table, two owners.** Add a nullable `organization_id` to the league tables with an exactly-one-owner check, the `playing_fields` pattern. It means one set of tables, but it reworks a just-shipped feature: the reorder function, the league-only input schemas and every query would need owner handling.
- *(Dropped)* A JSON column on `organizations`. It can't be ordered, has no concurrency check, and shares nothing with the league code.

## Database (one migration, `20261217000000_organization_home.sql`)

1. **`organization_announcements`**: the same columns and checks as `league_announcements`, with `organization_id uuid not null references organizations on delete cascade` in place of `league_id`, plus `show_on_league_homes boolean not null default false`. Index `(organization_id, sort_order)`. The `updated_at` touch trigger. RLS on with no policies, revoked from `anon` and `authenticated`.
2. **`organization_sponsor_ads`**: the same as `league_sponsor_ads`, re-keyed the same way, plus `show_on_league_homes`.
3. **`organizations.announcements_display`, `organizations.sponsor_ads_display`**: `hidden | constant | slideshow`, default `constant`. The `organizations_update` RLS policy lets organization admins update the row directly, so a guard trigger (`organizations_guard_promotion_display_update`, HINT `promotion_display_change_not_allowed`) lets only the service role change them, as `leagues_guard_promotion_display_update` does.
4. **`organization_home_hidden_leagues`** `(organization_id, league_id)`, primary key `league_id`, both foreign keys `on delete cascade`, plus `hidden_by` and `created_at`. Service role only (RLS on, no policies). A trigger on `leagues` deletes the league's row when its `organization_id` changes, so a moved league starts visible in its new organization.
5. **`move_organization_promotion(p_kind, p_organization_id, p_id, p_direction)`**: a copy of `move_league_promotion` keyed by organization, with a per-organization, per-kind advisory lock. Service role only.
6. Photos reuse the public **`league-media`** bucket under `organizations/<organizationId>/announcements/<uuid>.<ext>` and `organizations/<organizationId>/ads/<uuid>.<ext>`. That prefix can't collide with league folders, which are bare UUIDs. No new bucket.

Update `packages/database/src/types/supabase.ts` to match.

## Plan rule

`resolveOrganizationTier(db, organizationId)` goes in `lib/league-tier.ts`. It returns the organization's own active or trial plan. When the organization has exactly one league it also takes the higher of that and the league's own plan, because a one-league organization's plan is stored on the league (**SubscriptionPlan**). Reads fail closed to free, as `resolveLeagueTier` does. `organizationPromotionsAllowed` = `hasFeature(tier, Feature.LEAGUE_MANAGEMENT)`.

## Services (web, `lib/services/promotions/`)

Generalize the league promotion services over an owner:

```ts
type PromotionOwner = { kind: 'league'; id: string } | { kind: 'organization'; id: string };
```

The owner picks the table names, the owner column, the authorization (league admin via `authorizeLeagueStaff`; organization admin via `authorizeOrganizationAdmin`, or a platform admin), the plan check, the media folder prefix and the reorder RPC. The existing league services (`league-announcements.ts`, `league-sponsor-ads.ts`, `league-promotions.ts`) and their exported names, input schemas and messages keep working: they become thin league wrappers over the shared core, and their existing tests must pass unchanged. New organization wrappers get organization input schemas in `@baseball/shared` (`organizationId` in place of `leagueId`, plus `showOnLeagueHomes` on save) and the same messages, with "organization" for "league".

Platform admins pass organization authorization only for these promotion services, mirroring `allowPlatformAdmin` on the league side. `authorizeOrganizationAdmin` itself keeps its current behaviour for the other organization services.

**Hidden leagues**: `setOrganizationLeagueHidden(db, actor, { organizationId, leagueId, hidden })` checks the organization admin (or a platform admin), checks that the league belongs to the organization, then inserts or deletes the row. The overview loader returns each league's `hiddenOnHome`.

**Upload route**: `POST /api/league/media` accepts either `leagueId` or `organizationId` (exactly one) and authorizes with the matching owner. The saved path must sit in the owner's own folder (generalized `ownsMediaPath`).

## Public page `/o/[slug]` (`apps/web/src/app/o/[slug]/`)

Loaded by `getOrganizationHomeData(slug)` (`lib/organization-home/load.ts`, service role). An unknown slug or an automatic organization answers 404. Sections, top to bottom:

1. **Hero**: logo (on `.logo-chip`), name, state. Brand colors only.
2. **Announcements** (organization items, all of them whether or not flagged), rendered with the existing `Announcements` / `PromoSlideshow` components, following `organizations.announcements_display`.
3. **Leagues**: a grid of buttons (two columns on phones, three on desktop), each with the league's logo, name and current season, linking to `/l/[slug]`. Leagues hidden by the admin are left out, and so are leagues without a slug or not yet set up (they have no home page to open). Sorted by name. Signed-in-only leagues are listed; their page asks for sign-in as today. With no leagues to show, the page says "No leagues to show yet."
4. **Our sponsors**: the existing `Sponsors` component (a Light island), following `sponsor_ads_display`.

`PromotionRefresh` reloads the page at `promotionsChangeAt`. Metadata: title `<Organization> — Leagues`. Indexable. `/o` is public, so it is **not** added to `APP_PATH_PREFIXES`, and it gets the public theme toggle like other public pages.

**Wireframe (desktop)**

```
┌──────────────────────────────────────────────┐
│ [logo]  Metro Youth Baseball        TX       │  hero
├──────────────────────────────────────────────┤
│  Opening Day is April 4 …   (slideshow/stack)│  announcements
├──────────────────────────────────────────────┤
│  Leagues                                     │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐      │
│  │[logo] 10U│ │[logo] 12U│ │[logo] 14U│      │  buttons → /l/slug
│  │Spring 26 │ │Spring 26 │ │Spring 26 │      │
│  └──────────┘ └──────────┘ └──────────┘      │
├──────────────────────────────────────────────┤
│  Our sponsors   [ad] [ad] [ad] [ad]          │  sponsors
└──────────────────────────────────────────────┘
```

## League home

`loadLeaguePromotions` also reads the league's organization's items where `show_on_league_homes` is true, when the **organization's** plan allows them and they are current now. They go **first** in the league's announcements and sponsor ad blocks, followed by the league's own. They follow the **league's** display choice, so a league that hides announcements hides the organization's too. A league hidden from the organization home still gets flagged items: hiding is about the organization page's buttons only. `promotionsChangeAt` covers both. The block shape is unchanged, so the mobile league home shows them with no app change.

Each owner's items are gated on their own rule. The league's own items keep today's gate unchanged (`leaguePromotionsAllowed`, the higher of the league's and its organization's plan). The organization's flagged items need `organizationPromotionsAllowed`. A league's tier is never below its organization's, so a flagged item can't show on a league whose own items would be blocked. Only items of the league's current organization are read: a league that moves away stops showing its old organization's items. Automatic organizations have no editor, so they contribute nothing.

The league home also links back to its organization: a "Part of <Organization> →" link in `LeagueFooter`, shown when the organization is not `auto_created`.

## Admin pages

- **Organization admins**: a new page `(app)/organization/[orgSlug]/home`, linked from the overview as "Home page", with a "View public page →" link. For an automatic organization there is no link, and the page redirects to the overview. The services refuse with `conflict` ("A home page needs an organization with two or more leagues."). The page has two cards:
  1. **Leagues on the home page**: each league with a Shown / Hidden switch.
  2. **Announcements & sponsors**: the existing `LeaguePromotionsManager`, generalized to an owner (renamed `PromotionsManager` and moved to `components/promotions/`), with an extra "Also show on league home pages" checkbox on each form for organization items and a "On league pages" tag in the list.
- **Platform admins**: the same two cards on `/admin/organizations/[organizationId]` (a "Home page" tab next to the existing tabs).

## Testing

- pgTAP: the display guard (a signed-in admin refused, service role allowed), the move function's order and lock, hidden-league row cleared when a league moves, cascades, and `anon` / `authenticated` without access to the new tables.
- Unit: the generalized services for both owners (auth, plan gate, stale edit, owner paths, move, delete removes photo), `resolveOrganizationTier`, the league home merge (org items first, the league display wins, plan per owner, hidden display), and the organization home loader (hidden leagues, leagues not set up, empty state).
- Existing league promotion tests pass unchanged. The `no-raw-colors` test covers the new page. Check Light for parity on `/l/[slug]` with no flagged items.

## Documentation

CLAUDE.md: a glossary entry **OrganizationHome** (and a line in **LeagueAnnouncement** about flagged organization items), plus the migration note in **Database**: apply before deploying the web code.

## Left to the builder

- Exact component split and file names within the directories above.
- Copy for empty states and switch labels, in the existing voice.
- Whether the owner abstraction is a discriminated union or a small config object.
