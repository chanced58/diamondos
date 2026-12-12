# Rec League Registration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public, organization-wide registration form for rec leagues that routes each child to the right age league, tracks fees, and lands accepted players in League Players as free agents after admin review.

**Architecture:** New service-role-only tables (`registration_periods`, `registration_period_leagues`, `registration_questions`, `registration_submissions`, `registrations`) plus three SQL functions (`submit_registration`, `replace_registration_questions`, `accept_registration`) and a candidate finder. Pure age/answer logic and zod schemas live in `@baseball/shared`; services in `apps/web/src/lib/services/registration/` follow the `(db, actorUserId, input) → ServiceResult` pattern behind server actions and one public route `POST /api/registrations`. Custom questions are gated by a new organization-level feature `custom_registration_form` (Starter and Pro).

**Tech Stack:** Next.js 14 App Router, Supabase Postgres (plpgsql, pgTAP), zod, jest, Resend.

**Spec:** `docs/superpowers/specs/2026-12-11-rec-league-registration-design.md`

## Global Constraints

- Registration is on every plan; only the extra questions need `Feature.CUSTOM_REGISTRATION_FORM`, resolved for the **organization** (`loadOrganizationFeatures`), never a team.
- All new tables: RLS on, no policies, `revoke all … from anon, authenticated`; new functions `security definer`, `set search_path = public`, executable by `service_role` only.
- Nothing reaches `players` / `league_players` until an admin accepts. Nothing from a registration appears on a public page.
- Never write `game_events`.
- No raw hex or unthemed hues in `components/` or `app/` pages (`no-raw-colors` test); Light stays pixel-identical; no `dark:` variants.
- Limits: at most **6** players per submission, **30** questions per period, question label 1–200, waiver text ≤ 10 000, payment instructions ≤ 1000, admin note ≤ 500, league age range 3–99.
- Copy: closed form "Registration is closed."; plan refusal "This organization's plan doesn't include a custom registration form."; stale edit uses `STALE_EDIT_MESSAGE` (existing).
- Migrations must be applied to prod (after confirming the target with the user) before merging; regenerate or hand-edit `packages/database/src/types/supabase.ts` for every new table/column/function.
- Conventional Commits; end each commit with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Birthday on the age-as-of date, and Feb 29 birthdays** — a child born exactly N years before `age_as_of` is N; a Feb 29 child is a year older on Mar 1 in non-leap years. Test in Task 2.
2. **Double-click / network retry on submit** — the same `idempotencyKey` returns the first result and writes nothing new, and sends no second email. Tests in Tasks 3 and 6.
3. **Period closes (or is unpublished) between page load and submit** — `conflict` "Registration is closed.", nothing written. Test in Task 3 (SQL) and Task 6.
4. **Two admins acting on one registration at once** — the second accept/reject gets `conflict` (`registration_changed` / `registration_not_pending`), no second player is created. Tests in Tasks 4 and 7.
5. **Matched returning player mid-game or belonging to another organization's league** — accept refuses (`player_in_progress_game`, `player_in_other_organization`) and changes nothing. Tests in Task 4.

---

### Task 1: `custom_registration_form` feature

**Files:**
- Modify: `packages/shared/src/constants/tiers.ts` (enum `Feature`, `STARTER_FEATURES`)
- Modify: `packages/shared/src/constants/feature-catalog.ts` (`ROWS`, after `LEAGUE_MANAGEMENT`)
- Create: `supabase/migrations/20261224000000_custom_registration_form_feature.sql`
- Modify: `packages/shared/src/constants/__tests__/feature-catalog.test.ts`
- Modify: `packages/database/src/types/supabase.ts` only if it enumerates feature keys (check)

**Interfaces:**
- Produces: `Feature.CUSTOM_REGISTRATION_FORM = 'custom_registration_form'`, in Starter and Pro (so Pro via `...STARTER_FEATURES`), category `'league'`, label `'Custom registration form'`, description `'Add your own questions to the registration form.'`, sort order 210 (Player Pro moves to 220).

- [ ] **Step 1: Update the catalog test**

The matrix migration stays the source for the 21 original keys; the new migration adds one. Change the tests so:
```ts
expect(FEATURE_CATALOG).toHaveLength(22);
// 'should seed exactly the Feature keys': keys from 20261223000000 plus keys
// from 20261224000000's `insert into public.plan_features` equal Object.values(Feature).
// 'should set the tier maps…': STARTER_KEYS / expected starter set include 'custom_registration_form'.
// 'should give each feature the catalog label, category and order': rows from both
// migrations, later migration winning per key, equal the catalog (player_pro sortOrder 220).
expect(DEFAULT_TIER_FEATURES.free.has(Feature.CUSTOM_REGISTRATION_FORM)).toBe(false);
expect(DEFAULT_TIER_FEATURES.starter.has(Feature.CUSTOM_REGISTRATION_FORM)).toBe(true);
```

- [ ] **Step 2: Run it and see it fail**

Run: `pnpm --filter @baseball/shared test -- feature-catalog`
Expected: FAIL (no `CUSTOM_REGISTRATION_FORM`, length 21).

- [ ] **Step 3: Add the enum value, catalog row and migration**

Migration, in this order, mirroring `20261223000000` sections 2 and 4:
- `insert into public.plan_features (key, label, category, scope, description, sort_order) values` one row per line for `custom_registration_form` (210) **and** `player_pro` (220, unchanged otherwise), `on conflict (key) do update` as there.
- `insert into public.plan_feature_audit (actor, action, tier, feature, note)` `null, 'tier_feature_added', t, 'custom_registration_form', 'Rec league registration 2026-12-11'` for `starter` and `pro`.
- `insert into public.plan_tier_features (tier, feature) values ('starter','custom_registration_form'), ('pro','custom_registration_form') on conflict do nothing`.

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter @baseball/shared test -- feature-catalog` → PASS. Run `pnpm --filter web test -- pricing plan-features` → PASS (pricing builds from the catalog; fix any snapshot of feature counts there).

- [ ] **Step 5: Commit** — `feat(plans): add custom registration form feature`

---

### Task 2: Shared schemas and pure logic

**Files:**
- Create: `packages/shared/src/validation/registration.ts` (export from `validation/index.ts`)
- Create: `packages/shared/src/utils/registration.ts` (export from the utils index)
- Test: `packages/shared/src/utils/__tests__/registration.test.ts`, `packages/shared/src/validation/__tests__/registration.test.ts`

**Interfaces:**
- Produces (types and functions later tasks import from `@baseball/shared`):
```ts
export const REGISTRATION_MAX_PLAYERS = 6;
export const REGISTRATION_MAX_QUESTIONS = 30;
export const REGISTRATION_QUESTION_KINDS = ['short_text','long_text','single_choice','multi_choice','yes_no'] as const;
export type RegistrationQuestionKind = (typeof REGISTRATION_QUESTION_KINDS)[number];
export interface RegistrationQuestion { id: string; label: string; helpText: string | null; kind: RegistrationQuestionKind; options: string[]; required: boolean; leagueIds: string[] | null; }
export interface RegistrationAnswer { questionId: string; label: string; value: string | string[] | boolean; }
export interface AgeRange { ageMin: number | null; ageMax: number | null; }

export function ageOn(dateOfBirth: string, asOf: string): number;            // ISO dates, whole years
export function eligibleLeagueIds<T extends AgeRange & { leagueId: string }>(dateOfBirth: string, asOf: string, leagues: T[]): string[];
export function questionsForLeague(questions: RegistrationQuestion[], leagueId: string): RegistrationQuestion[];
export function checkAnswers(questions: RegistrationQuestion[], raw: Record<string, unknown>): { ok: true; answers: RegistrationAnswer[] } | { ok: false; error: string };

// zod
export const registrationPlayerSchema;      // firstName, lastName (1–60), dateOfBirth (YYYY-MM-DD, not in the future), gender?: 'female'|'male', periodLeagueId uuid, answers: Record<string, unknown> (default {})
export const registrationSubmissionSchema;  // periodId uuid, idempotencyKey uuid, parent {firstName,lastName,email,phone}, emergency {name,phone}, players: 1..6, waiverAccepted: literal(true), website?: string (honeypot)
export const registrationPeriodInputSchema; // periodId? uuid, organizationId uuid, seasonName 1–60, opensAt/closesAt ISO (closes > opens), timeZone, ageAsOf date, introText ≤ 2000 nullable, waiverText 1–10000, contactEmail email, contactPhone?, leagues: {leagueId uuid, isOffered boolean}[], expectedUpdatedAt?
export const registrationQuestionInputSchema; // id? uuid, label 1–200, helpText ≤ 300 nullable, kind, options (≥2 distinct, ≤20, each 1–100, for choice kinds; else []), required, leagueIds uuid[] | null
export const leagueRegistrationSettingsSchema; // leagueId, periodId, ageMin/ageMax int 3–99 nullable (min ≤ max), feeCents int ≥0 ≤ 100000 nullable, paymentInstructions ≤ 1000 nullable, capacity int 1–2000 nullable
export const registrationDecisionSchema;    // registrationId, expectedUpdatedAt, playerId? uuid|null (accept), note? ≤ 500
export const registrationPaidSchema;        // registrationId, paid boolean, expectedUpdatedAt
```

- [ ] **Step 1: Write the failing tests**

```ts
it('should count the birthday on the as-of date as a full year', () => {
  expect(ageOn('2016-05-01', '2026-05-01')).toBe(10);
  expect(ageOn('2016-05-02', '2026-05-01')).toBe(9);
});
it('should age a leap-day child on March 1 in a common year', () => {
  expect(ageOn('2016-02-29', '2027-02-28')).toBe(10);
  expect(ageOn('2016-02-29', '2027-03-01')).toBe(11);
});
it('should offer only leagues whose inclusive range holds the age, and every league with no range', () => {
  const leagues = [{ leagueId: '8U', ageMin: 7, ageMax: 8 }, { leagueId: '10U', ageMin: 9, ageMax: 10 }, { leagueId: 'any', ageMin: null, ageMax: null }];
  expect(eligibleLeagueIds('2016-05-01', '2026-05-01', leagues)).toEqual(['10U', 'any']);
});
it('should ask a question with leagueIds null of every league and a scoped one only of its leagues', ...);
it('should refuse a missing required answer, a choice outside the options, and ignore answers to unknown questions', () => {
  // error text: 'Answer "<label>".' / 'Choose one of the listed options for "<label>".'
});
it('should store each answer with the label it was answered under', ...);
// validation: 7 players → invalid; waiverAccepted false → invalid; dateOfBirth tomorrow → invalid;
// single_choice with one option → invalid; ageMin 11 ageMax 10 → invalid.
```

- [ ] **Step 2: Run them and see them fail** — `pnpm --filter @baseball/shared test -- registration` → FAIL (module not found).

- [ ] **Step 3: Implement** the functions and schemas above. `ageOn` compares month/day as integers (no `Date` time zones). `checkAnswers` trims text, drops empty optional answers, and for `yes_no` accepts booleans only.

- [ ] **Step 4: Run them** → PASS. Also `pnpm --filter @baseball/shared type-check`.

- [ ] **Step 5: Commit** — `feat(shared): registration schemas and age routing`

---

### Task 3: Registration tables and `submit_registration`

**Files:**
- Create: `supabase/migrations/20261224000001_registration.sql`
- Create: `supabase/tests/database/registration.test.sql`
- Modify: `packages/database/src/types/supabase.ts`

**Interfaces:**
- Produces tables (columns per spec "Data model", plus the following decided details):
  - `leagues.registration_age_min / registration_age_max smallint` (check 3–99, min ≤ max).
  - `registration_periods`: `id, organization_id → organizations on delete cascade, season_name, opens_at, closes_at (check closes_at > opens_at), time_zone, age_as_of date, intro_text, waiver_text, contact_email, contact_phone, status check in ('draft','published','archived') default 'draft', created_by, created_at, updated_at`. Partial unique index `registration_periods_one_published` on `(organization_id) where status = 'published'`.
  - `registration_period_leagues`: `id, period_id → cascade, league_id → leagues cascade, is_offered default true, fee_cents, payment_instructions, capacity, sort_order, updated_at`, unique `(period_id, league_id)`; guard trigger raising P0001 HINT `registration_league_not_in_organization` when the league's `organization_id` ≠ the period's.
  - `registration_questions`: `id, period_id → cascade, league_ids uuid[] null, label, help_text, kind, options text[] not null default '{}', required, sort_order`.
  - `registration_submissions`: `id, period_id, idempotency_key uuid unique not null, ip_hash text, parent_first_name, parent_last_name, parent_email, parent_phone, emergency_name, emergency_phone, waiver_accepted_at, waiver_sha256 text, created_at`.
  - `registrations`: `id, submission_id → cascade, period_league_id → cascade, first_name, last_name, date_of_birth, gender null check in ('female','male'), answers jsonb default '[]', status check in ('pending','accepted','rejected','withdrawn') default 'pending', waitlisted, paid default false, paid_marked_by, paid_marked_at, player_id → players on delete set null, decided_by, decided_at, admin_note, created_at, updated_at` (trigger-maintained `updated_at`; reuse the project's existing touch trigger function).
  - `create extension if not exists unaccent with schema extensions;`
- Produces functions (service role only):
  - `submit_registration(p_period_id uuid, p_idempotency_key uuid, p_ip_hash text, p_contact jsonb, p_players jsonb) returns jsonb` → `{"submissionId", "duplicate": bool, "registrations": [{"id","periodLeagueId","waitlisted"}]}`. `p_contact` keys: `parentFirstName, parentLastName, parentEmail, parentPhone, emergencyName, emergencyPhone, waiverSha256`. `p_players` items: `periodLeagueId, firstName, lastName, dateOfBirth, gender, answers` (answers already checked by the service).
  - `replace_registration_questions(p_period_id uuid, p_questions jsonb) returns void` — deletes and reinserts the period's questions in one transaction under `pg_advisory_xact_lock(hashtext('registration_questions:' || p_period_id))`; > 30 → 22023 HINT `registration_question_limit`.

`submit_registration` behavior, in order:
1. Same `p_idempotency_key` already stored → return that submission's result with `duplicate: true`.
2. Period row `for share`; not `published` or `now()` outside `[opens_at, closes_at)` → P0001 HINT `registration_closed`.
3. `p_ip_hash` not null and ≥ 10 submissions with it in the last hour → P0001 HINT `registration_rate_limited`.
4. `p_players` length not 1–6 → 22023 HINT `invalid_registration_input`.
5. Lock the referenced `registration_period_leagues` rows `for update` ordered by `id`; any not in this period or `is_offered = false` → P0001 HINT `registration_league_not_offered`.
6. Insert the submission, then each registration with `waitlisted = capacity is not null and (count of that period league's pending + accepted registrations, including ones inserted earlier in this call) >= capacity`.

- [ ] **Step 1: Write the pgTAP test** (`registration.test.sql`, style of `register-historical-league-player.test.sql`), asserting at least:
```sql
-- an anon / authenticated role can't select registrations (throws_ok 42501 or is_empty under set role)
-- the league guard: a period_league for a league of another organization throws HINT registration_league_not_in_organization
-- a second published period in one organization throws 23505
-- submit before opens_at, after closes_at, and on a draft period: throws_ok ... 'registration_closed' and writes no submission
-- submit with an unoffered league: registration_league_not_offered
-- a valid submit with two players returns duplicate false and two registrations
-- the same idempotency key again returns duplicate true and the registration count is unchanged
-- capacity 1: the second registration into that league comes back waitlisted true; 2 players in one submit into a capacity-1 league → [false, true]
-- the 11th submission from one ip_hash within an hour throws registration_rate_limited
-- replace_registration_questions with 31 questions throws registration_question_limit
```

- [ ] **Step 2: Run it and see it fail**

Database tests run in CI (`database` job) or locally against a reset stack; per the project's memory, do not start Docker. Push the branch and read the `database` job, or run them through the Supabase MCP only after the user confirms the target. Expected: FAIL (functions missing).

- [ ] **Step 3: Write the migration** as specified above.

- [ ] **Step 4: Run the database tests** → PASS.

- [ ] **Step 5: Update `supabase.ts` types** for the new tables, the two `leagues` columns and the functions; run `pnpm type-check` → PASS.

- [ ] **Step 6: Commit** — `feat(db): registration periods, registrations and submit_registration`

---

### Task 4: Accepting registrations and match candidates

**Files:**
- Create: `supabase/migrations/20261224000002_registration_accept.sql`
- Create: `supabase/tests/database/registration-accept.test.sql`
- Modify: `packages/database/src/types/supabase.ts`

**Interfaces:**
- Produces (service role only):
  - `registration_match_candidates(p_registration_ids uuid[]) returns table (registration_id uuid, player_id uuid, first_name text, last_name text, date_of_birth date, same_birthdate boolean, league_name text, team_name text)` — for each registration, up to 5 players (same-birthdate first, then by name) with `lower(extensions.unaccent(btrim(first_name)))` and last name equal to the registration's, `is_guest_only = false`, `date_of_birth = r.date_of_birth or date_of_birth is null`, and tied to the registration's organization: a `league_players` row in, or a `historical_player_game_stats` row of, a league with that `organization_id`. `league_name` = the name of one such league (newest `league_players.registered_at`), `team_name` = `players.team_id`'s team name.
  - `accept_registration(p_registration_id uuid, p_player_id uuid, p_actor uuid, p_expected_updated_at timestamptz) returns uuid` (the player id).

`accept_registration` behavior:
1. Lock the registration; missing → HINT `registration_not_found`; `updated_at` ≠ expected → `registration_changed`; status ≠ `pending` → `registration_not_pending`.
2. `p_player_id` null → insert `players` (first, last, dob, `team_id` null, `is_active` true) and `league_players (league_id, player_id, registered_by = p_actor)`.
3. `p_player_id` given → lock the player; missing → `player_not_found`; guest-only → `registration_match_guest`; registered in any league of another organization → `player_in_other_organization`; not tied to this organization (as the candidate rule) → `player_not_in_organization`; in an `in_progress` game lineup → `player_in_progress_game`. Then: if `team_id` is not null or an active `player_team_memberships` row exists, deactivate memberships (`left_at = now()`, `transfer_reason = 'registration'`), set `team_id = null`, insert a `release` `player_transfers` row (`league_id` = a league of this organization whose active `league_members` include the old team, else null; `initiated_by = p_actor`, `reason = 'New season registration'`). Set `is_active = true`, `date_of_birth = coalesce(date_of_birth, registration dob)`. Insert `league_players` `on conflict do nothing`.
4. Update the registration: `status 'accepted'`, `player_id`, `decided_by`, `decided_at`.
- All errors P0001 with the HINT above (`registration_*` / `player_*`), as the other league functions do.

- [ ] **Step 1: Write the pgTAP test** covering: new-player accept creates exactly one `players` + `league_players` row and leaves no membership (a free agent); a second accept of the same registration → `registration_not_pending`; a stale `p_expected_updated_at` → `registration_changed`; match a player on last season's team in this organization → membership inactive, `team_id` null, one `release` transfer, `league_players` row for the new league, old league's row kept; match a player already in this league → no duplicate `league_players`, accepted; match a player registered in another organization's league → `player_in_other_organization` and nothing changed; match a player in an in-progress game → `player_in_progress_game`; match a player with no tie to the organization → `player_not_in_organization`; dob filled only when null; candidates: same name + same dob ranks before same name + null dob, a different dob is excluded, "José" matches "Jose", a guest-only player is excluded.

- [ ] **Step 2: Run it and see it fail** (as Task 3 Step 2).

- [ ] **Step 3: Write the migration.**

- [ ] **Step 4: Run the database tests** → PASS. Also re-run `register-historical-league-player.test.sql` unchanged → PASS (that function is untouched).

- [ ] **Step 5: Update types; `pnpm type-check`** → PASS.

- [ ] **Step 6: Commit** — `feat(db): accept registrations and suggest returning players`

---

### Task 5: Organization and league admin settings services

**Files:**
- Create: `apps/web/src/lib/services/registration/registration-periods.ts`
- Create: `apps/web/src/lib/services/registration/league-registration-settings.ts`
- Create: `apps/web/src/lib/services/registration/errors.ts` (maps the SQL HINTs to `ServiceResult`)
- Test: `apps/web/src/lib/services/registration/__tests__/registration-periods.test.ts`, `…/league-registration-settings.test.ts` (fake db in the style of `league-admin/__tests__/award-fake-db.ts`)

**Interfaces:**
- Consumes: Task 2 schemas; `authorizeOrganizationAdmin(db, actor, orgId, { allowPlatformAdmin: true })`; `authorizeLeagueStaff(db, actor, leagueId, { requireAdmin, allowPlatformAdmin: true })`; `loadOrganizationFeatures(db, orgId)`; `planRefusal(Feature.CUSTOM_REGISTRATION_FORM)` (message must read "This organization's plan doesn't include a custom registration form." — add an organization variant to `plan-gate.ts` if `planRefusal` says "team").
- Produces:
```ts
// registration-periods.ts
export interface RegistrationPeriodView { id: string; seasonName: string; opensAt: string; closesAt: string; timeZone: string; ageAsOf: string; introText: string | null; waiverText: string; contactEmail: string; contactPhone: string | null; status: 'draft'|'published'|'archived'; updatedAt: string; leagues: { leagueId: string; name: string; isOffered: boolean; ageMin: number | null; ageMax: number | null }[]; questions: RegistrationQuestion[]; }
export interface OrganizationRegistrationAdmin { organization: { id: string; name: string; slug: string; autoCreated: boolean }; customFormAllowed: boolean; leagues: { id: string; name: string }[]; periods: RegistrationPeriodView[] }
export function loadOrganizationRegistrationAdmin(db, actorUserId, input: unknown /* {organizationId} */): Promise<ServiceResult<OrganizationRegistrationAdmin>>;
export function saveRegistrationPeriod(db, actorUserId, input: unknown): Promise<ServiceResult<{ periodId: string }>>;
export function setRegistrationPeriodStatus(db, actorUserId, input: unknown /* {periodId, status, expectedUpdatedAt} */): Promise<ServiceResult<{ status: string }>>;
export function saveRegistrationQuestions(db, actorUserId, input: unknown /* {periodId, questions} */): Promise<ServiceResult<{ count: number }>>;
// league-registration-settings.ts
export interface LeagueRegistrationSettings { leagueId: string; periodId: string; ageMin: number | null; ageMax: number | null; feeCents: number | null; paymentInstructions: string | null; capacity: number | null; updatedAt: string }
export function saveLeagueRegistrationSettings(db, actorUserId, input: unknown): Promise<ServiceResult<LeagueRegistrationSettings>>;
// errors.ts
export function registrationRpcFailure(area: string, error: PostgrestError, context: Record<string, unknown>): ServiceResult<never>;
```

- [ ] **Step 1: Write the failing tests**:
  - a non-admin gets `not_found`; an organization admin and a platform admin pass.
  - `saveRegistrationPeriod` writes the period row and one `registration_period_leagues` row per league; an edit with a stale `expectedUpdatedAt` → `conflict` `STALE_EDIT_MESSAGE`; a league of another organization → `invalid`.
  - publishing while another period is published (23505) → `conflict` "Another registration period is open. Close it first."
  - `saveRegistrationQuestions` without the feature → `forbidden` with the organization message and no RPC call; with it → calls `replace_registration_questions` with the questions in order.
  - `saveLeagueRegistrationSettings` by a league manager → `forbidden`; writes the age range to `leagues` and fee/instructions/capacity to the period league; a league not in the period → `not_found`.
  - `registrationRpcFailure` maps `registration_closed` → `conflict` "Registration is closed.", `registration_rate_limited` → `conflict` "Too many registrations from this connection. Try again in an hour.", `registration_changed` → `conflict` `STALE_EDIT_MESSAGE`, `registration_not_pending` → `conflict` "This registration was already decided.", `player_in_other_organization` → `conflict` "This player belongs to a league outside this organization.", `player_in_progress_game` → `conflict` "This player is in a game in progress. Try again after it ends.", `player_not_in_organization` / `registration_match_guest` → `invalid` "Choose one of the suggested players.", anything else → reported (`reportError(area…)`) `failed`.

- [ ] **Step 2: Run and see them fail** — `pnpm --filter web test -- services/registration` → FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run them** → PASS.

- [ ] **Step 5: Commit** — `feat(registration): period and league settings services`

---

### Task 6: Public form loader, submit service, route and email

**Files:**
- Create: `apps/web/src/lib/services/registration/public-registration.ts`
- Create: `apps/web/src/lib/services/registration/registration-email.ts`
- Create: `apps/web/src/app/api/registrations/route.ts`
- Test: `apps/web/src/lib/services/registration/__tests__/public-registration.test.ts`, `…/registration-email.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 3, 5 (`registrationRpcFailure`).
- Produces:
```ts
export interface PublicRegistrationForm {
  organization: { id: string; name: string; slug: string; autoCreated: boolean };
  state: 'open' | 'upcoming' | 'closed';          // upcoming: published, opens later
  period: { id: string; seasonName: string; opensAt: string; closesAt: string; timeZone: string; ageAsOf: string; introText: string | null; waiverText: string; contactEmail: string; contactPhone: string | null } | null; // null when closed with nothing upcoming
  leagues: { periodLeagueId: string; leagueId: string; name: string; ageMin: number | null; ageMax: number | null; feeCents: number | null; paymentInstructions: string | null; waitlistOnly: boolean }[];
  questions: RegistrationQuestion[];               // [] unless the organization has CUSTOM_REGISTRATION_FORM
}
export function loadPublicRegistrationForm(db, organizationId: string): Promise<ServiceResult<PublicRegistrationForm>>;
export function submitRegistration(db, input: unknown, meta: { ipHash: string | null }): Promise<ServiceResult<{ submissionId: string; duplicate: boolean; registrations: { id: string; leagueName: string; playerName: string; feeCents: number | null; waitlisted: boolean }[] }>>;
export function sendRegistrationConfirmation(input: { to: string; replyTo: string; organizationName: string; seasonName: string; players: { playerName: string; leagueName: string; feeCents: number | null; paymentInstructions: string | null; waitlisted: boolean }[] }): Promise<void>;
```
- Route `POST /api/registrations`: body as `registrationSubmissionSchema`; honeypot `website` filled → `200 { success: true }` and nothing written; `ipHash = HMAC-SHA256(INTERNAL_JOB_SECRET, first x-forwarded-for address)` (null without either); service-role client as `/api/leads`; responds with `serviceResponse(result)`.

- [ ] **Step 1: Write the failing tests**:
  - `loadPublicRegistrationForm`: closed with no published period → `state 'closed'`, `period null`; published opening tomorrow → `upcoming`; open → leagues only `is_offered`, `waitlistOnly` true when pending + accepted ≥ capacity; questions empty when the organization lacks the feature even though rows exist.
  - `submitRegistration`: a child whose age fits no chosen league → `invalid` "<First> isn't in the age range for <League>."; with the feature, a missing required answer → `invalid`; without it, answers are dropped before the RPC (`p_players[i].answers` is `[]`); RPC `registration_closed` → `conflict` "Registration is closed." and no email; success calls `sendRegistrationConfirmation` once with every player; `duplicate: true` result sends no email; a failed send is reported as `registration.email` and the result is still ok; `waiverSha256` is the hex SHA-256 of the period's waiver text.
  - `sendRegistrationConfirmation`: skipped without `RESEND_API_KEY`; HTML escapes names (`<b>` stays literal); fees formatted `$85.00`, total line summed; waitlisted players say "Waitlist".

- [ ] **Step 2: Run and see them fail.**

- [ ] **Step 3: Implement.** Move `escapeHtml` from `api/leads/route.ts` into `apps/web/src/lib/email/escape-html.ts` and import it from both.

- [ ] **Step 4: Run them** → PASS; `pnpm --filter web test -- leads` still PASS.

- [ ] **Step 5: Commit** — `feat(registration): public form loader and submission`

---

### Task 7: Review services and CSV

**Files:**
- Create: `apps/web/src/lib/services/registration/registration-review.ts`
- Create: `apps/web/src/lib/registration/registration-csv.ts` (pure)
- Test: `apps/web/src/lib/services/registration/__tests__/registration-review.test.ts`, `apps/web/src/lib/registration/__tests__/registration-csv.test.ts`

**Interfaces:**
- Consumes: Tasks 4, 5.
- Produces:
```ts
export interface RegistrationRow { id: string; status: 'pending'|'accepted'|'rejected'|'withdrawn'; waitlisted: boolean; paid: boolean; paidMarkedAt: string | null; firstName: string; lastName: string; dateOfBirth: string; age: number; gender: string | null; parent: { firstName: string; lastName: string; email: string; phone: string }; emergency: { name: string; phone: string }; answers: RegistrationAnswer[]; submittedAt: string; updatedAt: string; playerId: string | null; adminNote: string | null; possibleDuplicate: boolean; candidates: { playerId: string; name: string; dateOfBirth: string | null; sameBirthdate: boolean; leagueName: string | null; teamName: string | null }[] }
export interface LeagueRegistrationAdmin { league: { id: string; name: string; organizationId: string; isOrganizationAdmin: boolean; automaticOrganization: boolean }; periods: { id: string; seasonName: string; status: string }[]; periodId: string | null; settings: LeagueRegistrationSettings | null; questions: RegistrationQuestion[]; rows: RegistrationRow[]; isAdmin: boolean }
export function loadLeagueRegistrationAdmin(db, actorUserId, input: unknown /* {leagueId, periodId?} */): Promise<ServiceResult<LeagueRegistrationAdmin>>;
export function acceptRegistration(db, actorUserId, input: unknown /* registrationDecisionSchema */): Promise<ServiceResult<{ playerId: string }>>;
export function rejectRegistration(db, actorUserId, input: unknown): Promise<ServiceResult<true>>;
export function withdrawRegistration(db, actorUserId, input: unknown): Promise<ServiceResult<true>>;
export function setRegistrationPaid(db, actorUserId, input: unknown): Promise<ServiceResult<true>>;
export function deleteRegistration(db, actorUserId, input: unknown /* {registrationId} */): Promise<ServiceResult<true>>;
export function loadRegistrationContactForPlayer(db, actorUserId, input: unknown /* {leagueId, playerId} */): Promise<ServiceResult<{ parentName: string; parentEmail: string; parentPhone: string } | null>>;
export function registrationsCsv(rows: RegistrationRow[], questions: RegistrationQuestion[]): string;
```
- Rules: managers read (`loadLeagueRegistrationAdmin`, `isAdmin: false`), every write needs a league admin (`requireAdmin: true, allowPlatformAdmin: true`) and the registration must belong to that league (else `not_found`). `periodId` defaults to the published period, else the newest. `possibleDuplicate`: another non-rejected registration in the same period with the same normalized name and birthdate. Reject/withdraw only from `pending` (accepted → `conflict`); paid toggles on any non-rejected; delete only `rejected` / `withdrawn` (else `conflict` "Only rejected or withdrawn registrations can be deleted."), then deletes the submission if it has no registrations left. Every write except delete checks `updated_at = expectedUpdatedAt` in the update's `where` and returns `conflict` `STALE_EDIT_MESSAGE` when no row changed.

- [ ] **Step 1: Write the failing tests** for each rule above, plus: `acceptRegistration` passes `p_player_id` through and maps the HINTs via `registrationRpcFailure`; a match with a player not among the registration's candidates is still sent (the database decides); `registrationsCsv` has a header row `Status,Waitlisted,Paid,First name,Last name,Birthdate,Age,Gender,Parent first name,Parent last name,Parent email,Parent phone,Emergency contact,Emergency phone,Submitted` followed by one column per question label, quotes values with commas/quotes/newlines, joins multi-choice answers with `; `, writes yes/no as `Yes`/`No`, and prefixes values starting with `=`, `+`, `-`, `@` with `'` (CSV injection).

- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them** → PASS.
- [ ] **Step 5: Commit** — `feat(registration): review, accept and export services`

---

### Task 8: Public registration pages

**Files:**
- Create: `apps/web/src/components/registration/RegistrationForm.tsx` (client)
- Create: `apps/web/src/components/registration/RegistrationConfirmation.tsx`
- Create: `apps/web/src/components/registration/RegisterBanner.tsx`
- Create: `apps/web/src/components/registration/register-page.tsx` (server helper rendering form/closed/upcoming for an organization id)
- Create: `apps/web/src/app/o/[slug]/register/page.tsx`
- Create: `apps/web/src/app/l/[slug]/register/page.tsx`
- Modify: `apps/web/src/app/o/[slug]/page.tsx`, `apps/web/src/app/l/[slug]/page.tsx` (banner)
- Test: `apps/web/src/components/registration/__tests__/RegistrationForm.test.tsx`

**Interfaces:**
- Consumes: `loadPublicRegistrationForm`, `eligibleLeagueIds`, `questionsForLeague`, `registrationSubmissionSchema`, `POST /api/registrations`.

Routing: `/o/[slug]/register` 404s for an unknown or automatic organization (as `/o/[slug]`). `/l/[slug]/register` 404s for an unknown league or one the league page's visibility gate hides; when the league's organization is real it redirects to `/o/<org slug>/register`; otherwise it renders the form for its organization. `RegisterBanner` ("Register for <season>" → the register URL) renders on both home pages only while `state === 'open'`; it isn't a league-home section (mobile parses sections strictly).

Form behavior: one page as sketched in the spec ("Public page"); the league picker lists `eligibleLeagueIds` for the entered birthdate, preselects when exactly one fits, and when none fits shows "No league fits this birthdate. Contact <contactEmail>."; waitlist-only leagues are labeled "Waitlist"; the fee summary shows each fee and the total (`$0` leagues show "No fee"); "Add another player" hidden at 6; the idempotency key is created once per form mount (`crypto.randomUUID()`) and reused on retry; the honeypot `website` input is visually hidden and `tabIndex={-1}`, `autoComplete="off"`; server errors show in a `role="alert"`; success swaps to `RegistrationConfirmation`. Themed classes only.

- [ ] **Step 1: Write the failing component tests**: picker offers only fitting leagues and preselects a single fit; no fit shows the contact message; a league question appears only after its league is chosen; adding a 6th player hides the button; submit posts one body with the same `idempotencyKey` on a retry after a network error; the total sums the chosen leagues' fees; a 409 response's error appears in the alert.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement the components and pages.**
- [ ] **Step 4: Run** `pnpm --filter web test -- registration no-raw-colors` → PASS.
- [ ] **Step 5: Commit** — `feat(registration): public registration pages`

---

### Task 9: Admin pages, sidebar and docs

**Files:**
- Create: `apps/web/src/components/registration/RegistrationPeriodEditor.tsx`, `RegistrationQuestionsEditor.tsx`, `LeagueRegistrationSettingsCard.tsx`, `RegistrationQueue.tsx`, `RegistrationDrawer.tsx`
- Create: `apps/web/src/app/(app)/organization/[orgSlug]/registration/page.tsx`, `…/registration/actions.ts`
- Create: `apps/web/src/app/(app)/league/admin/registration/page.tsx`, `…/actions.ts`, `…/export/route.ts` (GET CSV)
- Modify: `apps/web/src/lib/workspace/sidebar-menu.ts` (league menu after Awards: `...(isAdmin ? [link(at('/league/admin/registration'), 'Registration', 'team')] : [])`; organization menu after Home page: `link(`/organization/${slug}/registration`, 'Registration', 'team')`)
- Modify: `apps/web/src/lib/workspace/workspace-paths.ts` (`ADMIN_ONLY_LEAGUE_PATHS` add `'/league/admin/registration'`)
- Modify: `apps/web/src/app/(app)/league/admin/players/[playerId]/page.tsx` (parent contact line from `loadRegistrationContactForPlayer`)
- Modify: `CLAUDE.md` (glossary **Registration**, Database list entries for `20261224000000`–`20261224000002`, ErrorLog area `registration.email`, **PlanMatrix**/**PlanFeature** mention of the new feature)
- Test: `apps/web/src/lib/workspace/__tests__/sidebar-menu.test.ts`, `…/workspace-paths.test.ts`, `apps/web/src/components/registration/__tests__/RegistrationQueue.test.tsx`

**Interfaces:**
- Consumes: every service from Tasks 5 and 7; server actions are thin wrappers (`revalidatePath` of the page).

Page behavior:
- Organization page (real organizations; automatic ones redirect to their league's registration page): period list, `RegistrationPeriodEditor` (offered leagues with their age ranges read-only), `RegistrationQuestionsEditor` when `customFormAllowed`, else the note "Custom questions are included on Starter and Pro plans." and the public link.
- League page (`resolveAdminLeague(…, { preferAdmin: true })` as the Awards page): period select; `LeagueRegistrationSettingsCard` (age range, fee in dollars, payment instructions, capacity) for admins; when `automaticOrganization && isOrganizationAdmin`, the period and question editors render here too; `RegistrationQueue` with status/paid/waitlisted filters, paid toggle, Accept (radio list: each candidate, or "New player"; no candidates → one-click Accept), Reject/Withdraw with optional note, Delete (confirm dialog naming the player and saying it can't be undone) on rejected/withdrawn rows, "Possible duplicate" and "Waitlist" badges, an "Export CSV" link to `export?leagueId=&periodId=` (GET, cookie user, `text/csv`, `Content-Disposition: attachment; filename="registrations-<league slug>-<season>.csv"`), and `RegistrationDrawer` with contacts and answers. Managers see the queue read-only.

- [ ] **Step 1: Write the failing tests**: sidebar shows Registration to league admins and not managers; organization menu has Registration; `/league/admin/registration` is admin-only; `RegistrationQueue` shows candidates as choices with "same name, no birthdate on file" for no-birthdate ones, sends the chosen `playerId` (or null for New player) with `expectedUpdatedAt`, hides Delete on pending rows, and renders the error of a `conflict` result.
- [ ] **Step 2: Run and see them fail.**
- [ ] **Step 3: Implement pages, components, actions, export route, sidebar, paths and the player-page line; update CLAUDE.md.**
- [ ] **Step 4: Verify** — `pnpm --filter web test`, `pnpm type-check`, `pnpm lint` → all PASS. Then run the web app (`pnpm dev:web`) and walk through: create and publish a period, set a league's age range and fee, submit the public form for two siblings, accept one as new and one against a seeded returning player, toggle paid, export CSV. Note anything not exercisable locally (sign-in is blocked locally per the project's memory; drive the services by script if so) in the PR.
- [ ] **Step 5: Commit** — `feat(registration): admin pages and sidebar`
- [ ] **Step 6: Run CodeRabbit** (`~/.local/bin/coderabbit review --agent --committed --base main -c CLAUDE.md`) and fix real findings in a follow-up commit.
