# Self-serve billing for teams and organizations: design

Date: 2026-12-20. Status: approved 2026-12-20.

## Why

The people who run a team or an organization can't see, pay for or change their plan. Platform admins set
every plan by hand at `/admin/billing`, and there is no payment system. They need a page of their own to update
payment details and move up or down a plan, which fully explains what either change does before they confirm.

## Goals

1. A Billing page for a team and for an organization: plan, who pays, what the bill is made of, next charge,
   card on file, invoices.
2. Update the card, subscribe, upgrade, downgrade, cancel, turn the player add-on on or off, and undo a
   scheduled change.
3. Before any change, a review step listing what is gained, lost and kept, what happens to existing data, when
   it takes effect and what is charged, worked out for that customer.
4. A paid plan turns features on, and an ended one turns them off, with nobody at InningLink involved.

## Non-goals

- Players buying Player Pro for themselves; self-serve trials, coupons, refunds, tax setup, purchase orders.
- Any price, purchase or billing link in the mobile app (App Store purchase rules). Mobile picks up new features
  through `/api/m/v1/me` as today.
- Zoho CRM sync. `zoho_account_id` and `zoho_deal_id` are CRM columns and are not reused.
- Changing what each plan includes (`/admin/plans`).

## Anti-goals

- Card numbers must never reach InningLink.
- Nobody changes a plan without passing the review step.
- Nobody pays for a plan that gives them less than they already have, or pays twice for one team.
- The page must never state a consequence the app doesn't carry out.
- A customer must never keep being charged by Zoho with no trace in InningLink, or pay and get nothing.
- Shipping this changes no existing customer's plan or features.

## Decisions (made with Chance)

- **Payments:** Zoho Billing. **Approach:** our page, with Zoho's hosted pages for card entry and payment.
- **Prices:** per team, whatever the number of leagues or organizations. Starter $5.99 and Pro $7.99 per team per
  month. On Pro only, a player profiles add-on (Player Pro for the players) at $1.99 per player. Self-serve for
  everyone; one customer can still get a custom price, set in Zoho.
- **Periods:** monthly and yearly.
- **Team count:** a team added mid-period is covered and charged for right away, and the admin sees the cost
  first. A team that leaves lowers the next bill, with no refund.
- **Failed renewal:** paid features stay on while Zoho retries the card. When every retry fails, the plan ends.
- **A league that leaves a paying organization** keeps its features until the date already paid for, then drops
  to Free unless it subscribes or its new organization covers it.
- **Pitch count alerts and MaxPreps export** are sold as Starter features but don't work today. Both are fixed
  before billing opens.

This replaces three earlier decisions: organization prices are negotiated (2026-11-29), only platform admins
change plans, and a second league in a paying one-league organization starts on Free (both 2026-12-04; still true
for plans set by hand).

## Approaches

- **A. Our page plus Zoho hosted pages (chosen).** Every change passes our review step, and card data stays with
  Zoho. The most work.
- **B. Zoho's customer portal, with our page only explaining.** Less to build, but plans could be changed there
  without the explanation.

## What a bill is made of

```
Pro, monthly           12 teams × $7.99      $95.88
Player profiles       140 players × $1.99   $278.60
                                  per month $374.48
```

- **A team's plan** is one team.
- **An organization's plan** counts each active app team in its leagues once, including league-managed teams, with
  a minimum of one. Not counted: teams paying for their own plan, teams of a league paying for its own plan, and
  league-owned opponent teams, which have no app users. *(My call.)*
- **Players** are those who actually get Player Pro: active on a covered roster with a login of their own
  (`private.player_pro_covered_users`). *(My call: a player without a login can't use a profile.)* They are
  counted at purchase and at each renewal. A player who joins between bills is covered free until the next one,
  since accepting an invitation shouldn't charge a card. *(My call.)*
- **Yearly** is twelve times the monthly price until a discount is set: $71.88, $95.88 and $23.88. *(My call.)*

## Who may use it

- **Team:** head coach and athletic director (`isHeadCoachOrAdRole`). Assistant coaches see no card and get a 404.
- **Organization:** organization admins (`authorizeOrganizationAdmin`), one-league automatic organizations included.
- **Platform admins** may open either page read-only. They change plans at `/admin/billing`, or in Zoho.
- League admins who aren't organization admins have no billing page. They can still add teams, and see the cost.

## The page

`/teams/[teamId]/admin/billing` (a card on Team Admin) and `/organization/[orgSlug]/billing` (sidebar item
"Billing" in the organization menu, and a link on the overview). One shared component.

```
Billing                                              Riverside Baseball
┌ Your plan ───────────────────────────────────────────────────────────┐
│ Pro, monthly   12 teams × $7.99 = $95.88    Next charge Jan 14, 2027 │
│ Visa ending 4242, expires 08/28                        [Update card] │
└──────────────────────────────────────────────────────────────────────┘
Change plan            ( Monthly | Yearly )
  Free            Starter            Pro
  $0              $5.99 per team     current plan
                  $71.88 for 12
  [Review change] [Review change]
Player profiles   $1.99 per player, 140 players              [Review adding]
Invoices   Dec 14, 2026   $95.88   Paid   Download
```

Banners, most urgent first: **payment failed** ("Update your card by <date> to keep Pro", without the date if Zoho
gives none); **scheduled change** ("Moves to Starter on Jan 14, 2027. [Keep Pro]"); **plan ending** (a league that
left its organization); **card expiring** before the next charge.

| State (first match wins) | What the page shows |
|---|---|
| Plan billed through Zoho | Everything above |
| Own plan lower than the league's | "<league> already gives you Pro. Your own <plan> is holding you back." Zoho-billed: cancel now, unused time not refunded. Hand-set Free: "Use the league's plan". Hand-set paid: contact us |
| Paid plan set by hand | Plan and consequences; "This plan is managed by InningLink. Contact us to change it." Its own card shows no price: "Your price was set with InningLink." Its review quotes no bill and no paid period: "Your price was set with InningLink. Contact us for the new price.", taking effect "When InningLink makes the change"; to Free, that there is nothing to pay there and to contact us about anything already paid |
| Trial set by hand | Its end date ("Trial end date was …" once it is past, since nothing ends a trial by itself); plans can be bought and replace the trial |
| Team covered by its league or organization | "Your plan comes from <name>, so there's nothing for you to pay.", and its card "Included with <name>" (a plan set by hand may be free, so the page never says the league pays). <name> is whose plan it is, the league or its organization. Only a higher plan can be bought, and never the player profiles that plan already includes |
| No plan, or a hand-set Free record | Free is current; Starter and Pro can be bought |

In every state, a team isn't offered a plan its league already matches or beats, nor player profiles another plan
already gives its players; the page says whose plan includes them. A team whose league gives Pro without player
profiles sees "<name> can add player profiles to its plan." and no price, since it can't buy them itself.

If Zoho isn't configured or a price isn't set, "Contact us" (`/contact?plan=`) replaces the buttons. If Zoho doesn't
answer, the plan shows from our database with "Payment details are unavailable right now."

**Organizations** also see the leagues and teams the bill counts, and those it doesn't with the reason. A league
paying for its own plan inside a larger organization gets a card with update card and cancel only.

## The review step

`…/billing/change?plan=<free|starter|pro>&period=<monthly|yearly>&players=<on|off>`, a page of its own. In order:

1. **What changes, when.** From, to, and the effective date.
2. **You gain** or **You lose:** one line per feature that really changes for this customer.
3. **You keep:** core features, then every feature the customer has now that the change doesn't take away, in catalog
   order, overrides included. For an organization, a team-level feature counts only when every team on its bill has it
   and none loses it.
4. **What happens to your data.**
5. **Who else is affected** (organizations): leagues and teams that change, named up to 10, then a count.
6. **Billing:** the new bill, itemized, and the text below.
7. For downgrades, cancellations and removing the add-on, a required checkbox, "I understand what changes", unless
   nothing changes (a league plan that gives the same, or an add-on another plan still gives). Then
   two buttons: keep the current plan, or continue. Anything charged now continues to Zoho's payment page.

| Change | Takes effect | Billing text |
|---|---|---|
| Free to paid | When payment succeeds | The full period now, then every month or year until cancelled |
| Starter to Pro, or adding player profiles | When payment succeeds | The difference for the rest of this period now. Zoho shows the exact amount before paying |
| Pro to Starter, or removing player profiles | End of the paid period | Nothing now, no refund. The new price starts on <date> |
| Paid to Free (for a team in a league with a plan: to that league's plan) | End of the paid period | No refund, no more charges |
| Monthly to yearly, same plan | When payment succeeds | The yearly price now, less the unused part of this month |
| Yearly to monthly, same plan | End of the paid year | Nothing now. Monthly charges start on <date> |

A change of both plan and period follows the plan: up is immediate, down waits. Pro to Starter also ends player
profiles, since the add-on needs Pro. Someone on a price set by hand is told to contact us for the new price. A trial
ended early takes effect when InningLink makes the change.
Our page never quotes a prorated amount, since Zoho's API documents no preview of one.

**Losing player profiles** says how many players lose Player Pro and that they keep it for the plan's grace period
(30 days unless changed). Highlights and photos are kept.

### Working out what changes

The lists come from the resolver, not from comparing plan names. A new database function
`preview_plan_change(p_entity_type, p_entity_id, p_tier, p_player_pro)` (service role only):

1. reads `resolve_entity_features` for the entity and everything it reaches (an organization's leagues and their
   active teams), and the covered players, which the resolver doesn't return for the add-on;
2. in a plpgsql block, applies the change through `set_subscription_plan` (Free means status `cancelled`, so a team
   falls back to its league's plan) and reads both again;
3. raises an exception it catches itself, which rolls the write back, and returns the differences.

A refusal comes back as the reason the change isn't available. A pgTAP test proves nothing persists.

An organization can't end its plan while one of its leagues has a paid plan of its own (existing rule). A league
plan already scheduled to end by then doesn't block it. One billed through Zoho links to its cancel button, and a
hand-set one says to contact us.

### Consequence text

`PLAN_CHANGE_COPY` in `@baseball/shared`: for each `Feature`, a gain line, a loss line and a data line. A test fails
when a catalog feature has no entry. Each entry says which kinds of customer it applies to, because the resolver
also returns league features for a team.

| Feature | On losing it | Data |
|---|---|---|
| Pitch type & location | Can't be recorded, in games under way too | Recorded pitches are kept |
| Spray charts | Hit location can't be recorded, in games under way too | Recorded locations are kept |
| Advanced batting / pitching stats | The advanced columns are hidden | Come back on upgrade, all games included |
| Opponent tracking | Opponent stats and AI scouting cards are hidden | Kept |
| League-wide stats | League Stats and Team Comparison are hidden | Kept |
| Unlimited staff | "You have N coaching staff, pending invitations included. They all stay, but you can't add staff while you have 3 or more." Players and parents aren't limited | Nobody is removed |
| Parent access | Can't invite or link more parents | Linked parents stay |
| Player documents & availability | Can't be opened or added | Kept; N documents |
| Goals & notes | Hidden for this team. A player's personal goals stay available through another team that has them | Kept |
| Team announcements | The channel is hidden and can't be opened | History is kept; N messages |
| Topic channels | Leave everyone's list; no new ones | Kept; N channels |
| Direct messages | Leave everyone's list; no new ones | Kept |
| Push notifications | Practice reminders, pitch count alerts and alerts about scorebooks that don't match stop (the banners still show) | n/a |
| Practice planning | The practice list, templates, drill library and planning from drills are locked. Coaches can still log a practice | Kept |
| AI practice tools | No AI drafts, game prep or summaries | Saved practices are kept |
| Pitch count compliance | Alerts and the bullpen planner stop. "You must track pitch limits yourself." | Pitches are still recorded |
| MaxPreps export | Exports stop. MaxPreps covers high school teams only | Games are kept |
| Custom branding | Team logo and colors stay but can't be changed (only teams are gated; an organization's own logo is not). A team's sponsors stop showing only when none of its leagues has league management, and a team in no league has none to lose. For an organization, sponsors are named only with a count of its changing teams that have no league with league management before and after, leagues of other organizations included; elsewhere they stay, or the league management line tells it | Kept |
| League management (team) | Only for a team in a league. The links to its league leave the web menu, and League leaves the More tab in the phone app. The web links also show on the league's own league management (`canShowLeagueNav`), the phone's row only on the team's, so when the league has it only the phone changes, and the line says the web links stay | Kept |
| League management (organization) | League and organization announcements and sponsors (the organization's home page included), and sponsors on its teams' pages (league-owned teams included), stop showing, except on teams that keep custom branding or are in another league with league management. Import and the League links leave the menus, and so do games, fields and the schedule builder for leagues that schedule their own games. When every league keeps it (an override, or a plan of its own): only the organization's home page items, and those it shares to league pages, stop showing. When only some leagues lose it, the line counts them ("the pages of 1 of your 2 leagues"), keeps the menus to those leagues, and says the items the organization shares stop on every league's page. A one-league automatic organization has no home page, so its line never names one, and nothing is lost when its league keeps the feature | Kept |
| Player Pro (player) | Players covered only by the plan lose Pro when their grace period ends, and their public profile pages stop showing | Profiles, highlights and photos are kept |
| Custom registration form (organization) | Extra questions are no longer asked | Questions and answers are kept |

**What a feature is read from.** For an organization, team-level features come from its teams, league management from
its leagues and teams plus its own home page, and the registration form from the organization. So an organization with
leagues but no teams shows no team-level changes. A team's league management is only its links to its league.

**On gaining it**, the line is the feature's catalog description, except where that promises more than the feature
turns on:

| Feature | Gain line |
|---|---|
| Opponent tracking | Opponents' season batting and pitching stats, and AI scouting cards (opponent rosters are on every plan) |
| League-wide stats | League Stats and Team Comparison, for teams in a league |
| Topic channels | Create channels for separate topics (there are no threads) |
| Push notifications | Practice reminders, pitch count alerts and scorebooks that don't match (not games or messages) |
| Pitch count compliance | Pitch count alerts for teams with a pitch count rule, and the bullpen planner (rest tracking is on every plan) |
| MaxPreps export | Export game data for MaxPreps, for high school teams |
| Custom branding | Add or change the team's logo and colors, and sponsors on its page when no league of its has league management ("once it's in a league" for a team in none). For an organization, sponsors only with that same count of teams. Not an organization's logo |
| League management (team) | The links to its league show in the web menu, and League shows in the phone app's More tab; only the phone's when the league already has league management |
| League management (organization) | Announcements and sponsors where they appear, sponsors on its teams' pages, league-owned teams included, and the league menu items (teams and standings are on every plan) |

Counts show only when above zero. The builder checks each line against the code that enforces it; where they
differ, the code wins and this table is corrected. The pitch count, push and MaxPreps lines describe the app after
the two fixes under Launch gate.

## When the team count changes

`billable_teams(organization)` in SQL is the one count, used by the page, the review step and the charge.

- Every action that adds a team to a league covered by a Zoho-billed plan (add, create, reactivate, and the setup
  wizard) shows "Adds $7.99 a month to Riverside Baseball's bill, starting today for the rest of this period"
  before confirming. Several teams added together make one charge.
- Only a count above what this period has already paid for is charged, so swapping one team for another is free.
- After the action the web updates the quantity in Zoho; the hourly job catches any it missed. A declined charge
  doesn't remove the team: the payment-failed banner shows and Zoho retries.
- A lower count, and the current player count, are sent before renewal, for the next bill.
- An immediate update in Zoho cancels a scheduled one, so a scheduled downgrade is put back after a quantity change.

## Leagues joining, leaving and being added

- **A second league in a paying one-league organization.** The plan is stored on the first league (existing rule).
  When it is billed through Zoho, the same transaction makes it the organization's record, customer included, so
  both leagues are covered and their teams counted. Creating the league shows the cost per team. Plans set by hand
  keep today's rule.
- **Back to one league.** The existing conversion moves the record to the league; the customer follows.
- **A league leaves.** `keep_inherited_league_plan` still copies the plan, now with `subscriptions.inherited_until` =
  the organization's paid-through date when that plan is billed through Zoho. The hourly job closes it on that date.
  Until then the league's page says "Your plan ends <date>. Subscribe to keep it."
- **A paying league joins a paying organization.** Its teams stay on its own bill until that plan ends. Platform
  admins, who make every move, see it listed under Needs attention.

## How plans stay in step with Zoho

Zoho decides who has paid. `subscriptions` stays the only thing the app reads for features.

**Catalog.** Zoho plans `dos-{starter|pro}-{monthly|yearly}`, priced per team, and add-ons
`dos-player-profiles-{monthly|yearly}`. Prices are read from Zoho and cached for an hour. `/pricing` reads the same
source, replacing `PLAN_PRICES` and `PLAYER_PRO_PRICE`, so there is one place to set a price.

**Tables** (service role only, RLS on with no policies):

- `billing_customers`: one per paying team, league or organization, with `zoho_customer_id` unique, the name copied,
  and entity ids `on delete set null`, so a deleted team's customer can still be found. Created through Zoho's API
  before the first checkout, so every subscription seen later belongs to a known entity.
- `billing_subscriptions`: `zoho_subscription_id` unique, customer, `subscription_id` (our row), plan code, status,
  team and player quantities paid for, amount, period end, scheduled change, payment-problem flag, Zoho's
  last-modified time, `detached`, and `needs_attention` with a reason.
- `billing_changes`: who asked for which change and when. Append-only.

**Flow.** Zoho calls go through one server-only client, `lib/billing/zoho-client.ts`.

- Subscribe: create the customer if needed, refuse if it already has a live subscription, open a hosted page.
- Anything charged now by choice: hosted update-subscription page. Downgrades: update with `end_of_term`. Cancel:
  `cancel_at_end`. Keep my plan: delete the scheduled change, or reactivate. Card: hosted update-card page.
- The action runs the preview again and refuses with "This changed since you opened it. Review it again." when the
  lists or the counts differ from the ones shown.

**Sync.** `syncZohoSubscription(id)` reads the subscription from Zoho and applies it with `apply_zoho_subscription`,
which under a per-customer lock skips anything older than what is stored, saves the billing row and calls
`set_subscription_plan`, in one transaction. It runs on the return from a hosted page; from the webhook
`POST /api/webhooks/zoho-billing`, whose signature is verified and whose body only names the subscription; and from
an hourly job, `sync-zoho-billing`, listed in the Jobs panel.

| Zoho status | Our status |
|---|---|
| live, non_renewing | active |
| dunning | active, with the payment-problem flag |
| trial | trial |
| unpaid | past_due (paid features off) |
| cancelled, cancelled_from_dunning | cancelled |
| expired, trial_expired | expired |
| creation_failed, future | ignored |

Rules the sync needs beyond `set_subscription_plan` as it is:

- A plan already closed is updated in place on its own row, so repeated syncs never add rows.
- A league's own plan going from past due back to paid at the same tier is allowed even when its organization isn't
  paid. Otherwise the customer would pay and get nothing.
- When the one-league merge closes a record billed through Zoho, that subscription becomes `detached`: it is never
  applied again, so it can't overwrite or end the plan that was kept.
- Subscribing again sets the player add-on from what was bought.

**Needs attention.** `/admin/billing` lists, and the ErrorLog records under `billing.sync`, every case where money and
access disagree: a live subscription whose team or organization was deleted; two live subscriptions for one customer;
a detached one still charging; a paying league inside a paying organization; a plan `set_subscription_plan` refuses to
start or end. Nothing is cancelled or refunded automatically.

**Platform admins.** `setPlan` refuses to change the tier, status or player add-on of a plan billed through Zoho
("This plan is billed through Zoho. Change it there."). To move a hand-set customer to Zoho, or give a custom price, an
admin creates the subscription in Zoho and links it to the team or organization by its Zoho id at `/admin/billing`.

## Security

- Every action authorizes the actor on the server. The entity comes from the route, never from a returned hosted
  page, whose customer must match it.
- New server-only variables: `ZOHO_BILLING_CLIENT_ID`, `ZOHO_BILLING_CLIENT_SECRET`, `ZOHO_BILLING_REFRESH_TOKEN`,
  `ZOHO_BILLING_ORGANIZATION_ID`, `ZOHO_BILLING_WEBHOOK_SECRET`, plus optional data center hosts. Recommended, not
  required, so the site runs without them.
- Nothing about a card is stored. Brand, last four and expiry are read from Zoho when the page loads.
- ErrorLog areas: `billing.zoho`, `billing.sync`, `billing.webhook`.

## Testing

- Shared, pure: status mapping, change direction and timing, bill totals, copy completeness.
- pgTAP: `preview_plan_change` matches a real change and leaves nothing behind; `apply_zoho_subscription` ordering,
  refusals and detached rows; `billable_teams`; second league, league leaving, back to one league; RLS.
- Web: services against a fake Zoho client (each state, double checkout, stale preview, wrong customer, declined team
  charge), webhook signatures, authorization per role.
- By hand in a Zoho test organization: one full cycle with a test card.

## Launch gate

Self-serve stays off (no Zoho variables in production) until both are done, each as its own piece of work:

- **Pitch count alerts:** the trigger that feeds them is disabled in `20261114000001_background_jobs.sql`, waiting on a
  pitch count fix and backfill.
- **MaxPreps export:** the edge function exists, but no web or mobile screen calls it.

## Build order

0. **Zoho check, before anything depends on it.** The docs leave these open: per-team quantities with proration;
   whether an end-of-term change needs the card id; the exact webhook signature string; whether reactivating undoes a
   scheduled cancellation; whether the hosted update page shows the prorated amount; the test gateway. If one fails,
   stop and revise.
1. Preview, consequence text and review step. Useful alone: with Zoho off, the page explains and links to Contact us.
2. Tables, Zoho client, sync, webhook and job.
3. Checkout, card, upgrade, downgrade, add-on, cancel, undo, invoices.
4. Team counting, league changes and the cost shown when adding a team.
5. `/admin/billing` attention list, linking and hand-edit guard; prices on `/pricing`; CLAUDE.md and the runbook.

## What Chance needs to provide

- A Zoho Billing organization with a payment gateway connected, on an edition that includes API access and webhooks,
  with proration on and failed payments set to retry and then cancel.
- A refund policy. The page says "no refund" as drafted.

## Left to the builder

Component structure, layout within the existing design system, cache mechanics, and which counts are cheap to show.
