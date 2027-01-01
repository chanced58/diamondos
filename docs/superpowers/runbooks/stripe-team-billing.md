# Stripe team billing

Stripe replaces the previously proposed Zoho Billing payment processor. The existing
InningLink team Billing page and consequence review remain the entry point. The three
monthly subscriptions in the sandbox are Starter ($3.99), Pro ($5.99), and All-Star
($7.99), each for one team. The unpurchased Free plan needs no Stripe product.

## Local sandbox

1. Apply all migrations, including `20270104000006_stripe_team_billing.sql` and `20270104000007_stripe_billing_privileges.sql`, to an
   isolated local Supabase database. Use a local or dedicated test database, never
   a live production database for test payments.
2. Copy the Supabase API URL and local service/anon keys to `apps/web/.env.local`.
   Set `NEXT_PUBLIC_APP_URL=http://localhost:3001` and `BILLING_PAGE_ENABLED=true`.
3. Set these server-only values in that same ignored file. The price and portal
   IDs below are for the First to Third Labs LLC sandbox configured for InningLink.

   ```dotenv
   STRIPE_BILLING_ENABLED=true
   STRIPE_MODE=test
   STRIPE_SECRET_KEY=<sandbox sk_test or rk_test key>
   STRIPE_TEAM_STARTER_PRICE_ID=price_1UsnCTRkwPcTyyYOcFApHzZA
   STRIPE_TEAM_PRO_PRICE_ID=price_1UsnCpRkwPcTyyYOrkG2eRWe
   STRIPE_TEAM_ALL_STAR_PRICE_ID=price_1UsnD7RkwPcTyyYOGn768zUg
   STRIPE_RETIRED_TEAM_PRICES={}
   STRIPE_PORTAL_CONFIGURATION_ID=bpc_1UsnE1RkwPcTyyYOLvxqWEtz
   STRIPE_WEBHOOK_SECRET=<local Stripe listener signing secret>
   ```

   For a hosted staging database, set `STRIPE_TEST_SUPABASE_URL` to the same
   staging project URL. Keep API keys and signing secrets out of version control.

4. Authenticate the Stripe CLI against the sandbox. Run a local listener:

   ```sh
   stripe listen --events checkout.session.completed,checkout.session.expired,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,customer.updated,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,customer.subscription.paused,customer.subscription.resumed,invoice.paid,invoice.payment_failed --forward-to localhost:3001/api/stripe/webhook
   ```

   Put the listener's signing secret into the ignored env file, then run
   `pnpm dev:web`. Use a local head coach or athletic director for a Free team.
5. From Team Admin → Billing, choose a monthly plan, review the consequences,
   and continue to Checkout. Use a Stripe test card. Once the signed webhook
   reconciles the paid subscription, Billing and the feature resolver show the
   new tier. Verify an upgrade, a failed renewal/retry, and a cancellation.

For a hosted test deployment, register a **snapshot** webhook destination in
the same Stripe sandbox with URL `https://<staging-host>/api/stripe/webhook` and
the event types above. Use its endpoint signing secret instead of the CLI secret.

## Behavior

- A service-role-only row in `stripe_team_billing` binds a Stripe customer and
  subscription to an authorized team's checkout attempt. Repeat clicks reuse
  the same Stripe Checkout idempotency key. The unrelated dashboard payment
  link is a demonstration and never grants team features.
- The webhook verifies the signature using the raw request body, retrieves the
  current Stripe subscription, checks the configured price, quantity, currency,
  and mode, and reconciles atomically with an optimistic database version.
  Retried and out-of-order deliveries cannot replace a newer checkout.
- The existing `subscriptions` table remains the source of feature access.
  A paid invoice activates its plan, a failed renewal keeps the previously paid
  tier for up to 14 days after the first `past_due` event while Stripe retries.
  An hourly database job closes the plan after grace expires, even if Stripe
  emits no further event. Terminal unpaid/canceled/paused states close the
  Stripe-owned plan without requiring a catalog match. A team can then fall
  back to its league or Free. A paid recovery restores the Stripe plan.
- Stripe Checkout is used for the first charge. Reviewed changes for an existing
  subscription use scoped customer-portal flows. The configured portal applies
  upgrades immediately with proration and lower-cost changes/cancellations at
  renewal. Payment-method updates use their own flow; `customer.updated`
  propagates the customer default to the owned subscription for subsequent
  renewals and retries. Scheduled cancellations and downgrades are displayed
  with a keep-plan action, and another change requires undoing the schedule.
  An open subscription whose paid access has ended can be canceled from Billing.
- When replacing a price, include the previous ID in `STRIPE_RETIRED_TEAM_PRICES`
  (for example `{"price_previous_starter":"starter"}`) in the same deploy as
  the catalog change. Existing subscriptions can renew at their legacy amount;
  new purchases still require the current price. Retain old IDs until those
  subscribers have migrated or canceled.
- A checkout return reconciles the stored session immediately and refreshes
  while awaiting payment confirmation. Definitively rejected requests release
  their reservation; unknown outcomes can be resumed until Stripe's 24-hour
  idempotency window expires. A deleted customer is replaced on resubscription.
- Expired checkouts and closed subscriptions no longer block team deletion.
  Close payable checkouts and open subscriptions before deleting teams or using
  the platform reset action.
- Manual plan changes are refused while a Stripe checkout or subscription is
  open. Pre-existing manual paid plans keep their current access and are still
  managed by InningLink. The new integration does not sell annual subscriptions,
  player-profile add-ons, organization/league plans or tournament packs through
  Stripe yet. Their review pages continue to provide the existing contact path.

## Release

1. Apply both Stripe migrations before deploying the web code, keeping Stripe
   billing disabled. The old `set_subscription_plan` service-role grant remains
   available so the deployed web version and a web rollback can still run.
2. Deploy and verify the web version using `set_manual_subscription_plan`.
   In a separate post-deploy migration PR, revoke the legacy service-role grant
   before enabling Stripe. The SQL for that migration is:

   ```sql
   revoke execute on function public.set_subscription_plan(text, uuid, public.subscription_tier, public.subscription_status, jsonb, uuid, boolean) from service_role;
   ```

   If rolling back to web code that calls the legacy RPC, disable Stripe
   checkout first, verify there are no open Stripe billing records, and restore
   the grant with a rollback migration before switching web versions.
3. Verify the live Stripe account, create the production prices and portal
   configuration, register the live webhook including `customer.updated`, and
   meet the relevant release prerequisites in the self-serve billing design.
   Under Billing → Revenue recovery → Retries, configure retries for no more
   than 14 days and set the final action to cancel the subscription or mark it
   unpaid. The app's independent grace cutoff also applies if Stripe leaves it
   `past_due`.
4. Configure `STRIPE_MODE=live` with live credentials and live price IDs, then
   enable Stripe billing. The sandbox IDs and secrets do not work in live mode.
