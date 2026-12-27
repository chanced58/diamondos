# Mobile My Profile Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A player views, edits, publishes and shares their recruiting profile in the app, and players and parents no longer see League, Tournaments and Facilities in More.

**Architecture:** A `player-profile` service holds load / create / update / visibility / career stats. The web server actions and new `/api/m/v1/players/:userId/*` routes are thin wrappers over it. The mobile screens are online-only react-query.

**Tech Stack:** Next.js 14, Supabase, zod (`@baseball/shared`), Expo Router, NativeWind, React Query, Jest.

**Spec:** `docs/superpowers/specs/2026-12-27-mobile-player-profile-design.md`

## Global Constraints

- No migration and no new native module.
- The three rows are hidden when the active team role is player or parent, or there is no active team.
- What the web form accepts today it still accepts; the web keeps last-write-wins.
- A failed Pro or profile read answers `failed`, never "no profile" or "not Pro".
- No price and no purchase link in the app.
- Themed classes only; colors for imperative props come from `useThemeColors()`.
- Stale edit message: `STALE_EDIT_MESSAGE`. Refused access answers `CANNOT_EDIT` = "You can't edit this profile."

## Review Focus

1. A profile that is `unlisted` (set by an admin or old data): reads as link-only, can be made private. (Task 5)
2. Rate stats with no at-bats (`NaN`): show `---`, never `null` or a failed parse. (Task 3)
3. A public profile whose Pro ended: `/p/` is a 404, so no Share, but Make private still works. (Task 5)
4. Numbers typed badly ("abc", SAT 1700): refused with the field's name, nothing cleared. (Tasks 1, 5)
5. A parent saves on the web while the player's form is open: refused, nothing overwritten. (Task 2)

---

### Task 1: Shared contract

**Files:** Create `packages/shared/src/validation/player-profile.ts` (+ export in `index.ts`), test `packages/shared/src/validation/__tests__/player-profile.test.ts`; modify `packages/database/src/queries/player-profiles.ts`.

**Produces:**
- `CANNOT_EDIT_PROFILE_MESSAGE`, `playerProfileFieldsSchema` / `PlayerProfileFields` (all optional: `handle, headline, bio, heightInches, weightLbs, gpa, satScore, actScore, targetMajors, sixtyYardDashSeconds, exitVelocityMph, pitchVelocityMph, popTimeSeconds, achievements`)
- `updatePlayerProfileSchema` (fields + `playerUserId`, `expectedUpdatedAt?`), `createPlayerProfileSchema` (`playerUserId, handle`), `setProfileVisibilitySchema` (`playerUserId, isPublic`), `playerProfileQuerySchema` (`playerUserId`, trimmed and lower-cased)
- `playerProfileResponseSchema` / `PlayerProfileResponse`: `{ profile | null, highlights, photos (with publicUrl), pro: { isPro, label, note }, firstName, lastName, suggestedHandle, publicUrl | null, lastEditedBy | null }`
- `careerStatsResponseSchema` / `CareerStatsResponse`: `{ career: line | null, seasons, imported }`, a line being `{ batting: StatCell[] | null, pitching: StatCell[] | null }`, `StatCell = { label, value }`
- `updateProfile(client, userId, update, expectedUpdatedAt?) → PlayerProfile | null` in `@baseball/database` (null: no row matched)

Limits are the column limits: GPA 0–5, SAT 400–1600, ACT 1–36, 60-yard under 100, pop time under 10, whole numbers 0–32767. Messages name the field ("SAT scores run 400–1600.").

- [ ] Tests: accepts null and blank fields; each limit refused with its message; `playerUserId` lower-cased; bad id gives `CANNOT_EDIT_PROFILE_MESSAGE`. Run, fail, implement, pass, commit.

### Task 2: Service, and web actions over it

**Files:** Create `apps/web/src/lib/services/player-profile/player-profile.ts`, `__tests__/player-profile.test.ts`; modify `apps/web/src/app/(app)/players/me/actions.ts`, its `actions-owner.test.ts`, `apps/web/src/lib/player-profile-load.ts`.

**Produces:** `loadPlayerProfile`, `createPlayerProfile`, `updatePlayerProfile(db, actor, input, { createMissing? })`, `setPlayerProfileVisibility`, all `(db, actorUserId, input) → ServiceResult`.

- `loadRecruitingProfileForEditor(db, ownerUserId, readStatus = getPlayerPro)`: the service passes a reader that throws.
- `createMissing` keeps the web behavior where an owner's first save creates the row; routes never pass it.
- [ ] Tests: owner and parent write with `updated_by`; stranger `forbidden` with no writes; taken handle `conflict`; stale edit `conflict`; missing row `not_found` "Create the profile first."; publishing without Pro `forbidden`; making private without Pro works; failed Pro read `failed`. Run, fail, implement, pass, existing action tests pass, commit.

### Task 3: Career stats loader

**Files:** Create `apps/web/src/lib/stats/load-career-stats.ts` (`loadCareerStats(db, userId, first, last) → LoadedCareerStats | null`), `apps/web/src/lib/stats/career-stat-cells.ts` (`battingCells`, `pitchingCells`), tests; modify `players/me/CareerStats.tsx`; add `loadPlayerCareerStats` to the service.

- [ ] Tests: NaN average gives `---`; ERA not finite gives `—`; a player with no games answers `{ career: null, seasons: [], imported: [] }`; stranger refused before any stat read. Run, fail, implement, pass, commit.

### Task 4: Routes

**Files:** Create `apps/web/src/app/api/m/v1/players/[userId]/profile/route.ts` (GET, POST 201, PATCH), `profile/visibility/route.ts` (PUT), `career-stats/route.ts` (GET); test `players/__tests__/profile-routes.test.ts`.

- [ ] Tests: 401 calls no service; the path's user id beats the body's. Run, fail, implement, pass, commit.

### Task 5: Mobile

**Files:** Create `apps/mobile/src/features/player-profile/{profile-api.ts, profile-form-model.ts, visibility.ts, ProfileScreen.tsx, ProfileForm.tsx, CareerStatsSection.tsx}`, screens `app/(tabs)/more/profile/{index,edit}.tsx`, `src/features/navigation/more-rows.ts`; modify `more/index.tsx`, `more/_layout.tsx`; tests beside each.

**Produces:** `isPlayerSomewhere(memberships)`, `showsTeamExtras(activeTeam)`; `visibilityState(profile, isPro) → { title, message, action, canShare }`.

- [ ] Tests: More rows for player, parent, coach, scorekeeper, no team, player on another team; form model (blank is null, "6,9" reads as 6.9 for comma keyboards, "abc" and 1700 refused with the field's name, one item per line); screen states (loading failure, create, not on plan, no Pro, unlisted, public, Share); a save sends `expectedUpdatedAt`. Run, fail, implement, pass, commit.

### Task 6: Docs and verification

- [ ] CLAUDE.md: PlayerPro, MobileNavigation, ErrorLog areas. Type-check, lint and full tests for shared, web and mobile. Look at the screens in a simulator in Light, Dark and Dugout. CodeRabbit review. Push and open a PR.
