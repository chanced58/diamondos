# Team Pages and Team Sponsors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every league team (app and league-owned) has a page reachable from the league home and the organization home, and a team's page can show sponsors that the team's coaches or league admins manage.

**Architecture:** One definition of a league's teams (`lib/league-home/league-teams.ts`) feeds the team page lookup, every team link, a new always-shown Teams section on `/l/[slug]` and team lists under each league card on `/o/[slug]`. Team sponsors are a third owner in the existing promotions core (`lib/services/promotions/`): a new `team_sponsor_ads` table keyed by `team_id` or `opponent_team_id`, display columns on `teams` and `opponent_teams`, and `PromotionsManager` in a sponsors-only mode.

**Tech Stack:** Next.js 14 App Router, Supabase Postgres (migrations + pgTAP), TypeScript, zod (`@baseball/shared`), Jest, Expo React Native (mobile), react-query.

**Spec:** `docs/superpowers/specs/2026-12-17-team-pages-and-sponsors-design.md`

## Global Constraints

- Light theme must stay pixel-identical on pages not changing; no raw hex or unthemed hues in `components/` or `app/` pages (`no-raw-colors` tests, web and mobile). Logos sit on `.logo-chip`; sponsor photos on white Light-island tiles (reuse `Sponsors.tsx` / mobile `SponsorsBlock`).
- `/api/m/v1` responses only gain **optional** fields. Never add a value to `LEAGUE_HOME_SECTIONS`.
- A signed-out visitor never sees team names of a league with `visibility = 'signed_in'`.
- Historical teams (`opponent_teams.is_historical`) and league roster records (`linked_team_id` not null) never get a page, link or list entry.
- League-owned team = `opponent_teams` row with `league_id` = the league, `linked_team_id` null, `is_historical` false.
- Sponsor limits and fields copy the league's: name 1–80, photo required (PNG/JPEG/WebP ≤ 5 MB), optional http(s) link, optional start/end dates in `time_zone`, `MAX_TEAM_SPONSOR_ADS = 30`.
- Sponsor writers: head coach, assistant coach, athletic director of the app team; league admins of a league the team is an active member of (for league-owned teams, of its own league); platform admins.
- Plan gate (`teamSponsorsAllowed`): app team — its features include `Feature.CUSTOM_BRANDING`, or any league it is an active member of includes `Feature.LEAGUE_MANAGEMENT`; **and** it is an active member of at least one league. League-owned team — its league includes `Feature.LEAGUE_MANAGEMENT`.
- Copy, verbatim from the spec: plan refusal "This team's plan doesn't include sponsors."; no-league note "Sponsors show on your team's page on your league's site. They're available once your team is in a league."; empty Teams section "No teams yet."; team page with no rows "No games this season".
- ErrorLog area for team sponsor failures: `team.sponsors`.
- Database work: never Docker or `supabase` CLI locally. pgTAP tests run in CI (`database` job). Applying the migration to the production project is a separate step that needs Chance's explicit go-ahead (prod is the only environment), and it must be applied before the web code merges to `main` (auto-deploys to Render). Reconcile `schema_migrations.version` to the file's timestamp after an MCP apply.
- Commit after each task, Conventional Commits, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A team id from another league in a team page URL** (`/l/A/team/<team of B>`): must 404 and never show B's team name in the title. Pinned in Task 4.
2. **A coach of team A deleting, moving or editing a sponsor ad id that belongs to team B**: must answer `not_found` and change nothing. Pinned in Task 6.
3. **A league admin of league X managing sponsors of a team that is only in league Y**: must be `forbidden`. Pinned in Task 6.
4. **A sponsor photo path from another owner** (`teams/<other>/ads/x.png`, or a league's `<leagueId>/ads/x.png` sent for a team): must be refused as not this team's photo. Pinned in Task 5.
5. **A league-owned team with `stats_visible = false` viewed by a signed-in member**: the stat panel and player rows must not be in the payload (web page and mobile response), not just hidden. Pinned in Task 4.

---

### Task 1: Database — team sponsor tables, guards and functions

**Files:**
- Create: `supabase/migrations/20261228000000_team_sponsor_ads.sql`
- Create: `supabase/tests/database/team-sponsor-ads.test.sql`
- Modify: `packages/database/src/types/supabase.ts` (add the table, the two columns, the two functions)
- Modify: `CLAUDE.md` (Database list entry)

**Interfaces:**
- Produces (SQL):
  - table `public.team_sponsor_ads(id uuid pk default gen_random_uuid(), team_id uuid null references teams on delete cascade, opponent_team_id uuid null references opponent_teams on delete cascade, sponsor_name text check length 1–80, image_path text not null, link_url text null, starts_at timestamptz null, ends_at timestamptz null, time_zone text not null, sort_order int not null default 0, created_by uuid null references auth.users on delete set null, created_at timestamptz default now(), updated_at timestamptz default now())`, check `team_sponsor_ads_one_owner` (exactly one of `team_id`/`opponent_team_id`), RLS enabled, no policies, `updated_at` touch trigger like `league_sponsor_ads`.
  - `teams.sponsor_ads_display text not null default 'hidden' check in ('hidden','constant','slideshow')`, same on `opponent_teams`.
  - triggers `teams_guard_sponsor_display_update` / `opponent_teams_guard_sponsor_display_update`: refuse a change of `sponsor_ads_display` unless `auth.role() = 'service_role'` (P0001, HINT `promotion_display_change_not_allowed`), modeled on `guard_league_promotion_display_update` in `20261212000001`.
  - `public.insert_team_sponsor_ad(p_owner_kind text, p_owner_id uuid, p_fields jsonb, p_max int, p_actor uuid) returns uuid` — `p_owner_kind` in (`team`,`opponent_team`) else 22023 HINT `invalid_promotion_owner`; advisory lock `hashtextextended('team_sponsor_ad:' || p_owner_kind || ':' || p_owner_id, 0)`; count ≥ `p_max` → P0001 HINT `promotion_limit_reached`; inserts at `max(sort_order)+1`. Service role only (revoke from public/anon/authenticated).
  - `public.move_team_sponsor_ad(p_owner_kind text, p_owner_id uuid, p_id uuid, p_direction text) returns boolean` — same lock, renumbers in one transaction like `move_league_promotion`; false when the id isn't the owner's. Service role only.

- [ ] **Step 1: Write the pgTAP test** `supabase/tests/database/team-sponsor-ads.test.sql` (pattern of `league-promotions-guards.test.sql`), asserting:
  - insert with both owners null, and with both set → throws `23514`;
  - an authenticated head coach updating `teams.sponsor_ads_display` → throws with HINT `promotion_display_change_not_allowed`; same for a league admin on `opponent_teams`; service role update succeeds;
  - `insert_team_sponsor_ad('team', T, …, 2, actor)` twice succeeds with sort orders 0 and 1, a third → `promotion_limit_reached`;
  - `insert_team_sponsor_ad('league', …)` → `invalid_promotion_owner`;
  - `move_team_sponsor_ad('team', T, second, 'up')` → true and order becomes second,first; moving another team's ad id → false;
  - `authenticated` has no EXECUTE on either function and no SELECT on `team_sponsor_ads`;
  - deleting the team cascades its ads.
- [ ] **Step 2: Write the migration** per Interfaces.
- [ ] **Step 3: Update `packages/database/src/types/supabase.ts`** by hand for the table, columns and functions (no local DB to regenerate from).
- [ ] **Step 4: Add the CLAUDE.md Database entry**: "Migration `20261228000000` (see **TeamSponsor**) adds `team_sponsor_ads`, `teams.sponsor_ads_display` / `opponent_teams.sponsor_ads_display` (service role only) and `insert_team_sponsor_ad` / `move_team_sponsor_ad`: apply it before deploying the web code that reads them, or every league team page fails to load its sponsors."
- [ ] **Step 5: Run** `pnpm type-check` — expected: passes. (pgTAP runs in CI.)
- [ ] **Step 6: Commit** `feat(db): team sponsor ads table, display guards and ordering functions`.

### Task 2: Shared — team sponsor schemas and constant

**Files:**
- Modify: `packages/shared/src/validation/league-promotions.ts`
- Test: `packages/shared/src/validation/__tests__/league-promotions.test.ts` (extend; create beside it if the existing test lives elsewhere — follow its location)

**Interfaces:**
- Produces:
  - `MAX_TEAM_SPONSOR_ADS = 30`
  - `TEAM_SPONSOR_OWNER_KINDS = ['team', 'opponent_team'] as const`; `type TeamSponsorOwnerKind`
  - `teamSponsorOwnerSchema = z.object({ ownerKind: z.enum(TEAM_SPONSOR_OWNER_KINDS), ownerId: z.string().uuid() })`
  - `teamSponsorsInputSchema` = owner only
  - `saveTeamSponsorAdInputSchema` = owner + `sponsorAdFields`, with `adEndsAfterStart` and `editHasVersion` refinements; `type SaveTeamSponsorAdInput`
  - `teamSponsorItemInputSchema` = owner + `id`
  - `moveTeamSponsorAdInputSchema` = owner + `id` + `direction`
  - `setTeamSponsorDisplayInputSchema` = owner + `display: z.enum(PROMOTION_DISPLAYS)`
  - all exported from the package index.

- [ ] **Step 1: Write failing tests**: `saveTeamSponsorAdInputSchema` accepts a valid ad for `ownerKind: 'opponent_team'`; refuses `ownerKind: 'league'`; refuses `endsOn < startsOn` with "The end date can't be before the start date."; refuses an edit (`id` set) without `expectedUpdatedAt`; `MAX_TEAM_SPONSOR_ADS === 30`.
- [ ] **Step 2: Run** `pnpm --filter @baseball/shared test -- league-promotions` — expected FAIL (not exported).
- [ ] **Step 3: Implement** the exports above in `league-promotions.ts`.
- [ ] **Step 4: Run the test** — expected PASS.
- [ ] **Step 5: Commit** `feat(shared): team sponsor ad schemas`.

### Task 3: League teams — one definition

**Files:**
- Create: `apps/web/src/lib/league-home/league-teams.ts`
- Test: `apps/web/src/lib/league-home/__tests__/league-teams.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type LeagueTeamKind = 'team' | 'opponent_team';
  export interface LeagueTeam {
    id: string; kind: LeagueTeamKind; name: string; logoUrl: string | null;
    divisionId: string | null; isActiveMember: boolean;
  }
  /** Pure: merges members, league-owned opponent teams and snapshot team ids into the league's teams. */
  export function buildLeagueTeams(input: {
    members: Array<{ team_id: string | null; opponent_team_id: string | null; division_id: string | null; is_active: boolean }>;
    appTeams: Array<{ id: string; name: string; logo_url: string | null }>;
    leagueOwnedTeams: Array<{ id: string; name: string; logo_url: string | null }>; // already filtered to league-owned of this league
    snapshotTeams: Array<{ team_id: string | null; opponent_team_id: string | null; team_name: string | null }>;
  }): LeagueTeam[]; // sorted by name, case-insensitive
  /** Service-role read of everything buildLeagueTeams needs, for one league. Throws on a read failure. */
  export async function loadLeagueTeams(db: SupabaseClient, leagueId: string): Promise<LeagueTeam[]>;
  /** Active members only, for several leagues at once (organization home). Throws on a read failure. */
  export async function loadActiveLeagueTeamsByLeague(db: SupabaseClient, leagueIds: string[]): Promise<Map<string, LeagueTeam[]>>;
  /** Teams section: teams with a standings row in the season, plus active members when it is the current season. */
  export function teamsForSeason(teams: LeagueTeam[], seasonStandingIds: ReadonlySet<string>, isCurrentSeason: boolean): LeagueTeam[];
  /** The id to link a snapshot or game row to, or null (historical teams, roster records, unknown ids). */
  export function linkableTeamId(row: { team_id: string | null; opponent_team_id: string | null }, leagueOwnedIds: ReadonlySet<string>): string | null;
  export function leagueOwnedIdSet(teams: LeagueTeam[]): Set<string>;
  ```
- Rules (from spec §1): a league team is an app team or league-owned team that is an active member **or** has any snapshot row (`league_standings_snapshot`, `league_team_stat_snapshot`, any season/source) in the league. `linkableTeamId` returns `team_id` when set (as today), else `opponent_team_id` only when it is in `leagueOwnedIds`. `loadLeagueTeams` reads `league_members` (all rows of the league), `teams` by id, `opponent_teams` where `league_id = leagueId and linked_team_id is null and is_historical = false`, and the distinct team ids of the league's standings snapshot rows; app teams that appear only on snapshot rows take their name from `teams`, else the snapshot `team_name`.

- [ ] **Step 1: Write failing tests** for the pure functions:
  - `buildLeagueTeams` includes an active app member, an active league-owned member, an inactive member that has a snapshot row, and excludes an inactive member with no snapshot row; a snapshot `opponent_team_id` not in `leagueOwnedTeams` (historical) is excluded; result sorted by name.
  - `teamsForSeason` with `isCurrentSeason = true` returns standings teams ∪ active members; with `false` returns only standings teams.
  - `linkableTeamId({team_id:'a',opponent_team_id:null}, set())` → `'a'`; `({team_id:null,opponent_team_id:'o'}, new Set(['o']))` → `'o'`; historical `'h'` not in set → `null`.
- [ ] **Step 2: Run** `pnpm --filter web test -- league-teams` — expected FAIL.
- [ ] **Step 3: Implement** the pure functions, then the two loaders.
- [ ] **Step 4: Run the test** — expected PASS.
- [ ] **Step 5: Commit** `feat(league-home): one definition of a league's teams`.

### Task 4: Team page for both kinds, stats switch, rank, no-404

**Files:**
- Modify: `apps/web/src/lib/league-home/team-load.ts`
- Modify: `apps/web/src/app/l/[slug]/team/[teamId]/page.tsx`, `_components/TeamHero.tsx` (only if the hero needs the empty-season note)
- Modify: `apps/web/src/lib/services/league-home/load-league-team.ts`
- Test: `apps/web/src/lib/league-home/__tests__/team-load.test.ts` (extend), `apps/web/src/app/l/[slug]/team/[teamId]/__tests__/` (extend), `apps/web/src/lib/services/league-home/__tests__/league-home.test.ts` (extend)

**Interfaces:**
- Consumes: `loadLeagueTeams` (Task 3).
- Produces: `TeamStatPageData` ok-branch gains `kind: LeagueTeamKind`, `hasGames: boolean` (false when the season has no standings row with a game for the team), and `statsShown: boolean` (always true for app teams; `opponent_teams.stats_visible` for league-owned). When `statsShown` is false, `teamStats` is `[]` and `players` is `[]` (rows never read into the payload). Sponsors are added in Task 7.
- `computeTeamRank(standings, teamId)` now keys rows by `team_id ?? opponent_team_id` and ranks among **all** rows (`total` = all rows).

- [ ] **Step 1: Write failing tests**:
  - `computeTeamRank` with two app rows and one league-owned row: the league-owned team gets a rank and `total` is 3; an app team below it moves down one.
  - loader: a league-owned team id of this league with a standings row → ok, `kind: 'opponent_team'`, name from `opponent_teams`.
  - loader: a league-owned team with `stats_visible = false` and imported team/player rows → `teamStats` and `players` are `[]`; with `true` → present. (**Review Focus 5**; also assert `loadLeagueTeam`'s response `batting.rows` is empty.)
  - loader: an active member with no rows in the shown season → ok with 0-0 record, `hasGames: false` (was `notFound`).
  - loader: an app team that left the league but has a standings row in a past season → ok for that season.
  - loader: a team id of another league (no member row, no snapshot row here) → `notFound`; `getTeamMeta` for it → `teamName` is not the other league's name (**Review Focus 1**).
  - loader: a historical opponent team id with rows → `notFound`.
- [ ] **Step 2: Run** `pnpm --filter web test -- team-load league-home` — expected FAIL.
- [ ] **Step 3: Implement** in `getTeamStatPageData` / `getTeamMeta`: resolve the id through `loadLeagueTeams`; read snapshot rows by `team_id` or `opponent_team_id` per `kind`; name/logo from `teams` or `opponent_teams`; replace the "no rows → notFound" rule with "not a league team → notFound"; apply `statsShown`; use the new `computeTeamRank`.
- [ ] **Step 4: Update the page**: render `TeamStatPanel` and both tables only when `statsShown` and there is data; when `!hasGames` show "No games this season" under the hero. Update `loadLeagueTeam` to pass the empty tables through unchanged (no schema change needed).
- [ ] **Step 5: Run the tests** — expected PASS.
- [ ] **Step 6: Commit** `feat(league-home): team pages for league-owned teams`.

### Task 5: Promotions core — team owners

**Files:**
- Modify: `apps/web/src/lib/services/promotions/owner.ts`, `apps/web/src/lib/services/promotions/promotion-core.ts`
- Test: `apps/web/src/lib/services/promotions/__tests__/owner.test.ts` (create or extend), `…/__tests__/promotion-core.test.ts` (extend)

**Interfaces:**
- Produces:
  - `PromotionOwner = { kind: 'league' | 'organization' | 'team' | 'opponent_team'; id: string }`; `type TeamSponsorOwner = { kind: 'team' | 'opponent_team'; id: string }`; `isTeamOwner(owner): owner is TeamSponsorOwner`.
  - `promotionTable(owner, 'sponsorAds')` → `'team_sponsor_ads'` for team owners; `promotionTable(teamOwner, 'announcements')` throws `Error('Teams have no announcements.')`.
  - `ownerColumn` → `'team_id' | 'opponent_team_id'`; `ownerTable` → `'teams' | 'opponent_teams'`; `ownerNoun` → `'team'`; `promotionErrorArea` → `'team.sponsors'` (add the area to the ErrorLog area union).
  - `mediaPrefix(team owner, 'sponsorAds')` → `teams/<id>/ads/`; opponent team → `opponent-teams/<id>/ads/`.
  - `insertPromotionItem` for team owners calls `insert_team_sponsor_ad` (`p_owner_kind`, `p_owner_id`, `p_fields`, `p_max`, `p_actor`), mapping HINT `promotion_limit_reached` to the existing limit message ("A team can have at most 30 sponsor ads. Delete one first.").
  - `movePromotionRow` for team owners calls `move_team_sponsor_ad`.
  - `readPromotionsAdminView` for team owners reads only `sponsor_ads_display` and the sponsor ads; `announcements: []`, `announcementsDisplay: 'hidden'`.
  - `removePromotionMedia` details key `teamId` / `opponentTeamId` for team owners.

- [ ] **Step 1: Write failing tests**: each mapping above; `ownsOwnerMediaPath({kind:'team',id:T}, 'sponsorAds', 'teams/<T>/ads/a1.png')` → true; with `teams/<other>/ads/a1.png` → false; with `<leagueId>/ads/a1.png` → false (**Review Focus 4**); `promotionTable(team, 'announcements')` throws; `insertPromotionItem` with a mocked rpc error HINT `promotion_limit_reached` answers `conflict`.
- [ ] **Step 2: Run** `pnpm --filter web test -- promotions` — expected FAIL.
- [ ] **Step 3: Implement** the mappings and branches.
- [ ] **Step 4: Run** the promotions tests and the league/organization promotion service tests — expected PASS (league and organization behavior unchanged).
- [ ] **Step 5: Commit** `feat(promotions): team and league-owned team sponsor owners`.

### Task 6: Team sponsor services, gate and media upload

**Files:**
- Create: `apps/web/src/lib/services/teams/team-sponsors.ts`
- Modify: `apps/web/src/app/api/league/media/route.ts`
- Test: `apps/web/src/lib/services/teams/__tests__/team-sponsors.test.ts`, `apps/web/src/app/api/league/media/__tests__/` (extend)

**Interfaces:**
- Consumes: Task 2 schemas, Task 5 core, `loadFeaturesWithTier` (`lib/features/effective-features.ts`), `leaguePromotionsAllowed` (`lib/league-home/promotions.ts`), `authorizeLeagueStaff` (`lib/services/league-admin/authorize.ts`).
- Produces:
  ```ts
  export const TEAM_SPONSORS_PLAN_REQUIRED = "This team's plan doesn't include sponsors.";
  export const TEAM_SPONSORS_NO_LEAGUE = "Sponsors show on your team's page on your league's site. They're available once your team is in a league.";
  export type TeamSponsorsAdminView = PromotionsAdminView & { noLeague: boolean };
  export async function teamSponsorsAllowed(db, owner: TeamSponsorOwner): Promise<{ allowed: boolean; noLeague: boolean }>;
  export async function authorizeTeamSponsorRead(db, actorUserId, owner): Promise<ServiceResult<{ owner: TeamSponsorOwner }>>;
  export async function authorizeTeamSponsorWrite(db, actorUserId, owner): Promise<ServiceResult<{ owner: TeamSponsorOwner }>>;
  export async function loadTeamSponsorsAdmin(db, actorUserId, rawInput: unknown): Promise<ServiceResult<TeamSponsorsAdminView>>;
  export async function saveTeamSponsorAd(db, actorUserId, rawInput: unknown): Promise<ServiceResult<{ id: string }>>;
  export async function deleteTeamSponsorAd(db, actorUserId, rawInput: unknown): Promise<ServiceResult<{ id: string }>>;
  export async function moveTeamSponsorAd(db, actorUserId, rawInput: unknown): Promise<ServiceResult<{ id: string }>>;
  export async function setTeamSponsorDisplay(db, actorUserId, rawInput: unknown): Promise<ServiceResult<{ display: PromotionDisplay }>>;
  ```
- Rules: who and plan per Global Constraints. `authorizeTeamSponsorRead` = the same people, no plan check (the admin view lists items read-only when `allowed` is false). Writes: not a writer → `forbidden` "Only the team's coaches and league admins can manage its sponsors."; `noLeague` → `conflict` `TEAM_SPONSORS_NO_LEAGUE`; not allowed → `forbidden` `TEAM_SPONSORS_PLAN_REQUIRED`; a feature lookup answering `tier: null` for the team counts as not including `custom_branding` (as branding does). Delete and move use `readOwnItem`, which filters by owner.
- Media route: `fieldsSchema` takes exactly one of `leagueId`, `organizationId`, `teamId`, `opponentTeamId`; for the team fields `kind` must be `sponsorAds` (else 400); authorized by `authorizeTeamSponsorWrite`; path from `mediaPrefix`.

- [ ] **Step 1: Write failing tests** (mocked db like the organization promotion tests):
  - head coach of app team in a Free league with `custom_branding` → save ok; with neither feature → `forbidden` plan message; team in no league → `conflict` no-league message;
  - assistant coach ok; a parent or player → `forbidden`;
  - league admin of league X where the team is an active member → ok even when the team lacks `custom_branding` but X has `league_management`;
  - league admin of league X managing a team only in league Y → `forbidden` (**Review Focus 3**);
  - league-owned team: league admin of its league ok; a head coach of some app team → `forbidden`;
  - coach of team A deleting/moving an ad id of team B → `not_found`, no delete issued (**Review Focus 2**);
  - media route: `teamId` + `announcements` → 400; `teamId` + `leagueId` → 400; authorized coach → stored under `teams/<id>/ads/`.
- [ ] **Step 2: Run** `pnpm --filter web test -- team-sponsors media` — expected FAIL.
- [ ] **Step 3: Implement** the service and the route change.
- [ ] **Step 4: Run the tests** — expected PASS.
- [ ] **Step 5: Commit** `feat(teams): team sponsor services and upload`.

### Task 7: Sponsors on the team page (web and mobile response)

**Files:**
- Modify: `apps/web/src/lib/league-home/promotions.ts` (add `loadTeamSponsorAds`)
- Modify: `apps/web/src/lib/league-home/team-load.ts`, `apps/web/src/app/l/[slug]/team/[teamId]/page.tsx`
- Modify: `packages/shared/src/validation/league-home.ts` (`leagueTeamResponseSchema` gains optional `sponsorAds` and `promotionsChangeAt`)
- Modify: `apps/web/src/lib/services/league-home/load-league-team.ts`
- Test: `apps/web/src/lib/league-home/__tests__/promotions.test.ts` (extend), team page and league-home service tests (extend)

**Interfaces:**
- Consumes: `teamSponsorsAllowed` (Task 6), `buildBlocks` / `readRows` internals of `promotions.ts`.
- Produces: `loadTeamSponsorAds(db, owner: TeamSponsorOwner, display: string | null, now: Date): Promise<{ sponsorAds: LeagueHomePromotionBlock<LeagueHomeSponsorAd> | null; promotionsChangeAt: string | null }>` — null block when display is hidden, not allowed, or no current ad; a failure is reported as `team.sponsors` and gives null. `TeamStatPageData` ok-branch gains `sponsorAds` and `promotionsChangeAt`.

- [ ] **Step 1: Write failing tests**: `loadTeamSponsorAds` returns current ads only, in order, as a `constant` block; returns null when `display = 'hidden'`; null when `teamSponsorsAllowed` is false; `promotionsChangeAt` is the next start or end; the mobile `loadLeagueTeam` response carries `sponsorAds` and still parses with `leagueTeamResponseSchema`.
- [ ] **Step 2: Run** `pnpm --filter web test -- promotions team-load league-home` — expected FAIL.
- [ ] **Step 3: Implement** the loader; read the owner's `sponsor_ads_display` with the team row in `getTeamStatPageData`; render `<Sponsors block={data.sponsorAds} />` after `TeamStatPanel` (after the hero when the panel isn't shown) and `<PromotionRefresh changeAt={data.promotionsChangeAt} />`; add the optional schema fields and pass them in `loadLeagueTeam`.
- [ ] **Step 4: Run the tests** — expected PASS.
- [ ] **Step 5: Commit** `feat(league-home): show team sponsors on team pages`.

### Task 8: Sponsor management UI (coaches, league admins, platform admins)

**Files:**
- Modify: `apps/web/src/components/promotions/PromotionsManager.tsx` (sponsors-only mode, team copy)
- Create: `apps/web/src/components/promotions/TeamSponsorsManager.tsx` (client wrapper binding actions)
- Create: `apps/web/src/lib/team-sponsors/actions.ts` (server actions wrapping Task 6 services, `revalidatePath` of the calling page)
- Modify: `apps/web/src/app/(app)/teams/[teamId]/admin/page.tsx` (Sponsors section)
- Modify: `apps/web/src/app/(app)/league/admin/teams/[teamId]/page.tsx`, `apps/web/src/app/(app)/league/admin/opponent-teams/[opponentTeamId]/page.tsx`
- Modify: `apps/web/src/app/(app)/admin/organizations/[organizationId]/leagues/[leagueId]/teams/[teamId]/page.tsx`, `…/rosters/[opponentTeamId]/page.tsx`
- Test: `apps/web/src/components/promotions/__tests__/` (extend), `apps/web/src/lib/team-sponsors/__tests__/actions.test.ts`

**Interfaces:**
- Consumes: Task 6 services.
- Produces:
  - `PromotionsManager` props gain `kinds?: readonly PromotionKind[]` (default both); with `['sponsorAds']` only the sponsor list and its display choice render. `COPY.team`: `planLapsed` "This team's plan doesn't include sponsors, so they're hidden from the team page.", `sponsorAdsIntro` "Sponsor photos in “Our sponsors” on the team page. Each ad shows only between its dates.", `pageName` "team page". `COPY.opponent_team` = same as team.
  - `<TeamSponsorsManager owner={TeamSponsorOwner} initial={TeamSponsorsAdminView} />`; when `initial.noLeague` it renders only the `TEAM_SPONSORS_NO_LEAGUE` note.
  - Server actions: `saveTeamSponsorAdAction(input)`, `deleteTeamSponsorAdAction(owner, id)`, `moveTeamSponsorAdAction(owner, id, direction)`, `setTeamSponsorDisplayAction(owner, display)`, each answering `string | null` like the league actions.
- Placement: team admin page — a "Sponsors" section after Team Branding, for head coach, assistant coach, athletic director. League admin team page and opponent team page — a "Sponsors" card (no `/teams/*` links); the opponent team page only for league-owned teams. Platform admin team and roster pages — the same card. Each page loads with `loadTeamSponsorsAdmin` and omits the card when it answers `forbidden`.

- [ ] **Step 1: Write failing tests**: `PromotionsManager` with `kinds={['sponsorAds']}` renders no announcements heading; `TeamSponsorsManager` with `noLeague` renders the no-league note and no Add button; each action maps a service error to its message and `ok` to null.
- [ ] **Step 2: Run** `pnpm --filter web test -- PromotionsManager TeamSponsorsManager team-sponsors` — expected FAIL.
- [ ] **Step 3: Implement** the mode, wrapper, actions and the five page placements.
- [ ] **Step 4: Run the tests** — expected PASS; run `pnpm --filter web test -- no-raw-colors` — expected PASS.
- [ ] **Step 5: Commit** `feat(teams): manage team sponsors from team and league admin pages`.

### Task 9: League-owned team links and the Teams section (web)

**Files:**
- Modify: `apps/web/src/lib/league-home/load.ts` (standings rows, team leaderboard rows, recent games carry linkable ids; `LeagueHomeData` gains `teams: LeagueTeam[]`)
- Modify: `apps/web/src/lib/league-home/awards-public.ts` (link league-owned winners via `linkableTeamId` when the team has a standings or team stats row that season, as app teams do)
- Modify: `apps/web/src/app/l/[slug]/_components/StandingsTable.tsx`, `RecentUpcoming.tsx`
- Modify: `apps/web/src/lib/league-stats/load.ts` (player rows' `hasTeamPage` and team rows' link id from `linkableTeamId`), `apps/web/src/app/l/[slug]/stats/_components/TeamStatsTable.tsx` and `PlayerStatsTable.tsx` (link only when the row has a team page; today `TeamStatsTable` links every row, historical teams included)
- Create: `apps/web/src/app/l/[slug]/_components/TeamsSection.tsx`
- Modify: `apps/web/src/app/l/[slug]/page.tsx`
- Test: `apps/web/src/lib/league-home/__tests__/load.test.ts`, `apps/web/src/app/l/[slug]/_components/__tests__/` (extend)

**Interfaces:**
- Consumes: `loadLeagueTeams`, `teamsForSeason`, `linkableTeamId`, `leagueOwnedIdSet` (Task 3).
- Produces: `StandingsTable` links `linkableTeamId(row, leagueOwnedIds)` (prop `leagueOwnedIds: ReadonlySet<string>`); `RecentGame` gains optional `opponent_team_id: string | null` (set only when league-owned), and `RecentUpcoming` links it; team leaderboard rows set `teamId` from `linkableTeamId`; `<TeamsSection slug season teams divisions />` renders a grid of logo (`.logo-chip`) and name grouped by division (league order), "No teams yet." when empty, heading "Teams"; placed after every configured section, before `LeagueFooter`, always.

- [ ] **Step 1: Write failing tests**: on League Stats, a league-owned team row links and a historical team row is plain text; standings with a league-owned row renders a link to `/l/<slug>/team/<oppId>?season=…`; a historical row renders plain text; `TeamsSection` groups by division and shows "No teams yet." for none; the league home loader's `teams` for a past season excludes a member that didn't play it and for the current season includes a member with no games; the section renders when the league's `sections` omit standings.
- [ ] **Step 2: Run** `pnpm --filter web test -- league-home StandingsTable TeamsSection` — expected FAIL.
- [ ] **Step 3: Implement** the loader fields and components.
- [ ] **Step 4: Run the tests** — expected PASS.
- [ ] **Step 5: Commit** `feat(league-home): Teams section and links to league-owned teams`.

### Task 10: Teams under each league card on the organization home

**Files:**
- Modify: `apps/web/src/lib/organization-home/load.ts`, `apps/web/src/lib/organization-home/leagues.ts`
- Modify: `apps/web/src/app/o/[slug]/page.tsx`, `apps/web/src/app/o/[slug]/_components/LeagueButtons.tsx`
- Test: `apps/web/src/app/o/[slug]/_components/__tests__/LeagueButtons.test.tsx`, `apps/web/src/lib/organization-home/__tests__/` (extend)

**Interfaces:**
- Consumes: `loadActiveLeagueTeamsByLeague` (Task 3).
- Produces: `OrganizationHomeLeague` gains `visibility: string` and `teams: Array<{ id: string; name: string }> | null` (null = hidden from this viewer). `loadOrganizationHomeData(db, slug, now, isAuthed: boolean)` sets `teams` to null for a `signed_in` league when `!isAuthed`; a failed team read logs and gives null for every league. `LeagueButtons` renders, under each card's league link, `<details><summary>Teams (N)</summary>` with one link per team to `/l/<league slug>/team/<id>`; nothing when `teams` is null or empty.

- [ ] **Step 1: Write failing tests**: a signed-out visitor gets `teams: null` for a `signed_in` league and the list for a public one; a signed-in visitor gets both; `LeagueButtons` renders "Teams (2)" and two team links, and no disclosure when `teams` is null.
- [ ] **Step 2: Run** `pnpm --filter web test -- organization-home LeagueButtons` — expected FAIL.
- [ ] **Step 3: Implement**; the page reads the user with `createServerClient().auth.getUser()` and passes `isAuthed`.
- [ ] **Step 4: Run the tests** — expected PASS.
- [ ] **Step 5: Commit** `feat(organization-home): list each league's teams`.

### Task 11: Mobile — Teams list, league-owned teams, team sponsors

**Files:**
- Modify: `packages/shared/src/validation/league-home.ts` (`leagueHomeResponseSchema` gains optional `teams: Array<{ id: string; name: string; logoUrl: string | null; divisionName: string | null }>`; standings row `teamId` is the linkable id)
- Modify: `apps/web/src/lib/services/league-home/load-league-home.ts`
- Modify: `apps/mobile/app/(tabs)/more/league/home.tsx`, `apps/mobile/app/(tabs)/more/league/team/[teamId].tsx`
- Test: `apps/web/src/lib/services/league-home/__tests__/league-home.test.ts`, `apps/mobile/src/features/league/__tests__/` (extend)

**Interfaces:**
- Consumes: Task 9 loader `teams`, Task 7 `sponsorAds` on the team response.
- Produces: a "Teams" list at the end of the mobile league home (after the sections), each row calling the existing `openTeam(id)`; the team screen renders `<SponsorsBlock block={team.sponsorAds ?? null} />` after the team stats and hides the stats and tables when they are empty.

- [ ] **Step 1: Write failing tests**: `loadLeagueHome` response includes `teams` and a league-owned standings row with `teamId` set; the response parses with the schema; a mobile model or render test shows the Teams list and the sponsors block.
- [ ] **Step 2: Run** `pnpm --filter web test -- league-home` and `pnpm --filter mobile test -- league` — expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests** — expected PASS; `pnpm --filter mobile test -- no-raw-colors` — PASS.
- [ ] **Step 5: Commit** `feat(mobile): league teams list and team sponsors`.

### Task 12: Docs and full verification

**Files:**
- Modify: `CLAUDE.md` (glossary: extend **TeamStatPage** with league-owned teams, the stats switch, rank and no-404 rule; add **TeamSponsor**; add **LeagueTeams** definition or fold it into TeamStatPage; add `team.sponsors` to the ErrorLog area list; mention the Teams section under the league home and the organization home's team lists under **OrganizationHome**)

- [ ] **Step 1: Update CLAUDE.md** as listed.
- [ ] **Step 2: Run** `pnpm type-check`, `pnpm lint`, `pnpm test` — expected: all pass.
- [ ] **Step 3: Run** `~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md` and fix real findings (each fix committed).
- [ ] **Step 4: Commit** `docs: team pages, Teams section and team sponsors`.
