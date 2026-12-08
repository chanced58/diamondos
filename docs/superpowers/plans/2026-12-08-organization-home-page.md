# Organization Home Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a public `/o/[slug]` home page for every real (multi-league) organization. It carries organization announcements and sponsor ads, a button per league, and leagues the admin can hide. Organization items can optionally also show on the organization's league home pages.

**Architecture:** Sibling tables (`organization_announcements`, `organization_sponsor_ads`) mirror the league ones. The league promotion services move into an owner-generic core (`lib/services/promotions/`) that both league and organization wrappers call. The league admin manager UI is generalized to an owner and reused on the new organization admin and platform admin pages. `loadLeaguePromotions` merges flagged organization items ahead of the league's own.

**Tech Stack:** Next.js 14 App Router, Supabase Postgres (pgTAP), TypeScript, zod, jest + Testing Library, Tailwind (themed classes only).

**Spec:** `docs/superpowers/specs/2026-12-08-organization-home-page-design.md`

## Global Constraints

- Automatic organizations (`organizations.auto_created = true`) get no public page (404), no editor and no link. Writes are refused with `conflict` and the message "A home page needs an organization with two or more leagues."
- Plan gate: organization items need `hasFeature(resolveOrganizationTier(...), Feature.LEAGUE_MANAGEMENT)`. A league's own items keep today's `leaguePromotionsAllowed` gate unchanged.
- Limits: at most 20 announcements and 30 sponsor ads per organization (same values as leagues).
- Photos go in the `league-media` bucket at `organizations/<organizationId>/announcements/<uuid>.<ext>` and `organizations/<organizationId>/ads/<uuid>.<ext>`.
- Existing league promotion tests keep their assertions. Their mocks may gain entries (for example `resolveOrganizationTier`) but no expectation changes.
- No raw hex or unthemed hues (`no-raw-colors` test). Light stays pixel-identical on `/l/[slug]` apart from the new footer link.
- Every new table: RLS on, no policies, revoked from `anon` and `authenticated`. Every new function is service-role only.
- Migration file: `supabase/migrations/20261217000000_organization_home.sql`. Update `packages/database/src/types/supabase.ts` by hand to match.
- Conventional Commits, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Commit after each task.
- Error log area for organization promotion failures: `organization.promotions`.

## Review Focus

1. **A league moved to another organization.** It stops showing its old organization's flagged items, and its "hidden" row is cleared. Pinned in Task 1 (pgTAP) and Task 7 (loader reads by current `organization_id`).
2. **A photo path from another owner** (another organization's folder, or a league's folder) saved on an organization item. It must be refused with `invalid`. Pinned in Task 4.
3. **Flagged organization items on a league whose announcements display is `hidden`.** Nothing shows. On a league whose plan, and its organization's, lacks league management, nothing shows either. Pinned in Task 7.
4. **An organization page where every league is hidden, has no slug or isn't set up.** It shows "No leagues to show yet." and still renders announcements and sponsors. Pinned in Task 8.
5. **A platform admin with no seat, or any writer on an automatic organization.** Writes from a platform admin succeed. Writes to an automatic organization return `conflict` even for platform admins. Pinned in Task 4.

---

### Task 1: Database migration, types and pgTAP

**Files:**
- Create: `supabase/migrations/20261217000000_organization_home.sql`
- Create: `supabase/tests/database/organization-home.test.sql`
- Modify: `packages/database/src/types/supabase.ts`

**Interfaces:**
- Produces:
  - tables `organization_announcements` and `organization_sponsor_ads`, with the columns of `league_announcements` and `league_sponsor_ads` (same checks), `organization_id uuid not null references organizations on delete cascade` in place of `league_id`, plus `show_on_league_homes boolean not null default false`
  - `organizations.announcements_display` and `organizations.sponsor_ads_display` (`text not null default 'constant'`, check in `hidden|constant|slideshow`)
  - table `organization_home_hidden_leagues(league_id uuid primary key references leagues on delete cascade, organization_id uuid not null references organizations on delete cascade, hidden_by uuid references auth.users on delete set null, created_at timestamptz not null default now())`
  - `public.move_organization_promotion(p_kind text, p_organization_id uuid, p_id uuid, p_direction text) returns boolean`

- [ ] **Step 1: Write the failing pgTAP test** `organization-home.test.sql`. Follow `league-promotions-guards.test.sql` for setup and role switching. Assert:
  - `has_table` for the three tables, and `col_default_is('organization_announcements','show_on_league_homes','false')`
  - as `authenticated` (an organization admin with `request.jwt.claims` set), `update organizations set announcements_display='slideshow'` throws `P0001`. As the service role it succeeds.
  - as `authenticated`, `select` from each new table throws `42501`
  - `move_organization_promotion('announcements', org, item2, 'up')` returns true and renumbers to 0..n-1 with item2 first. An unknown id returns false. A bad kind throws `22023`.
  - `execute` on `move_organization_promotion` is denied to `authenticated`
  - after `move_league_to_organization(league, other_org)` (run as the service role), the league's `organization_home_hidden_leagues` row is gone
  - deleting an organization cascades its announcements
- [ ] **Step 2: Run it to verify it fails.** Per the repo memory, apply to a scratch target only after confirming the DB target with the user. Locally, run `supabase test db` if a stack is available, otherwise the MCP `execute_sql` inside `begin; … rollback;`. Expected: FAIL (tables missing).
- [ ] **Step 3: Write the migration.**
  - Copy sections 1–3 of `20261212000000` and the guard and move function of `20261212000001`, re-keyed to organizations: trigger `organizations_guard_promotion_display_update` running `public.guard_organization_promotion_display_update()` (message "Change how announcements and sponsor ads show from the organization's Home page.", HINT `promotion_display_change_not_allowed`); advisory lock key `'organization_promotion:' || v_table || ':' || p_organization_id`; the kind maps `announcements` → `organization_announcements` and `sponsorAds` → `organization_sponsor_ads`.
  - Add `organization_home_hidden_leagues`, and the trigger `leagues_clear_organization_home_hidden` (`after update of organization_id on leagues`, `when (old.organization_id is distinct from new.organization_id)`) running `public.clear_organization_home_hidden_league()`, which deletes the league's row.
  - Header comment: apply before deploying the web code.
- [ ] **Step 4: Run the pgTAP test.** Expected: all assertions pass.
- [ ] **Step 5: Update `supabase.ts`.** Add the three tables (Row/Insert/Update/Relationships), the two `organizations` columns and the function `move_organization_promotion`. Run `pnpm --filter @baseball/database type-check`. Expected: clean.
- [ ] **Step 6: Commit** `feat(db): organization announcements, sponsor ads and hidden leagues`

### Task 2: Shared schemas and types

**Files:**
- Modify: `packages/shared/src/validation/league-promotions.ts`
- Modify: `packages/shared/src/validation/organization.ts`
- Test: `packages/shared/src/validation/__tests__/organization-promotions.test.ts` (create; check where the existing league-promotions schema tests live and put it beside them)

**Interfaces:**
- Produces (exported from `@baseball/shared`):
  - `MAX_ORGANIZATION_ANNOUNCEMENTS = 20`, `MAX_ORGANIZATION_SPONSOR_ADS = 30`
  - `organizationPromotionsInputSchema = { organizationId: uuid }`
  - `saveOrganizationAnnouncementInputSchema`: the league announcement fields with `organizationId` in place of `leagueId`, plus `showOnLeagueHomes: z.boolean().default(false)`. Type `SaveOrganizationAnnouncementInput`.
  - `saveOrganizationSponsorAdInputSchema`: the same change on the sponsor ad schema. Type `SaveOrganizationSponsorAdInput`.
  - `organizationPromotionItemInputSchema = { organizationId, id }`, `moveOrganizationPromotionInputSchema = { organizationId, id, direction }`, `setOrganizationPromotionDisplayInputSchema = { organizationId, kind, display }`
  - `setOrganizationLeagueHiddenInputSchema = { organizationId: uuid, leagueId: uuid, hidden: boolean }`
  - `OrganizationOverview.organization.autoCreated: boolean`

- [ ] **Step 1: Write failing tests.** `saveOrganizationAnnouncementInputSchema` parses `{ organizationId, title:'T', imagePath:null, linkUrl:'', endsOn:null, timeZone:'America/Chicago' }` to `showOnLeagueHomes === false` and `linkUrl === null`. It rejects an edit (`id` set) without `expectedUpdatedAt`. `saveOrganizationSponsorAdInputSchema` rejects `endsOn < startsOn` with "The end date can't be before the start date." The league schemas still reject an `organizationId`-only input.
- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- organization-promotions`. Expected: FAIL (exports missing).
- [ ] **Step 3: Implement.** Extract the shared field objects (`announcementFields`, `sponsorAdFields`) and build the league and organization schemas from them, so the league schemas' output is unchanged. Add `autoCreated` to `OrganizationOverview`.
- [ ] **Step 4: Run** the shared tests and `pnpm --filter @baseball/shared type-check`. Expected: PASS, clean.
- [ ] **Step 5: Commit** `feat(shared): organization promotion schemas`

### Task 3: Organization plan tier

**Files:**
- Modify: `apps/web/src/lib/league-tier.ts`
- Modify: `apps/web/src/lib/league-home/promotions.ts`
- Test: `apps/web/src/lib/__tests__/league-tier.test.ts` (extend if it exists, else create)

**Interfaces:**
- Produces: `resolveOrganizationTier(db: SupabaseClient, organizationId: string): Promise<SubscriptionTier>` and `organizationPromotionsAllowed(db, organizationId): Promise<boolean>` (in `promotions.ts`, `hasFeature(tier, Feature.LEAGUE_MANAGEMENT)`).

- [ ] **Step 1: Write failing tests.**
  - An organization record at `pro` → Pro.
  - No organization record and exactly one league whose own record is `pro` → Pro.
  - Two leagues, each `pro`, and no organization record → Free.
  - A read error → Free, logged.
- [ ] **Step 2: Run** `pnpm --filter web test -- league-tier`. Expected: FAIL.
- [ ] **Step 3: Implement.** Read `getSubscriptionForOrganization`. Then count the organization's leagues (`select id` with `organization_id`, limit 2), and when there is exactly one, take `higherTier` with `getSubscriptionForLeague`. Each read fails closed, as `resolveLeagueTier` does. Return `toTier`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): resolve an organization's plan tier`

### Task 4: Owner-generic promotion services and organization services

**Files:**
- Create: `apps/web/src/lib/services/promotions/owner.ts`, `apps/web/src/lib/services/promotions/promotion-core.ts`
- Modify: `apps/web/src/lib/services/league-admin/league-promotions.ts`, `league-announcements.ts`, `league-sponsor-ads.ts` (become wrappers over the core)
- Modify: `apps/web/src/lib/services/organizations/authorize.ts`
- Create: `apps/web/src/lib/services/organizations/organization-promotions.ts`
- Test: `apps/web/src/lib/services/organizations/__tests__/organization-promotions.test.ts` (reuse `league-admin/__tests__/promotion-fake-db.ts` by import)

**Interfaces:**
- Produces (`owner.ts`):
  ```ts
  export type PromotionOwner = { kind: 'league' | 'organization'; id: string };
  export type PromotionTable = 'league_announcements' | 'league_sponsor_ads' | 'organization_announcements' | 'organization_sponsor_ads';
  export function promotionTable(owner: PromotionOwner, kind: PromotionKind): PromotionTable;
  export function ownerColumn(owner: PromotionOwner): 'league_id' | 'organization_id';
  export function mediaPrefix(owner: PromotionOwner, kind: PromotionKind): string; // league: `${id}/announcements/`; org: `organizations/${id}/ads/`
  export function ownsOwnerMediaPath(owner: PromotionOwner, kind: PromotionKind, path: string): boolean;
  ```
- Produces (`promotion-core.ts`): the bodies now in `league-promotions.ts`, each keyed by `owner` instead of `leagueId`:
  - `readOrderedItems(db, owner, kind)`, `updatePromotionItem(db, actor, owner, kind, { id, expectedUpdatedAt, imagePath }, fields, notFound)`, `deletePromotionRow(db, actor, owner, kind, id, notFound)`, `movePromotionRow(db, actor, owner, kind, id, direction, notFound)` (RPC `move_league_promotion` or `move_organization_promotion` with `p_league_id` / `p_organization_id`), `removePromotionMedia(db, paths, { owner, actorUserId })`, `promotionFailed(step, owner, actor, error)`
  - `insertAnnouncement` / `insertSponsorAd(db, actor, owner, fields, max, limitMessage)`
  - `readPromotionsAdminView(db, owner): Promise<{ view: Omit<PromotionsAdminView,'allowed'> } | { error: unknown }>`
  - `writePromotionDisplay(db, owner, kind, display)`
  - Types `AdminAnnouncement` and `AdminSponsorAd` gain `showOnLeagueHomes: boolean` (always false for leagues). `PromotionsAdminView` is the old `LeaguePromotionsAdminView` (re-exported under that name from `league-promotions.ts`).
  - Error reporting area: `league.promotions` for league owners, `organization.promotions` for organization owners.
- Produces (`authorize.ts`): `authorizeOrganizationAdmin(db, actor, organizationId, options?: { allowPlatformAdmin?: boolean })`. With the option, an actor with no seat who is a platform admin passes, and the organization row is read directly. The default is unchanged.
- Produces (`organization-promotions.ts`), all `(db, actorUserId, rawInput: unknown) → Promise<ServiceResult<…>>`:
  - `listOrganizationPromotions` → `PromotionsAdminView & { autoCreated: boolean }`
  - `setOrganizationPromotionDisplay`
  - `saveOrganizationAnnouncement`, `deleteOrganizationAnnouncement`, `moveOrganizationAnnouncement`
  - `saveOrganizationSponsorAd`, `deleteOrganizationSponsorAd`, `moveOrganizationSponsorAd`
  - `authorizeOrganizationPromotionWrite(db, actor, organizationId)`: an admin seat or a platform admin, then `conflict` for an automatic organization ("A home page needs an organization with two or more leagues."), then `forbidden` "Announcements and sponsor ads need a plan with league management." when not `organizationPromotionsAllowed`. `listOrganizationPromotions` checks the seat or platform admin only.
- Consumes: Task 2 schemas, Task 3 `organizationPromotionsAllowed`.

- [ ] **Step 1: Write failing organization tests** (mock `../authorize`'s DB reads through the fake DB, or `jest.mock('@/lib/league-tier', () => ({ resolveOrganizationTier: jest.fn(), resolveLeagueTier: jest.fn() }))`):
  - Save creates last in order with `organization_id`, `show_on_league_homes: true` when sent, and `ends_at` `'2027-01-06T06:00:00.000Z'` for `endsOn: '2027-01-05'` in `America/Chicago`.
  - A 21st announcement → `conflict`. A 31st ad → `conflict`.
  - Photo `${LEAGUE_ID}/announcements/<uuid>.png` and `organizations/${OTHER_ORG}/announcements/<uuid>.png` → `invalid`. `organizations/${ORG}/announcements/<uuid>.png` → ok.
  - An edit with a stale `expectedUpdatedAt` → `conflict`, and nothing changes.
  - Delete removes the row and its photo. Move calls `move_organization_promotion` with `p_organization_id`.
  - An automatic organization → `conflict`, also for a platform admin. A free plan → `forbidden`. No seat and not a platform admin → `not_found`. A platform admin without a seat → ok.
  - `setOrganizationPromotionDisplay` writes `organizations.sponsor_ads_display`.
- [ ] **Step 2: Run** `pnpm --filter web test -- organization-promotions`. Expected: FAIL.
- [ ] **Step 3: Build `owner.ts` and `promotion-core.ts`, and rewrite the league files as wrappers.** Every export the existing tests and `api/league/media/route.ts` import keeps its name and signature: `authorizePromotionWrite`, `mediaFolder`, `ownsMediaPath(leagueId, kind, path)`, `listLeaguePromotions`, `setLeaguePromotionDisplay`, `PLAN_REQUIRED`, `STALE_EDIT`, the `save*`, `delete*` and `move*` league functions, and the types.
- [ ] **Step 4: Run the league suites** `pnpm --filter web test -- league-promotions league-announcements league-sponsor-ads`. Expected: PASS with no assertion edits.
- [ ] **Step 5: Implement `organization-promotions.ts` and the `authorize.ts` option.** Run the Task 4 tests. Expected: PASS.
- [ ] **Step 6: Commit** `refactor(web): owner-generic promotion services; feat: organization promotions`

### Task 5: Hidden leagues and overview additions

**Files:**
- Create: `apps/web/src/lib/services/organizations/organization-home.ts`
- Modify: `apps/web/src/lib/services/organizations/organizations.ts` (overview: `organization.autoCreated`)
- Test: `apps/web/src/lib/services/organizations/__tests__/organization-home.test.ts`

**Interfaces:**
- Produces:
  - `setOrganizationLeagueHidden(db, actor, rawInput) → ServiceResult<{ leagueId: string; hidden: boolean }>`. Authorize with `allowPlatformAdmin`. An automatic organization → `conflict` (same message). A league not in the organization → `not_found` "League not found." `hidden: true` upserts `{ league_id, organization_id, hidden_by }`. `false` deletes by `league_id` and `organization_id`.
  - `listOrganizationHomeLeagues(db, actor, { organizationId }) → ServiceResult<{ autoCreated: boolean; leagues: Array<{ id; name; slug: string | null; setupCompleted: boolean; hiddenOnHome: boolean }> }>`, sorted by name, using `allowPlatformAdmin`.
- [ ] **Step 1: Write failing tests** covering each branch above. A hidden row whose `organization_id` is another organization reads `hiddenOnHome: false`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Add `auto_created` to the overview select and output.
- [ ] **Step 4: Run** the new tests and the existing organizations tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): hide leagues from the organization home`

### Task 6: Upload route for either owner

**Files:**
- Modify: `apps/web/src/app/api/league/media/route.ts`
- Test: `apps/web/src/app/api/league/media/__tests__/route.test.ts` (add cases; keep the existing ones)

**Interfaces:**
- Consumes: `authorizeOrganizationPromotionWrite` (Task 4) and `mediaPrefix` (Task 4).
- The form fields schema becomes `{ kind }` plus exactly one of `leagueId` or `organizationId`, both uuid. Both or neither → 400. The object path is `mediaPrefix(owner, kind) + <uuid>.<ext>`, which for a league is the same path as today.
- [ ] **Step 1: Write failing tests:** an organization upload stores at `organizations/${ORG}/ads/<uuid>.png` and calls the organization authorizer; both ids sent → 400. Add `jest.mock('@/lib/services/organizations/organization-promotions', …)` and `@/lib/services/promotions/owner` as needed.
- [ ] **Step 2: Run** `pnpm --filter web test -- api/league/media`. Expected: new cases FAIL, old ones PASS.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: all PASS.
- [ ] **Step 5: Commit** `feat(web): organization photos through the league media route`

### Task 7: Flagged organization items on the league home, plus the footer link

**Files:**
- Modify: `apps/web/src/lib/league-home/promotions.ts` (`loadLeaguePromotions`)
- Modify: `apps/web/src/lib/league-home/load.ts` (select `organization_id`, `organizations(name, slug, auto_created)`; return `organization`)
- Modify: `apps/web/src/app/l/[slug]/_components/LeagueFooter.tsx`, `apps/web/src/app/l/[slug]/page.tsx`
- Test: `apps/web/src/lib/league-home/__tests__/promotions.test.ts` (add cases), plus a `LeagueFooter` test in `apps/web/src/app/l/[slug]/_components/__tests__/`

**Interfaces:**
- `loadLeaguePromotions(db, league: { id; organization_id?: string | null; announcements_display?; sponsor_ads_display? }, now)`: same return type.
- `LeagueHomeData.organization: { name: string; slug: string } | null`, null for an automatic organization.
- `LeagueFooter` props gain `organization: { name: string; slug: string } | null`. It renders `<a href={`/o/${slug}`}>Part of {name} →</a>` first when set.
- [ ] **Step 1: Write failing tests:**
  - With flagged organization rows (`show_on_league_homes: true`) and the organization allowed, the organization's current items come first, then the league's own.
  - Unflagged organization rows are never read into the block.
  - League display `hidden` → no announcements block, even with flagged organization items.
  - The organization plan is free → only the league's own items.
  - The league plan is free (so the organization is too) → none.
  - `promotionsChangeAt` takes the earliest change across both owners.
  - No `organization_id` → behaves as today.
  - `LeagueFooter` with an organization renders the link to `/o/metro` with the text "Part of Metro Youth Baseball →". With null, no link.
- [ ] **Step 2: Run** `pnpm --filter web test -- league-home/__tests__/promotions LeagueFooter`. Expected: FAIL.
- [ ] **Step 3: Implement.** After the league gate passes, read flagged organization rows (`.eq('organization_id', …).eq('show_on_league_homes', true)`) for each shown kind. Only when some exist, check `organizationPromotionsAllowed`. Prepend them, and report a failure under `league.promotions` without dropping the league's own items. Organization photos use the same `leagueMediaPublicUrl`.
- [ ] **Step 4: Run** the tests, plus the whole `league-home` and `l/[slug]` suites. Expected: PASS. Add `resolveOrganizationTier` to existing mocks if a suite needs it.
- [ ] **Step 5: Commit** `feat(league-home): show flagged organization announcements and sponsors`

### Task 8: Public organization page `/o/[slug]`

**Files:**
- Create: `apps/web/src/lib/organization-home/load.ts`, `apps/web/src/lib/organization-home/leagues.ts`
- Create: `apps/web/src/app/o/[slug]/page.tsx`, `apps/web/src/app/o/[slug]/_components/OrganizationHero.tsx`, `apps/web/src/app/o/[slug]/_components/LeagueButtons.tsx`
- Modify: `apps/web/src/lib/league-home/promotions.ts` (add `loadOrganizationPromotions`)
- Test: `apps/web/src/lib/organization-home/__tests__/leagues.test.ts`, `apps/web/src/lib/organization-home/__tests__/load.test.ts`, `apps/web/src/app/o/[slug]/_components/__tests__/LeagueButtons.test.tsx`

**Interfaces:**
- `loadOrganizationPromotions(db, organization: { id; announcements_display?; sponsor_ads_display? }, now): Promise<LeaguePromotionBlocks>`: every current item, flagged or not, gated by `organizationPromotionsAllowed`.
- `visibleHomeLeagues(leagues: Array<{ id; name; slug: string | null; setup_completed_at: string | null; logo_url: string | null; current_season: string | null }>, hiddenLeagueIds: ReadonlySet<string>): OrganizationHomeLeague[]`. It drops hidden leagues and leagues without a slug or setup, and sorts by name (`localeCompare`).
- `OrganizationHomeLeague = { id; name; slug: string; logoUrl: string | null; currentSeason: string | null }`
- `getOrganizationHomeData(slug: string): Promise<OrganizationHomeData | null>`. It returns null for an unknown slug or `auto_created`. `OrganizationHomeData = { organization: { id; name; slug; logoUrl; stateCode }; leagues: OrganizationHomeLeague[]; announcements; sponsorAds; promotionsChangeAt }`.
- [ ] **Step 1: Write failing tests:**
  - `visibleHomeLeagues` drops hidden leagues, leagues with a null slug and leagues not set up, and sorts by name.
  - `getOrganizationHomeData` returns null for an automatic organization and for an unknown slug.
  - `LeagueButtons` renders one link per league to `/l/<slug>` with name and season. With no leagues it renders "No leagues to show yet."
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement the loader and the page.**
  - Order: `OrganizationHero` (logo on `.logo-chip`, name, state), `Announcements block={…}`, a "Leagues" section with `LeagueButtons` (`grid grid-cols-2 gap-3 md:grid-cols-3`, themed card classes), `Sponsors block={…}`, `PromotionRefresh`. Reuse `Announcements`, `Sponsors` and `PromotionRefresh` from `app/l/[slug]/_components`.
  - `notFound()` on null. `export const dynamic = 'force-dynamic'`.
  - `generateMetadata`: title `${name} — Leagues`, description `${name} leagues, announcements and sponsors.`
- [ ] **Step 4: Run** the tests and the `no-raw-colors` and app-paths tests (`pnpm --filter web test -- organization-home o/\\[slug\\] no-raw-colors app-paths`). Expected: PASS. `/o` must not be in `APP_PATH_PREFIXES`.
- [ ] **Step 5: Commit** `feat(web): public organization home page`

### Task 9: Admin UI (shared manager, organization Home page, platform admin tab)

**Files:**
- Move to `apps/web/src/components/promotions/`: `PromotionsManager.tsx` (from `LeaguePromotionsManager.tsx`), `AnnouncementForm.tsx`, `SponsorAdForm.tsx`, `DisplayChoice.tsx`, `PromotionPhotoInput.tsx`, `promotion-form.ts`
- Modify: `apps/web/src/app/(app)/league/admin/announcements/LeaguePromotionsManager.tsx` (thin wrapper: `<PromotionsManager owner={{ kind: 'league', id: leagueId }} initial={initial} />`). `actions.ts` stays where it is.
- Create: `apps/web/src/app/(app)/organization/[orgSlug]/home/page.tsx`, `.../home/actions.ts`, `.../home/HiddenLeaguesCard.tsx`
- Create: `apps/web/src/app/(app)/admin/organizations/[organizationId]/home/page.tsx`
- Modify: `apps/web/src/app/(app)/admin/organizations/[organizationId]/organization-tabs.tsx` (add `'home'`, label "Home page", shown only when the organization isn't automatic; take an `autoCreated` prop)
- Modify: `apps/web/src/app/(app)/organization/[orgSlug]/OrganizationOverviewClient.tsx` (links "Home page" → `/organization/<slug>/home` and "View public page →" → `/o/<slug>`, both hidden when `autoCreated`)
- Test: `apps/web/src/components/promotions/__tests__/PromotionsManager.test.tsx` (organization cases), `.../home/__tests__/HiddenLeaguesCard.test.tsx`. Keep `league/admin/announcements/__tests__/LeaguePromotionsManager.test.tsx` passing.

**Interfaces:**
- `PromotionsManager({ owner: PromotionOwner; initial: PromotionsAdminView })`. It picks league or organization actions by `owner.kind`. For organization owners, both forms show a checkbox "Also show on league home pages" bound to `showOnLeagueHomes`, and listed items with it set carry a tag "On league pages". `PromotionPhotoInput` posts `organizationId` for organization owners.
- Organization `actions.ts` (`'use server'`, same `run` pattern returning `string | null`, revalidating `/organization`, `/o` and `/admin/organizations`, all as `'layout'`): `saveOrganizationAnnouncementAction(input)`, `deleteOrganizationAnnouncementAction(organizationId, id)`, `moveOrganizationAnnouncementAction(organizationId, id, direction)`, the three sponsor-ad equivalents, `setOrganizationPromotionDisplayAction(organizationId, kind, display)`, `setOrganizationLeagueHiddenAction(organizationId, leagueId, hidden)`.
- `HiddenLeaguesCard({ organizationId; leagues })`: one row per league with a switch labelled "Shown on home page". Leagues not set up get the note "Not set up yet — no home page".
- [ ] **Step 1: Write failing tests.**
  - The organization manager's checkbox sends `showOnLeagueHomes: true` in `saveOrganizationAnnouncementAction`.
  - The tag "On league pages" renders for a flagged item.
  - The league manager shows no checkbox.
  - `HiddenLeaguesCard`'s toggle calls `setOrganizationLeagueHiddenAction(org, league, true)` and restores the switch when the action returns an error.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Move the files and update imports. If the existing league manager test can't import the organization actions module, add `jest.mock` for it there (additive only).
  - The organization Home page resolves the organization by slug as the overview page does. It calls `listOrganizationPromotions` and `listOrganizationHomeLeagues`. It redirects to `/organization/<slug>` when `autoCreated`, and uses `notFound()` for `not_found` or `forbidden`.
  - The platform admin Home tab page renders the same two cards with `allowPlatformAdmin`.
- [ ] **Step 4: Run** `pnpm --filter web test -- promotions announcements organization` and `pnpm --filter web type-check`. Expected: PASS, clean.
- [ ] **Step 5: Commit** `feat(web): organization Home page admin`

### Task 10: Docs, full verification, review

**Files:**
- Modify: `CLAUDE.md`
  - **Database** gets the `20261217000000` note: apply before deploying the web code.
  - A new glossary row **OrganizationHome**.
  - **LeagueAnnouncement** gets a sentence about flagged organization items.
  - **ErrorLog** areas gain `organization.promotions`.

- [ ] **Step 1: Write the CLAUDE.md entries** in the house style: names, files, rules.
- [ ] **Step 2: Run** `pnpm test`, `pnpm type-check` and `pnpm lint`. Expected: all pass. Report any failure with its output.
- [ ] **Step 3: Check Light parity.** Run `pnpm --filter web build`, then diff the built CSS against `main` for the theme rules (no Light changes expected).
- [ ] **Step 4: Run CodeRabbit:** `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`. Fix real findings and re-run tests.
- [ ] **Step 5: Commit** `docs: organization home page in CLAUDE.md` (and any review fixes as `fix(...)`).
- [ ] **Step 6:** Before any merge, ask the user whether to apply migration `20261217000000` to prod (per memory: confirm the DB target, reconcile `schema_migrations.version`).
