# Four plans: Free, Starter, Pro, All-Star

Date: 2026-12-30. Status: approved by Chance 2026-12-30. Changes the matrix in `2026-12-11-plan-matrix-and-pricing-design.md`.

## Intent

Free gives too much away. Make it much more limited, turn what teams get free today into the
paid entry plan, and move the two paid plans up a name.

| New plan | Includes | Price per team / month |
|---|---|---|
| Free | today's Free without parent access, tournaments and facilities; 10 games a calendar year | $0 |
| Starter | exactly today's Free | $3.99 |
| Pro | exactly today's Starter | $5.99 |
| All-Star | exactly today's Pro | $7.99 |

A separate tournament team gets Starter at no charge, and its coach can buy a **Tournament Pro pack**
for $2.99 a tournament. When a team drops to Free, its parents keep access for two weeks, with
notices, then lose it.

Leagues get their own plans and pricing page (**League plans** below): a monthly base fee plus a lower
price per team, with the league tools in all three.

**Goals:** the four plans above, enforced on web, phone and database; no current customer loses
anything; stored plan names match the names customers see.

**Non-goals:** taking payments (billing part 2), new features in any plan, changing Player Pro.

**Would make this a failure:** a paying team losing a feature, during the deploy included; an
installed phone app failing to load its teams; a coach unable to score a game already scheduled;
parents cut off without the two weeks' notice.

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

Decided by Chance: plan contents, names, prices, the calendar-year limit, that cancelled games and
league-scheduled games don't count, Starter for tournament teams with the $2.99 Pro pack, league prices, league tools
on every league plan, one base fee per organization, and
parents losing access after two weeks of notices. Rules marked **(my call)** are Claude's.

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
   - `leads.plan_interest` and `lead_inquiries` accept `all_star`, the three league plans and the
     tournament pack; stored values move up the same way.
   - The game limit and the tournament and facility checks below.
3. Apply both to production just before merging, since merging deploys. Until the deploy finishes,
   the old web gets features from the database, so teams keep them; it may only label an All-Star
   team "Free". Don't change plans in the admin pages in that window.
4. Redeploy the edge functions that share the tier fallback, which must know `all_star`:
   `pitch-count-calculator`, `message-notifications` and `practice-notifications-dispatch`.

**Installed phones:** `/api/m/v1/me` keeps `tier` to the three names they know, sending `all_star` as
`pro`, and adds an optional `plan` with the real one. The app uses `tier` only to tell whether the
plan is known. Features are already sent separately, and unknown ones are dropped.

## League plans

| League plan | Base per month | Per team per month | Its teams get |
|---|---|---|---|
| Starter | $19.99 | $1.99 | Starter |
| Pro | $29.99 | $2.99 | Pro |
| All-Star | $39.99 | $3.99 | All-Star |

At 10 teams or more this costs less than separate team plans, on every plan. Below that it costs more,
and the league tools are what the difference pays for.

- **League tools on all three.** Any paid league or organization plan includes `league_management`:
  the schedule builder, league games, fields, league announcements and sponsors. A team plan still
  includes it only on All-Star. League stats and team comparison stay on All-Star, and the custom
  registration form on Pro and All-Star.
- **How it's granted (my call):** a small table of features that every paid league plan adds to its
  tier, read by the resolver for the organization, its leagues and the teams covered by that plan, with
  the web and edge fallbacks matching. `/admin/plans` shows it next to the tier map, read-only.
- **As built:** the edge functions needed no change. They read features through the resolver, and none of
  them checks a league tool (only pitch count compliance, push notifications and the channel
  features), so their fallback has nothing to add.
- **Base fee:** once per organization, however many leagues it runs. A one-league organization pays
  the same prices. A league that keeps its own plan inside a larger organization pays its own base fee.
- **Teams counted:** as today, by `billable_teams`: each active app team once, at least one, leaving out
  teams that pay for their own plan.
- **Yearly** is twelve months and player profiles are $1.99 a player on All-Star, as for teams.
- **No Free league plan is sold (my call).** A league without a paid plan keeps what it has today:
  public pages, standings, awards and registration.

**The page** is `/pricing/leagues`: three cards showing the base and per-team price, a team-count box
that works out the monthly total for each plan, and a comparison table of league tools and what each
team gets. `/pricing` and `/pricing/leagues` share a Teams / Leagues switch at the top, and the
"Running a league?" section links there. Buttons lead to the contact form with the plan chosen.

**Billing:** an organization's Billing page and change review use the league prices, with the base fee
as its own line above the teams. Prices live in `BILLING_PRICES`, as team prices do.

## The game limit

`FREE_GAME_LIMIT = 10` in `@baseball/shared`. A team without `unlimited_games` can't add a game to a
calendar year that already has 10.

- **The year** is the game's scheduled date in its own time zone (UTC when it has none).
- **Counts:** every game on the team's schedule in that year, played or not.
- **Doesn't count:** cancelled games, unless plays were recorded in them (a reset is not a play);
  league games (`league_game_id`).
- **Checked** when a game is added, un-cancelled (Reset included) or moved into another year.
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
  on some team that has it, or be a platform admin **(my call)**. A tournament team's own Starter
  doesn't count, or one old tournament team could keep producing free ones.
- **Who sees Tournaments (my call):** the menu item shows when any of the user's teams has the
  feature. Each tournament then follows its own team, so a coach on a Free team and a paid team sees
  the paid team's tournaments whichever team is selected.
- For a team without the feature, its tournaments are hidden and adding a tournament game is refused.
  Tournament games already on the schedule stay there and can be scored.

### Tournament teams and the Pro pack

- A tournament-only team (`tournament_teams.is_tournament_only`) resolves to at least **Starter**: the
  highest of Starter, its pack and any plan it has or gets from a league. The rule lives in the
  database resolver, with the web and edge fallbacks matching, so `/me` and every check follow it.
- **The pack** gives that team Pro for one tournament: a `tournament_packs` row per tournament
  (price paid, who granted it, when), service role only.
- **How long (my call):** from purchase until 14 days after the tournament's end date, so coaches can
  finish stats and exports. The team then returns to Starter and its data is kept. A later tournament
  needs its own pack.
- **Which teams (my call):** tournament-only teams. A regular team entered in a tournament keeps its
  own plan and can't buy a pack.
- **Buying:** there are no payments yet. The tournament's web page offers "Pro for this tournament,
  $2.99" to the team's head coach, leading to the contact form, and a platform admin grants or removes
  the pack from the team's admin page. It shows only while `BILLING_PAGE_ENABLED` is on, like other
  prices. Billing part 2 makes it a real purchase. The phone shows no price or purchase link (App
  Store rules).

## Facilities

The facility services check the feature after authorizing the actor, and database triggers refuse new
or changed `facilities` and `facility_bookings` rows without it (deleting stays allowed). The web
facility schedule and the phone's Facilities row are hidden without it. Bookings are kept and return
on upgrade.

## Parent access

Leaving Free turns on the existing `parent_access` checks for inviting and linking parents, at once.
Parents already on a team that loses the feature, for any reason, get two weeks:

- **Start:** an hourly job finds teams with active parents and no `parent_access`, and records the end
  time, 14 days out. The two weeks start when the first notices go out, so a missed run never
  shortens them.
- **Notices (my call on timing):** an email to each parent, and to head coaches and athletic
  directors, on day 0, day 7 and day 13, plus a banner with the end date on web and phone. Email,
  because Free has no push. Parents are told when their access ends; only coaches are told that
  upgrading keeps it. Each notice is recorded, so a retry doesn't send it twice.
- **End:** the parents' memberships on that team are paused: inactive, with the reason recorded, so
  every existing access rule applies. Links to their children and message history are kept. Other
  teams aren't affected. Membership self-heal must not reactivate a paused row, and rules that read
  only `parent_player_links` (such as RSVPs) must also need an active membership.
- **Coming back:** if the team regains `parent_access`, the countdown is cancelled or paused parents
  are restored, right after a plan change and otherwise by the next hourly run. A later loss starts a
  new two weeks. A parent a coach removed stays removed.
- A pending parent invitation can't be accepted while the team lacks the feature.
- If emails can't be sent (no `RESEND_API_KEY`, or every send fails), the countdown doesn't start and
  the failure is reported.

The billing change review says how many parents lose access, and that it happens two weeks later.
Extra coaching staff are unchanged: they stay after a downgrade.

## Pricing, billing and admin

- One shared `PLAN_NAMES` replaces the separate name lists (pricing, billing, leads, plan matrix).
- `/pricing` shows four cards. "Tournaments & facilities" leaves `CORE_INCLUDED`, and games read
  "10 a year" or "Unlimited". Pro is the highlighted plan, as the same contents are today. Prices
  come from `BILLING_PRICES`, so the two pages can't disagree.
- Billing offers, change review and links accept `all_star`. `PLAN_CHANGE_COPY` gains lines for the
  three new keys and new text for parent access.
- `/admin/plans`, `/admin/billing`, the plan control and the contact form offer four plans.
- Copy naming a plan moves up one, such as "Custom questions are included on Pro and All-Star plans."
- CLAUDE.md's plan entries are updated.

## Order of work

Four pull requests, each usable alone:

1. **The four plans:** rename, matrix, game limit, tournaments and facilities, Starter for tournament
   teams, pricing and billing.
2. **League plans:** league tools on every paid league plan, league prices and `/pricing/leagues`. The
   one organization today is on All-Star, so it keeps its league tools in between.
3. **Parent notices and end of access.** No team is on Free today, so nobody is affected in between.
4. **The Tournament Pro pack.**

## Testing

- pgTAP: records move up and every team's features are the same before and after; the limit at 9, 10
  and 11 games, across years and zones, un-cancelling, exclusions, and two adds at once; tournament
  and facility checks through direct writes; a tournament team at Starter, with a pack, and after it
  ends; parents through notice, end, return and a second loss, with self-heal run in between.
- League plans: league tools on each plan for the organization, its leagues and their teams, and not on
  a Starter or Pro team plan; bills at 1, 9, 10 and 22 teams, two leagues with one base fee.
- Jest: catalog and tier map match the migration; four-plan pricing, offers and reviews; `/me` parses
  with the schema installed apps have; menus with and without the features.
- After the production migration: all 25 teams still resolve to today's Pro features plus the three new ones.

## Left to the builder

File layout, trigger structure, exact wording and the order of work, within the rules above.
