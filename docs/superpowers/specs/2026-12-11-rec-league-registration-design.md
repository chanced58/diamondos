# Recreational League Registration — Design

Date: 2026-12-11
Status: draft, awaiting approval (builder check done)

## Why

Recreational programs register players today with a Google Form or a paper
form. Someone then retypes every child into a spreadsheet and into InningLink
by hand. This feature replaces that: a family fills out one public form, and
the league ends up with its players in League Players, routed to the right
age league, with fee status tracked, and nothing retyped.

Success: a rec organization can stop using its Google Form for a season.
Every registration reaches the right age league, the admin can tell who has
paid, and accepted players are free agents ready to be placed on teams with
the tools that exist today.

## Who

- **Registrants**: a parent or guardian registering one or more children, or
  an adult registering themselves in an adult rec league. They have **no
  InningLink account** and need none (accounts stay invite-only; see
  **InviteOnlySignupTrigger**).
- **Organization admins** open and configure a registration period for the
  organization.
- **League admins** (organization admins included, through their derived
  seats) configure their league's part, review its registrations, match
  returning players, accept or reject, and mark payment.

## Goals

1. A public registration page per organization, open during a registration
   period, that routes each child to the right age league by birthdate.
2. One submission can register several children (siblings) under one
   parent contact.
3. Fixed core fields the app relies on, on every plan. On a paid plan the
   organization can customize the form with its own extra questions, each
   asked of every player or only of players in chosen leagues.
4. Fee display with payment instructions, and per-registration paid /
   unpaid tracking by admins. No card processing.
5. An admin review step: every registration starts **pending**. Accepting
   either creates a new player or attaches the registration to an existing
   player record (a returning player) that the app suggests and the admin
   confirms. The accepted player becomes a **FreeAgent** in that league.
6. A confirmation email to the registrant.

## Non-goals (this version)

- Online payment (Stripe or otherwise), refunds, payouts.
- Sibling discounts or family maximums. Fees are flat per child and summed;
  admins handle any family deal by hand when marking paid. *(User's
  choice.)*
- Teams registering as a unit.
- Drafts, auto-balancing teams, tryout scheduling.
- Mobile screens. The public form and the admin pages are web only. The
  mobile app sees accepted players through League Players as it does today.
- Registrant accounts, saved profiles, or a "my registrations" page.
- A general-purpose form builder.

## Anti-goals (failure even if it works)

- A family attaching their registration to an existing player record on
  their own. Matching is always an admin decision, since a wrong match
  merges two children's histories.
- Exposing minors' data. Birthdates, contact details and answers are read
  only through the service role by admins of the league the registration
  belongs to. Nothing from a registration appears on a public page.
- Junk public submissions landing in League Players. Nothing reaches
  `players` or `league_players` until an admin accepts it.
- Light theme changes or raw colors (the `no-raw-colors` tests apply).

## Constraints from the existing system

- Every league has an organization (`leagues.organization_id` NOT NULL). A
  one-league setup has an **automatic** organization, whose `/o/[slug]` page
  404s (**OrganizationHome**).
- Free agents already exist: a `league_players` row with
  `players.team_id IS NULL` and no active membership. League admins place
  them with `transferLeaguePlayer` (`lib/services/league-admin/league-players.ts`).
- `fn_create_league_player` creates a player plus its `league_players` row
  but requires the actor to be a league admin.
  `fn_register_historical_league_player` registers an existing `players`
  record. Accepting a registration needs one of these two paths, or a new
  function covering both.
- Leagues have **no age settings** today. They are new.
- `players.date_of_birth` is FERPA-sensitive PII.
- Service pattern: `(db, actorUserId, input) → ServiceResult`, zod schemas in
  `packages/shared/src/validation/`, web server actions as thin wrappers
  (**MobileApiLayer**).
- Public writes without an account have precedent: `POST /api/leads`
  (honeypot field, Resend email, skipped without `RESEND_API_KEY`).
- Tables holding PII follow the house pattern: RLS on, no policies, service
  role only.
- Migrations must be applied to prod before the web code merges (merging to
  main auto-deploys).

## Approaches considered

**A. Built-in registration feature (chosen).** An organization-level
registration period with per-league settings, a public page, and an admin
review queue whose accepted registrations become free agents. It's the most
work, but it's the only option that does age routing, returning-player
matching and fee tracking in one place, and those are why families would
leave Google Forms.

**B. Keep Google Forms and import its CSV into League Players.** A fraction
of the work, reusing **RosterEntry** parsing. Rejected: families still use
Google Forms, and there's no routing, fee tracking or review. It removes the
retyping but not the problem.

**C. A general form builder with registration built on top.** Rejected: far
bigger, and the app needs to count on birthdate and parent email for routing
and matching.

Chosen by the user: **A**.

## Design

### Data model (new migration)

Names are proposals; the builder may adjust them.

**League age settings**, as new columns on `leagues`:
- `registration_age_min smallint null`, `registration_age_max smallint null`
  (inclusive, in whole years). Both null means any age.
- The **age-as-of date** belongs to the registration period, not the league
  (below), since one organization uses one cutoff for all its age leagues.

**`registration_periods`**: one per organization per season.
- `organization_id`, `season_name` (text, e.g. "Spring 2027"; matched to
  `leagues.current_season` by the admin, not enforced),
  `opens_at`, `closes_at` (timestamptz), `time_zone`,
  `age_as_of date` (the date a child's age is computed on, e.g. May 1),
  `waiver_text text` (required, ≤ 10 000), `intro_text text null`,
  `contact_email text` (required) and `contact_phone text null`: shown when
  no league fits a child's age and on the confirmation, and used as the
  email's reply-to. *(Our call: `organizations` has no contact columns, and
  an automatic organization has no page to edit them on, so they live on the
  period.)*
  `status` (`draft` / `published` / `archived`), timestamps.
- At most one `published` period per organization at a time (partial unique
  index).
- Accepting registrations requires `status = 'published'` and
  `opens_at <= now() < closes_at`.

**`registration_period_leagues`**: a league's part in a period.
- `period_id`, `league_id` (league must belong to the period's
  organization), `is_offered boolean`, `fee_cents integer null`,
  `payment_instructions text null` (≤ 1000), `capacity integer null`,
  `sort_order`.
- **Capacity:** when set, registrations past it are accepted into the queue
  with `waitlisted = true`. The admin still decides. *(Builder's call how
  it's shown.)*

**`registration_questions`**: the organization's extra questions for one
period (paid plans only; see Plan gating).
- `period_id`, `league_ids uuid[] null` (null = asked of every player; else
  only of players registering into one of those leagues), `label` (1–200), `help_text`, `kind`
  (`short_text` / `long_text` / `single_choice` / `multi_choice` /
  `yes_no`), `options text[]` (for choice kinds), `required boolean`,
  `sort_order`. At most 30 per period.
- Editing a question after registrations exist keeps old answers as they
  were. Answers store the label they were answered under.

**`registration_submissions`**: one per form submit (one family).
- `period_id`, parent/guardian first and last name, email, phone,
  emergency contact name and phone, `waiver_accepted_at`, the waiver text
  hash or version accepted, `submitted_ip_hash` (for abuse review only),
  `created_at`.

**`registrations`**: one per child per submission.
- `submission_id`, `period_league_id`, player first and last name,
  `date_of_birth`, optional gender, optional shirt size? (**no**: leagues add
  those as questions), `answers jsonb` (`[{questionId, label, value}]`),
  `status` (`pending` / `accepted` / `rejected` / `withdrawn`),
  `waitlisted boolean`, `paid boolean default false`, `paid_marked_by`,
  `paid_marked_at`, `player_id uuid null` (set on accept),
  `decided_by`, `decided_at`, `admin_note text null`.
- RLS on, no policies, for all of the above. Service role only.

### Age routing (pure, in `@baseball/shared`)

`ageOn(dateOfBirth, asOf)` returns whole years.
`eligibleLeagues(dateOfBirth, period, offeredLeagues)` returns the offered
leagues whose `[age_min, age_max]` contains that age. The form shows only
those. When exactly one fits, it's preselected. When none fits, the form says
so and gives the organization's contact. A league with no age range always
fits. The server re-runs the same check on submit. Tests cover cutoff-day
boundaries and leap-day birthdays.

### Public page

- URL: `/o/[slug]/register` for a real organization. For a league in an
  automatic organization: `/l/[slug]/register`, rendering the same form
  for its organization's period. The organization home and the league home
  show a "Register for <season>" button while a period is open.
- Without an open period: "Registration is closed", with the next opening
  date when a published period opens later.
- Form, one page:
  - Parent/guardian: first, last, email, phone.
  - Emergency contact: name, phone.
  - Player block, repeatable ("Add another player", at most 6): first, last,
    birthdate → league picker (eligible leagues only) → the period's
    questions that apply to that league (custom form only) → its fee and
    payment instructions.
  - Fee summary: each player's fee and the total, with the payment
    instructions. Shown only, never charged.
  - Waiver: the period's text in a scroll box and a required checkbox
    ("I am the parent or legal guardian, or the player is 18 or older, and I
    agree").
  - Submit.
- Light theme follows the public pages' theming (**PublicThemeToggle**); no
  Light island needed.
- After submit: a confirmation page listing each player, league, fee and
  payment instructions, and saying the league will confirm placement.
- **Abuse:** a honeypot field as `/api/leads` uses, a per-IP rate limit
  (builder's call on the mechanism; storing only an IP hash), and server-side
  validation of everything with the shared zod schema.

### Submitting

`POST /api/registrations` (public, no auth) → service
`submitRegistration(db, input)` (service role):
1. Validates with `registrationSubmissionSchema` (shared).
2. Loads the period. Refuses (`conflict`, "Registration is closed.") unless
   it's published and open.
3. For each player: checks the league is offered in the period and the age
   fits. When the organization's plan includes the custom form, answers are
   validated against the period's questions that apply to that league
   (required present, choices from the options); without it, answers are
   ignored and no question is asked.
4. Writes the submission and its registrations in one transaction (a
   function, `submit_registration`). Each gets `waitlisted` set when the
   league's `pending + accepted` count is at or past its capacity, counted
   under a per-period-league lock.
5. Sends the confirmation email through Resend (to the parent, reply-to the
   organization's contact if one exists, else no reply-to). A failed send
   is reported to the **ErrorLog** (`registration.email`) and doesn't fail
   the submission. Skipped without `RESEND_API_KEY`.

Duplicate submits (double-click, resubmit): the client sends an idempotency
key (a uuid made by the browser) stored on the submission and unique, so a
retry returns the first result.

### Admin: setting up a period

- Organization admins, on the organization page: **Registration** card →
  create, edit, publish, close (archive) a period. The period's season name,
  dates, age-as-of date, intro, waiver, which of the organization's
  leagues are offered, and (paid plans) the custom questions, each with an
  "Ask for: all leagues / chosen leagues" control. On a plan without the
  feature the questions section shows an upgrade note instead.
- League admins, on a new **League Admin → Registration** page
  (`(app)/league/admin/registration`): the league's age range (stored on the
  league), fee, payment instructions and capacity for the current period.
  League admins see the questions that apply to their league read-only.
  Same page holds the review queue (below).
- For an automatic (one-league) organization, the league admin is already its
  organization admin, so the period settings appear on the league's
  Registration page too. There's no separate organization page to visit.
- Services in `apps/web/src/lib/services/registration/`. Authorization:
  `authorizeOrganizationAdmin(…, { allowPlatformAdmin: true })` for periods,
  `authorizeLeagueStaff(…, { requireAdmin: true, allowPlatformAdmin: true })`
  for league settings and review. Managers read only.
- Add `registration` to `WORKSPACE_PATH_KINDS` and the league workspace
  menu (**WorkspaceSelector**): "Registration", admins only.

### Admin: review queue

On League Admin → Registration, a table of the league's registrations for a
chosen period, filterable by status, paid, and waitlisted:
player, age, parent, email, phone, submitted, paid toggle, status, match.

- **Match suggestion:** for each pending registration, candidates are
  players with the same first and last name (case- and accent-insensitive)
  who are registered in any league of the organization or on its imported
  history, and whose birthdate is the same **or not on file**. Players made
  by the historical import and by RosterEntry have no birthdate, so without
  the fallback almost nobody would match in a first season. A same-birthdate
  candidate shows first; a no-birthdate one is labeled "same name, no
  birthdate on file". Shown as "Returning player? Jane Doe, 10U 2026 (Blue
  Jays)". At most a few candidates. Never auto-applied. *(Our call.)*
- **Accept** (one at a time, or bulk-accept for rows with no candidate):
  - With a confirmed match → the existing `players` record **follows the
    child across the organization's leagues** *(user's choice)*:
    - Last season's team spot ends. Any active `player_team_memberships` row
      is deactivated and `players.team_id` cleared, with a `release`
      `player_transfers` row in the league of that team, as `fn_release_player`
      writes.
    - The record is registered in this league (a `league_players` row, kept
      if it's already there: returning to the same league is the common case,
      not a conflict), activated, and is now a free agent here.
    - The birthdate from the registration fills `players.date_of_birth` when
      the record has none, and never overwrites one.
    - **Rule change:** today one player record may not be registered in two
      leagues (`REGISTERED_IN_OTHER_LEAGUE`, `20261216000001`), so one
      league's edits can't change another's player. The new function allows a
      record registered **only in leagues of the same organization**, and
      still refuses (`conflict`, "This player belongs to a league outside
      this organization.") a record registered in a league of another
      organization. Leave `fn_register_historical_league_player` unchanged.
      Who may change the shared record's name stays as
      `league_players_name_managed` decides; check it still gives a sensible
      answer for a record in two leagues of one organization.
    - A record with an app account (`user_id`) can be matched too; nothing
      about the account changes.
  - Without → create a new player in this league as a free agent (as
    `fn_create_league_player` does), with name and birthdate.
  - Sets `registrations.player_id`, `status = 'accepted'`, `decided_by/at`,
    all in one transaction (new function `accept_registration`, service role
    only; the service authorizes, platform admins included, since the
    existing functions' `get_league_role` check would refuse them).
  - The same child registered twice (two submissions, or a sibling entered
    twice) shows a "possible duplicate" flag on both rows. Builder's call on
    the exact rule.
- **Reject**, with an optional note. **Withdraw** for a family that
  cancels. Neither touches players.
- **Delete**: league admins can permanently delete a rejected or withdrawn
  registration (and its submission once it has no registrations left), with
  a confirmation. There's no automatic purge in this version. *(Our call:
  minors' data shouldn't be kept with no way to remove it, and the retention
  period is a later policy decision.)*
- **Paid** toggle on any non-rejected registration, with who and when.
- **Export CSV** of the filtered list, every column and answer.
- A registration's detail drawer shows the parent and emergency contacts and
  every answer.
- After a player is placed on a team, the team's coaches can invite the
  parent from the existing parent invitation flow. The registration's parent
  name and email show on the **admin** League Players player page
  (`(app)/league/admin/players/[playerId]`), never on the public
  `/l/[slug]/player/[playerId]`. *(Builder's call on whether to prefill the
  invite.)*

### Plan gating

- **Registration itself is on every plan, Free included**: the standard form
  (core fields, fees and payment instructions, waiver, age routing, review,
  paid tracking, CSV export). *(Our call: the user asked only that
  customization be paid.)*
- **Customizing the form is paid**: a new feature
  `Feature.CUSTOM_REGISTRATION_FORM` (`custom_registration_form`, scope
  `team`, category administration), added to the catalog, to Starter and Pro
  in `DEFAULT_TIER_FEATURES`, and to `plan_tier_features` by the migration
  (with its audit rows, as `20261223000000` did), so it's editable at
  `/admin/plans` and grantable per organization at `/admin/features`. The
  `feature-catalog.test.ts` and pricing page pick it up from the catalog.
- **Whose plan:** the organization's, through the feature resolver for the
  `organization` entity (its own plan, raised to its league's when it has
  exactly one league, plus overrides), never a team's.
- **Checked** on every question write (`forbidden`, "This organization's plan
  doesn't include a custom registration form.") and at submit and render time.
  After a downgrade the questions are kept but neither shown nor asked, and
  existing answers stay readable in the review queue and CSV.
- What counts as "customizing" in this version: the extra questions only.
  Intro text, waiver text, fees and payment instructions are part of the
  standard form on every plan, since a league can't run registration without
  them.

### Docs

Add **Registration** to the CLAUDE.md glossary, the new migration to the
Database list, and the new ErrorLog area.

## Left to the builder

- Exact table and column names, function names, indexes.
- Rate-limit mechanism.
- Table/drawer layout and components, within the theming rules.
- Whether bulk accept exists in the first cut.
- How waitlisted rows are shown.

## Decisions after the builder check

- User: a matched record follows the child across the organization's leagues
  (see Accept).
- User: flat fee per child, no sibling discounts.
- Our calls: name-only match fallback, contact on the period, admin delete,
  parent email on the admin player page only.
