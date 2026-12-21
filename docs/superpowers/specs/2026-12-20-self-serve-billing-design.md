# Self-serve billing for teams and organizations: design

Date: 2026-12-20. Status: draft for approval.

## Why

The people who run a team or an organization can't see, pay for or change their plan. Platform admins set
every plan by hand at `/admin/billing`, there is no payment system, and Starter and Pro have no price. They
need a page of their own to update payment details and move up or down a plan, which fully explains what
either change does before they confirm it.

This replaces two earlier decisions: that organization prices are "negotiated, not self-serve"
(2026-11-29 organizations spec) and that only platform admins change plans (2026-12-04 organization plans
spec). The rules in `set_subscription_plan` stay as they are.

## Goals

1. A Billing page for a team and for an organization: current plan, who pays, price, next charge, card on
   file, invoices.
2. Update the card, subscribe, upgrade, downgrade, cancel, and undo a scheduled downgrade or cancellation.
3. Before any change, a review step listing what is gained, lost and kept, what happens to existing data,
   when it takes effect and what is charged, worked out for that customer.
4. A paid plan turns features on, and an ended one turns them off, with nobody at DiamondOS involved.

## Non-goals

- Buying Player Pro, for a player or as a plan add-on. It stays set by platform admins.
- Self-serve free trials, coupons, refunds, tax setup, or paying by invoice or purchase order.
- Any purchase, price or billing link in the mobile app (App Store purchase rules). Mobile picks up new
  features through `/api/m/v1/me` as today.
- Zoho CRM sync. `zoho_account_id` and `zoho_deal_id` are CRM columns and are not reused.
- Changing what each plan includes (`/admin/plans`).

## Anti-goals

- Card numbers must never reach DiamondOS.
- Nobody changes a plan without passing the review step.
- Nobody pays for a plan that gives them less than they already have.
- The page must never state a consequence the app doesn't carry out.
- A customer must never keep being charged by Zoho with no trace in DiamondOS.
- Shipping this changes no existing customer's plan or features.

## Decisions (made with Chance)

- **Payments:** Zoho Billing.
- **Prices:** published list prices, self-serve for teams and organizations. One customer can still get a
  custom price, set in Zoho.
- **Approach:** our page, with Zoho's hosted pages for card entry and payment.
- **Periods:** monthly and yearly.
- **Failed renewal:** paid features stay on while Zoho retries the card. When every retry fails, the plan ends.

## Approaches

- **A. Our page plus Zoho hosted pages (chosen).** Every change passes our review step, and card data stays
  with Zoho. The most work.
- **B. Zoho's customer portal, with our page only explaining.** Less to build, but plans could be changed in
  the portal without the explanation.

## Who may use it

- **Team:** head coach and athletic director (`isHeadCoachOrAdRole`). Assistant coaches see no card and get a
  404.
- **Organization:** organization admins (`authorizeOrganizationAdmin`). A one-league automatic organization
  uses the same page.
- **Platform admins** may open either page read-only. They change plans at `/admin/billing`, or in Zoho.
- League managers, and league admins who aren't organization admins, have no billing page.

## The page

`/teams/[teamId]/admin/billing` (a card on Team Admin) and `/organization/[orgSlug]/billing` (sidebar item
"Billing" in the organization menu, and a link on the overview). One shared component.

```
Billing                                                 Riverside Hawks
┌ Your plan ───────────────────────────────────────────────────────────┐
│ Pro, monthly   $__ / month   Next charge Jan 14, 2027                │
│ Visa ending 4242, expires 08/28                        [Update card] │
└──────────────────────────────────────────────────────────────────────┘
Change plan            ( Monthly | Yearly )
  Free            Starter          Pro
  $0              $__              current plan
  [Review change] [Review change]
Invoices   Dec 14, 2026   $__   Paid   Download
```

Banners, most urgent first:

- **Payment failed:** "Your last payment didn't go through. Update your card by <date> to keep Pro." The date
  is left out if Zoho doesn't give one.
- **Scheduled change:** "Moves to Starter on Jan 14, 2027. [Keep Pro]"
- **Card expiring** before the next charge.

States:

| State | What the page shows |
|---|---|
| No plan, or a hand-set Free record | Free is current; Starter and Pro can be bought |
| Plan billed through Zoho | Everything above |
| Paid plan set by hand (no Zoho link) | Plan and consequences; "This plan is managed by DiamondOS. Contact us to change it." |
| Team covered by its league or organization | "Your plan comes from <name>, which pays for it." Only plans above the covered one can be bought |
| Team whose own plan is lower than its league's | "<league> already gives you Pro. Your own Starter plan is holding you back. Cancel it to get Pro now." |
| Zoho not configured, or that price not set | Plan and consequences; "Contact us" (`/contact?plan=`) instead of buttons |
| Zoho not answering | Plan from our database; "Payment details are unavailable right now." |

The covered-team rules exist because a team's own plan replaces its league's, even when it is lower
(`private.entity_plan_tier`). In the "holding you back" case the cancellation is immediate, not at period end,
and the review step says the unused time isn't refunded.

**Organizations.** The plan covers every league, and every team in those leagues without a plan of its own;
the page lists the leagues and how many teams are covered. A one-league organization's plan is its league's
(existing rule) and shows as the organization's plan. In an organization with two or more leagues, a league
with its own Zoho-billed plan gets a card under "League plans": update card and cancel only, since raising it
is done by upgrading the organization.

## The review step

`…/billing/change?plan=<free|starter|pro>&period=<monthly|yearly>`, a page of its own, so it can be reloaded
and shared with another admin. Sections in order:

1. **What changes, when.** From, to, and the effective date.
2. **You gain** or **You lose:** one line per feature that really changes for this customer.
3. **You keep:** core features, plus features kept because of an override.
4. **What happens to your data.**
5. **Who else is affected** (organizations): the leagues and teams that change, named up to 10, then a count,
   and those that don't change because they have their own plan.
6. **Billing.**
7. A checkbox, "I understand what changes", required for downgrades and cancellations, and two buttons: keep
   the current plan, or continue. Upgrades continue to Zoho's payment page.

### Timing and money

| Change | Takes effect | Billing text |
|---|---|---|
| Free to paid | When payment succeeds | Charged the full period now, then every month or year until cancelled |
| Starter to Pro | When payment succeeds | Charged the difference for the rest of this period now. Zoho shows the exact amount before paying |
| Pro to Starter | End of the paid period | Nothing now, no refund. The new price starts on <date> |
| Paid to Free | End of the paid period | No refund, no more charges |
| Monthly to yearly, same plan | When payment succeeds | Yearly price now, less the unused part of this month |
| Yearly to monthly, same plan | End of the paid year | Nothing now. Monthly charges start on <date> |

A change of both plan and period follows the plan: up is immediate, down waits for the period end. Someone on a
custom price sees that changing plan moves them to the list price. Our page never quotes a prorated amount,
since Zoho's API documents no preview of one.

### What changes for this customer

The lists must match what the app will do, so they come from the resolver, not from comparing plan names. A new
database function `preview_plan_change(p_entity_type, p_entity_id, p_tier)` (service role only):

1. reads `resolve_entity_features` for the entity and everything it reaches (an organization's leagues, and
   their active member teams);
2. in a plpgsql block, applies the change through `set_subscription_plan` (Free means status `cancelled`, so a
   team falls back to its league's plan) and reads them again;
3. raises an exception it catches itself, which rolls the write back, and returns the rows that differ, with
   each entity's tier before and after.

Overrides, league coverage and add-ons are then right by construction, and a refusal such as
`leagues_have_paid_plans` comes back as the reason the change isn't available. A pgTAP test proves nothing
persists.

If the plan includes Player Pro for its players, the review step for any change to Free says how many players
lose it and that they keep it for the plan's grace days. Moving between Starter and Pro keeps the add-on.

### Consequence text

`PLAN_CHANGE_COPY` in `@baseball/shared`: for each `Feature`, a gain line, a loss line and a data line. A test
fails when a catalog feature has no entry, so a new feature can't ship without one. Losses:

| Feature | On losing it | Data |
|---|---|---|
| Pitch type & location | New games can't record them | Recorded pitches are kept |
| Spray charts | New games can't record hit location | Recorded locations are kept |
| Advanced batting / pitching stats | The advanced columns are hidden | Come back on upgrade, all games included |
| Opponent tracking | Opponent stats and AI scouting cards are hidden | Kept |
| League-wide stats | League Stats and Team Comparison are hidden | Kept |
| Unlimited staff | "You have N coaching staff. They all stay, but you can't add anyone while you have 3 or more." | Nobody is removed |
| Parent access | Can't invite or link more parents | Linked parents stay |
| Player documents & availability | Documents and availability can't be opened or added | Kept; N documents |
| Goals & notes | Goals and notes are hidden from everyone | Kept |
| Team announcements | The channel is hidden and nobody can post | History is kept; N messages |
| Topic channels | Topic channels are hidden | Kept; N channels |
| Direct messages | Direct messages are hidden | Kept |
| Push notifications | Practice reminders and pitch count alerts stop | n/a |
| Practice planning | Plans, templates and the drill library are locked | Kept |
| AI practice tools | No AI drafts, game prep or summaries | Saved practices are kept |
| Pitch count compliance | Alerts and the bullpen planner stop. "You must track pitch limits yourself." | Counts are still recorded |
| MaxPreps export | Exports stop | Games are kept |
| Custom branding | Logo and colors stay but can't be changed. Team sponsors stop showing, unless your league's plan includes them | Kept |
| League management | League announcements and sponsors stop showing. Games, fields, schedule builder and import leave the menu | Kept |
| Custom registration form | Extra questions are no longer asked | Questions and answers are kept |

Counts are shown only when above zero. The builder checks each line against the code that enforces the feature
before writing it; where they differ, the code wins and this table is corrected.

## How plans stay in step with Zoho

Zoho decides who has paid. `subscriptions` stays the only thing the app reads for features.

**Catalog.** Eight Zoho plans, coded `dos-{team|org}-{starter|pro}-{monthly|yearly}`. Prices are read from Zoho
and cached for an hour. `/pricing` reads the same source, replacing `PLAN_PRICES` for Starter and Pro, so there
is one place to set a price. A plan missing in Zoho reads "Pricing coming soon" and can't be bought.

**Tables** (service role only, RLS on with no policies):

- `billing_customers`: one per paying entity (team, league or organization), with `zoho_customer_id` unique, the
  entity's name copied, and entity ids `on delete set null`, so a deleted team's customer can still be found. It
  is created through Zoho's API before the first checkout, so any subscription seen later belongs to a known
  entity. A one-league organization's customer belongs to the league, as its plan does, and travels with it.
- `billing_subscriptions`: `zoho_subscription_id` unique, customer, `subscription_id` (our row), plan code, Zoho
  status, amount, period, current period end, scheduled change and its date, payment-problem flag, Zoho's
  last-modified time, and `needs_attention` with a reason.
- `billing_changes`: who asked for which change, from, to, period and when. Append-only.

**Flow.** Zoho calls go through one client, `lib/billing/zoho-client.ts` (OAuth refresh token, server only).

- Subscribe: create the customer if needed, refuse if it already has a live subscription, open a hosted
  new-subscription page, redirect.
- Upgrade, or monthly to yearly: hosted update-subscription page.
- Downgrade, or yearly to monthly: update with `end_of_term`. Cancel: `cancel_at_end`.
- Keep my plan: delete the scheduled change, or reactivate a scheduled cancellation.
- Update card: hosted update-card page.
- The action runs the preview again and refuses with "This changed since you opened it. Review it again." when
  the lists differ from the ones shown.

**Sync.** One function, `syncZohoSubscription(id)`, reads the subscription from Zoho and applies it with
`apply_zoho_subscription`, which under a per-customer lock skips anything older than what is stored, saves the
billing row and calls `set_subscription_plan`, in one transaction. Three things call it:

1. the return from a hosted page (`…/billing?hostedpage_id=`), so the plan is on when they land;
2. the webhook `POST /api/webhooks/zoho-billing`, with a verified signature. Its body is used only to find the
   subscription id, never trusted for the plan;
3. an hourly job, `sync-zoho-billing`, listed in the Jobs panel, which catches anything missed.

| Zoho status | Our status |
|---|---|
| live, non_renewing | active |
| dunning | active, with the payment-problem flag |
| trial | trial |
| unpaid | past_due (paid features off) |
| cancelled, cancelled_from_dunning | cancelled |
| expired, trial_expired | expired |
| creation_failed, future | ignored |

**Needs attention.** `/admin/billing` lists, and the ErrorLog records under `billing.sync`, every case where money
and access could disagree: a live subscription whose team or organization was deleted; two live subscriptions
for one customer; an organization plan closed by the one-league merge while Zoho still charges for it; a plan
that ended in Zoho but that `set_subscription_plan` refuses to end. Nothing is cancelled or refunded
automatically; a platform admin does it in Zoho.

**Hand edits.** `setPlan` refuses to change the tier or status of a plan billed through Zoho ("This plan is billed
through Zoho. Change it there."). Notes and the Player Pro add-on stay editable.

## Security

- Every action authorizes the actor on the server. The entity comes from the route and never from a returned
  hosted page, whose customer must match it.
- New server-only variables: `ZOHO_BILLING_CLIENT_ID`, `ZOHO_BILLING_CLIENT_SECRET`,
  `ZOHO_BILLING_REFRESH_TOKEN`, `ZOHO_BILLING_ORGANIZATION_ID`, `ZOHO_BILLING_WEBHOOK_SECRET`, plus optional data
  center hosts. They are recommended, not required, so the site runs without them.
- Stored about a card: nothing. Brand, last four and expiry are read from Zoho when the page loads.
- ErrorLog areas: `billing.zoho`, `billing.sync`, `billing.webhook`.

## Testing

- Shared, pure: status mapping, change direction and timing, copy completeness, lists from preview rows.
- pgTAP: `preview_plan_change` matches a real change and leaves nothing behind; `apply_zoho_subscription`
  ordering, refusals, the one-league organization and league moves; RLS.
- Web: services against a fake Zoho client (each state above, double checkout, stale preview, wrong customer),
  webhook signatures, authorization per role.
- By hand in a Zoho test organization: one full cycle with a test card.

## Build order

0. **Zoho check, before anything depends on it.** Zoho's docs leave these open: whether an end-of-term downgrade
   needs the card id; the exact webhook signature string; whether reactivating undoes a scheduled cancellation;
   whether the hosted update page shows the prorated amount; the test gateway. If one fails, stop and revise.
1. Preview function, consequence text and review step. Useful alone: with Zoho off, the page explains and links
   to Contact us.
2. Tables, Zoho client, sync, webhook and job.
3. Checkout, card, upgrade, downgrade, cancel, undo, invoices.
4. `/admin/billing` attention list and hand-edit guard; prices on `/pricing`; CLAUDE.md and the runbook.

## What Chance needs to provide

- A Zoho Billing organization with a payment gateway connected, on an edition that includes API access and
  webhooks, with proration on and failed payments set to retry and then cancel.
- The eight prices.
- A refund policy. The page says "no refund" as drafted; change it here if that's wrong.

## Left to the builder

Component structure, exact layout within the existing design system, cache mechanics, and which counts are cheap
enough to show.
