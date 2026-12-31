# Four plans: Free, Starter, Pro, All-Star

Date: 2026-12-30. Status: draft for review. Changes the matrix in `2026-12-11-plan-matrix-and-pricing-design.md`.

## Intent

Free gives too much away. Make it much more limited, turn what teams get free today into the
paid entry plan, and move the two paid plans up a name.

| New plan | Includes | Price per team / month |
|---|---|---|
| Free | today's Free without parent access, tournaments and facilities; 10 games a calendar year | $0 |
| Starter | exactly today's Free | $3.99 |
| Pro | exactly today's Starter | $5.99 |
| All-Star | exactly today's Pro | $7.99 |

**Goals:** the four plans above, enforced on web, phone and database; no current customer loses
anything; stored plan names match the names customers see.

**Non-goals:** taking payments (billing part 2), new features in any plan, changing Player Pro.

**Would make this a failure:** a paying team losing a feature, during the deploy included; an
installed phone app failing to load its teams; a coach unable to score a game already scheduled.

## Where things stand (production, 2026-12-30)

- 4 plan records: 3 teams on `pro`, 1 organization on `enterprise` (read as Pro). All 25 teams
  resolve to today's Pro. No team is on Free, and there are no feature overrides.
- Tournaments, facilities and the number of games have no feature key, so nothing limits them.
- `meResponseSchema` parses `tier` with a strict enum, so installed apps reject a new value.

## Approaches

- **A. Rename the stored plans (chosen by Chance).** Add `all_star`, move records up. Names mean one
  thing everywhere. Costs a wider change and a data move, cheapest now with 4 records.
- **B. Change display names only.** Smaller, but stored `starter` would mean Pro for good, an easy
  way to grant the wrong plan once Zoho Billing is connected.
- **Reuse `enterprise` as All-Star:** ruled out, since existing code reads it as Pro on purpose.

## The matrix

Decided by Chance: plan contents, names, prices, the calendar-year limit, and that cancelled games
and league-scheduled games don't count.

| Capability | Key | Free | Starter | Pro | All-Star |
|---|---|---|---|---|---|
| Roster, schedule, scoring, basic stats, RSVPs, player logins, calendar feed, coach training | none | ✓ | ✓ | ✓ | ✓ |
| Games | `unlimited_games` (new) | 10 a year | unlimited | unlimited | unlimited |
| Tournaments | `tournaments` (new) | | ✓ | ✓ | ✓ |
| Facilities | `facilities` (new) | | ✓ | ✓ | ✓ |
| Parent access | `parent_access` | | ✓ | ✓ | ✓ |
| Coaching staff | `unlimited_staff` | up to 3 | up to 3 | unlimited | unlimited |
| Everything else in today's Starter | existing keys | | | ✓ | ✓ |
| Everything else in today's Pro | existing keys | | | | ✓ |

Starter therefore has no announcements, messaging, push notifications or advanced stats, and keeps
the 3-staff limit. `FREE_STAFF_LIMIT` becomes `STAFF_LIMIT`, and copy saying "Free teams" can have
3 staff says "teams on this plan". Player profiles stay an add-on to the top plan only, now All-Star.

## Data and deploy

1. Migration one adds `all_star` to `subscription_tier` before `enterprise` (its own migration: a
   new enum value can't be used in the transaction that adds it). Order stays
   `free < starter < pro < all_star < enterprise`, so the existing tier comparisons still hold.
2. Migration two, in one transaction:
   - `subscriptions`: `pro` and `enterprise` become `all_star`, then `starter` becomes `pro`, every
     status included, so a lapsed plan that is reopened keeps its contents. Prices, dates and notes
     don't change.
   - `private.effective_tier` reads `enterprise` as `all_star`; `set_tier_feature` accepts `all_star`.
   - The catalog gains the three keys and the tier map is reset to the matrix, with audit rows as in
     `20261223000000`. Older audit rows keep the names they were written with.
   - `leads.plan_interest` and `lead_inquiries` accept `all_star`; stored values move up the same way.
   - The game limit and the tournament and facility checks below.
3. Apply both to production just before merging, since merging deploys. Until the deploy finishes,
   the old web gets features from the database, so teams keep them; it may only label an All-Star
   team "Free". Don't change plans in the admin pages in that window.
4. Redeploy `pitch-count-calculator`, whose tier fallback must know `all_star`.

**Installed phones:** `/api/m/v1/me` keeps `tier` to the three names they know, sending `all_star` as
`pro`, and adds an optional `plan` with the real one. The app uses `tier` only to tell whether the
plan is known. Features are already sent separately, and unknown ones are dropped.

## The game limit

`FREE_GAME_LIMIT = 10` in `@baseball/shared`. A team without `unlimited_games` can't add a game to a
calendar year that already has 10.

- **The year** is the game's scheduled date in its own time zone (UTC when it has none).
- **Counts:** every game on the team's schedule in that year, played or not.
- **Doesn't count:** cancelled games, unless plays were recorded in them; league games
  (`league_game_id`); tournament games of a tournament-only team.
- **Checked** when a game is added, un-cancelled or moved into another year.
- **Never blocked:** scoring, editing, importing into or finishing an existing game. A team over the
  limit after a downgrade keeps every game.
- **Mirror games** made by dual scorekeeping count for the other team but are never refused, since
  that team didn't ask for them.

The database enforces it with a trigger on `games` under a per-team lock, as the staff limit does
(`20261223000002`, HINT `game_limit_reached`), because coaches can write `games` directly under RLS.
Services answer `conflict`: "This team's plan includes 10 games a year, and 2026 is full. Upgrade to
add more." The web New game page shows "7 of 10 games used in 2026"; the phone shows the refusal.

## Tournaments

- `create_tournament` (called directly by web and phone) checks the feature. Entering an existing
  team needs that team to have it. Creating a tournament team needs the creator to hold a coach role
  on some team that has it, or be a platform admin.
- **A tournament-only team has no plan, so it would be Free.** It always has its own tournament, and
  its tournament games don't use the limit. Its other games do.
- Without the feature, the menu item, list, detail and "add a tournament game" are hidden or refused.
  Tournament games already on the schedule stay there and can be scored.

## Facilities

The facility services check the feature after authorizing the actor, and the RLS write policies on
`facilities` and `facility_bookings` require it too. The web facility schedule and the phone's
Facilities row are hidden without it. Bookings are kept and return on upgrade.

## Parent access

Leaving Free turns on the existing `parent_access` checks for inviting and linking parents. On a
downgrade, parents already on the team keep their access and no new ones can be added, as extra
staff do today.

## Pricing, billing and admin

- One shared `PLAN_NAMES` replaces the separate name lists (pricing, billing, leads, plan matrix).
- `/pricing` shows four cards. "Tournaments & facilities" leaves `CORE_INCLUDED`, and games read
  "10 a year" or "Unlimited". Pro is the highlighted plan, as the same contents are today. Prices
  come from `BILLING_PRICES`, so the two pages can't disagree.
- Billing offers, change review and links accept `all_star`. `PLAN_CHANGE_COPY` gains lines for the
  three new keys and is checked for parent access.
- `/admin/plans`, `/admin/billing`, the plan control and the contact form offer four plans.
- Copy naming a plan moves up one, such as "Custom questions are included on Pro and All-Star plans."
- CLAUDE.md's plan entries are updated.

## Testing

- pgTAP: records move up and every team's features are the same before and after; the limit at 9, 10
  and 11 games, across years and zones, un-cancelling, exclusions, and two adds at once; tournament
  and facility checks through direct writes.
- Jest: catalog and tier map match the migration; four-plan pricing, offers and reviews; `/me` parses
  with the schema installed apps have; menus with and without the features.
- After the production migration: all 25 teams still resolve to today's Pro features plus the three new ones.

## Left to the builder

File layout, trigger structure, exact wording and the order of work, within the rules above.
