'use client';

import type { JSX } from 'react';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { manageStripeBillingAction } from '@/lib/billing/actions';
import Link from 'next/link';
import {
  PLAN_NAMES,
  PLAYER_PROFILES_TIER,
  SubscriptionTier,
  buildBill,
  tierRank,
  type BillingOwnerType,
  type BillingPeriod,
} from '@baseball/shared';
import { Badge } from '@/components/ui/Badge';
import type { BillingPageData, BillingTeamLine } from '@/lib/services/billing/load-billing';
import {
  contactHref,
  countOf,
  coveringPayer,
  coveringPlanLabel,
  formatCents,
  perPeriod,
} from '@/lib/billing/format';
import {
  awaitingStripeCheckoutActivation,
  canChangePlan,
  leaguePlanOf,
  planOffers,
  playerProfilesOffer,
  selectionFor,
  type PlanOffer,
} from '@/lib/billing/plan-offers';
import { reviewHref } from '@/lib/billing/review-link';
import { BillLines } from './BillLines';
import { BillingSection } from './BillingSection';
import { PRIMARY_BUTTON, SECONDARY_BUTTON, TEXT_LINK } from './billing-styles';

interface BillingPageProps {
  data: BillingPageData;
  /** This page's own path; the review step is below it. */
  basePath: string;
  backHref: string;
  backLabel: string;
  checkoutSuccess?: boolean;
  checkoutReconciliationFailed?: boolean;
}

const PERIODS: ReadonlyArray<{ value: BillingPeriod; label: string }> = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
];

// Trials are entered as a date, stored as its midnight in UTC.
const trialDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });
/** From a date's midnight in UTC until that day is over everywhere, twelve hours after it is in UTC. */
const DAY_OVER_EVERYWHERE_MS = 36 * 60 * 60 * 1000;

/** Nothing ends a trial on its date, so a date gone by is still shown, as past. */
function trialEndText(endsAt: string): string {
  const end = new Date(endsAt);
  const isPast = end.getTime() + DAY_OVER_EVERYWHERE_MS <= Date.now();
  return `Trial end date${isPast ? ' was' : ':'} ${trialDate.format(end)}.`;
}

/** A team's or organization's plan, what it costs and what it could change to. */
export function BillingPage({ data, basePath, backHref, backLabel, checkoutSuccess = false, checkoutReconciliationFailed = false }: BillingPageProps): JSX.Element {
  const [period, setPeriod] = useState<BillingPeriod>(data.current.period);
  const finalizingCheckout = checkoutSuccess && awaitingStripeCheckoutActivation(data);
  const { owner, readOnly } = data;
  const plans = planOffers(data, period);

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-8">
      <header>
        <Link href={backHref} className={`text-sm ${TEXT_LINK}`}>
          ← {backLabel}
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-gray-900">Billing</h1>
        <p className="break-words text-gray-500">{owner.name}</p>
      </header>

      {readOnly && (
        <p role="note" className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          You&apos;re viewing this as a platform admin, so you can look but not change the plan here.
        </p>
      )}

      <YourPlan data={data} basePath={basePath} finalizingCheckout={finalizingCheckout} checkoutReconciliationFailed={checkoutReconciliationFailed} />
      {data.stripe && <p className="text-sm text-gray-600">Online checkout is available for monthly team plans. Contact us for annual billing and player profiles.</p>}

      {!finalizingCheckout && plans.length > 0 && (
        <BillingSection id="change-plan" title={canChangePlan(data) ? 'Change plan' : 'Plans'}>
          <PeriodChoice period={period} onChange={setPeriod} />
          <ul className={`grid gap-4 ${plans.length > 3 ? 'sm:grid-cols-2 xl:grid-cols-4' : 'lg:grid-cols-3'}`}>
            {plans.map(({ tier, offer }) => (
              <PlanCard key={tier} data={data} tier={tier} offer={offer} period={period} basePath={basePath} />
            ))}
          </ul>
        </BillingSection>
      )}

      {/* A team held back has one thing to do: use its league's plan. */}
      {!finalizingCheckout && (data.state.kind !== 'held_back' || data.playerProfilesFrom !== undefined) && (
        <PlayerProfiles data={data} period={period} basePath={basePath} />
      )}
      {data.stripe && (data.stripe.invoices.length > 0 || data.stripe.invoicesUnavailable) && (
        <BillingSection id="invoices" title="Invoices">
          {data.stripe.invoicesUnavailable && <p className="text-sm text-gray-600">Invoice history is unavailable right now.</p>}
          <ul className="divide-y divide-gray-100 text-sm text-gray-700">
            {data.stripe.invoices.map((invoice, index) => (
              <li key={index} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{trialDate.format(new Date(invoice.date))}</span>
                <span>{formatCents(invoice.totalCents)} · {invoice.status}</span>
                {invoice.href && <a href={invoice.href} target="_blank" rel="noreferrer" className={TEXT_LINK}>View invoice</a>}
              </li>
            ))}
          </ul>
        </BillingSection>
      )}
      {owner.type === 'organization' && <Teams teams={data.teams} />}
    </div>
  );
}

function YourPlan({ data, basePath, finalizingCheckout, checkoutReconciliationFailed }: { data: BillingPageData; basePath: string; finalizingCheckout: boolean; checkoutReconciliationFailed: boolean }): JSX.Element {
  const { current, readOnly, state } = data;
  return (
    <BillingSection id="your-plan" title="Your plan">
      <p className="text-xl font-bold text-gray-900">
        {PLAN_NAMES[current.tier]}
        {current.playerProfiles && <span className="text-base font-medium text-gray-600"> with player profiles</span>}
      </p>
      <PlanState data={data} />
      {data.stripe && <StripeBillingDetails data={data} finalizingCheckout={finalizingCheckout} checkoutReconciliationFailed={checkoutReconciliationFailed} />}
      {state.kind === 'held_back' && state.canUseLeaguePlan && (
        <Link
          href={reviewHref(basePath, { ...current, tier: SubscriptionTier.FREE })}
          className={readOnly ? SECONDARY_BUTTON : PRIMARY_BUTTON}
        >
          {readOnly ? `See what changes on ${state.by}'s plan` : `Use ${state.by}'s plan`}
        </Link>
      )}
    </BillingSection>
  );
}

/** Where the plan comes from, or what stands in the way of changing it. */
function PlanState({ data }: { data: BillingPageData }): JSX.Element {
  const { current, readOnly, state } = data;
  const contact = readOnly ? 'Contact us' : <Link href="/contact" className={TEXT_LINK}>Contact us</Link>;
  const text = 'text-sm text-gray-700';
  switch (state.kind) {
    case 'free':
      return <p className={text}>You&apos;re on the Free plan.</p>;
    case 'stripe':
      return <p className={text}>Your subscription is billed through Stripe.</p>;
    case 'managed':
      return <p className={text}>This plan is managed by InningLink. {contact} to change it.</p>;
    case 'trial':
      return (
        <p className={text}>
          You&apos;re on a trial.
          {state.endsAt && ` ${trialEndText(state.endsAt)}`}
          {state.fallback && ` ${coveringPlanLabel(state.fallback)} covers your team without it.`}
          {(!state.fallback || tierRank(state.fallback.tier) < tierRank(SubscriptionTier.ALL_STAR)) &&
            ' A paid plan replaces the trial.'}
        </p>
      );
    case 'covered':
      return <p className={text}>Your plan comes from {coveringPayer(state)}, so there&apos;s nothing for you to pay.</p>;
    case 'held_back': {
      // Only its own Free record lets a team switch, whatever its tournament gives it meanwhile.
      const ownTier = state.canUseLeaguePlan ? SubscriptionTier.FREE : current.tier;
      return (
        <p className={text}>
          {coveringPayer(state)} already gives you {PLAN_NAMES[state.tier]}. Your own {PLAN_NAMES[ownTier]} plan is
          holding you back.
          {!state.canUseLeaguePlan && <> {contact} to switch to {state.by}&apos;s plan.</>}
        </p>
      );
    }
  }
}

/** Shows the verified Stripe status and opens its hosted payment-method flow. */
function StripeBillingDetails({ data, finalizingCheckout, checkoutReconciliationFailed }: { data: BillingPageData; finalizingCheckout: boolean; checkoutReconciliationFailed: boolean }): JSX.Element | null {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stripe = data.stripe;
  useEffect(() => {
    if (!finalizingCheckout || checkoutReconciliationFailed) return;
    const timer = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(timer);
  }, [finalizingCheckout, checkoutReconciliationFailed, router]);
  if (!stripe || (!stripe.hasSubscription && !stripe.pendingCheckout)) return null;
  async function act(action: 'manage' | 'cancel_checkout' | 'keep_plan' | 'cancel_subscription'): Promise<void> {
    if (action === 'cancel_subscription' && !window.confirm('Cancel this Stripe subscription? If access has already ended, cancellation takes effect immediately.')) return;
    setPending(true);
    setError(null);
    try {
      const result = await manageStripeBillingAction({ teamId: data.owner.id, action, ...(action === 'cancel_subscription' && { confirmed: true }) });
      if (!result.ok) setError(result.error);
      else if (result.data) window.location.assign(result.data);
      else router.refresh();
    } catch (thrown) {
      console.error('[billing] Stripe account action failed', thrown);
      setError('Something went wrong. Please try again.');
    } finally {
      setPending(false);
    }
  }
  const endDate = stripe.cancelAt ?? stripe.periodEnd;
  const end = endDate ? trialDate.format(new Date(endDate)) : null;
  const scheduled = stripe.cancelAtPeriodEnd || stripe.scheduleActive || stripe.scheduledPlan != null;
  return (
    <div className="space-y-2 text-sm text-gray-700">
      {finalizingCheckout && !checkoutReconciliationFailed && <p role="status">Confirming your payment with Stripe. This page will refresh automatically while your plan activates.</p>}
      {finalizingCheckout && checkoutReconciliationFailed && (
        <div>
          <p role="alert">We couldn&apos;t confirm your payment with Stripe yet. Retry to check your subscription.</p>
          <button type="button" onClick={() => router.refresh()} className={SECONDARY_BUTTON}>Retry payment confirmation</button>
        </div>
      )}
      {stripe.pendingCheckout && !finalizingCheckout && <p>A checkout is in progress. Return to the same plan to resume it, or cancel the checkout.</p>}
      {stripe.status === 'past_due' && <p role="alert">Payment failed. Update your payment method to keep your subscription.</p>}
      {stripe.status === 'incomplete' && <p>Payment is pending. Your new plan activates once payment succeeds.</p>}
      {stripe.status === 'unpaid' && <p role="alert">Your subscription is unpaid. Update your payment method to resolve the payment.</p>}
      {end && <p>{stripe.cancelAtPeriodEnd ? 'Subscription ends' : 'Current billing period ends'} {end}.</p>}
      {stripe.scheduledPlan && !stripe.cancelAtPeriodEnd && (
        <p role="status">Scheduled change to {PLAN_NAMES[stripe.scheduledPlan.tier]} on {trialDate.format(new Date(stripe.scheduledPlan.effectiveAt))}.</p>
      )}
      {stripe.scheduleActive && !stripe.scheduledPlan && !stripe.cancelAtPeriodEnd && <p role="status">A subscription change is scheduled. Contact InningLink to change it.</p>}
      {!data.readOnly && stripe.hasSubscription && (stripe.cancelAtPeriodEnd || stripe.scheduledPlan) && (
        <button type="button" disabled={pending} onClick={() => void act('keep_plan')} className={SECONDARY_BUTTON}>{data.state.kind === 'stripe' ? `Keep ${PLAN_NAMES[data.current.tier]}` : 'Undo scheduled change'}</button>
      )}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {!data.readOnly && stripe.hasSubscription && (
        <button type="button" disabled={pending} onClick={() => void act('manage')} className={SECONDARY_BUTTON}>Update payment method</button>
      )}
      {!data.readOnly && stripe.hasSubscription && data.state.kind !== 'stripe' && !scheduled && !finalizingCheckout && (
        <button type="button" disabled={pending} onClick={() => void act('cancel_subscription')} className={SECONDARY_BUTTON}>Cancel Stripe subscription</button>
      )}
      {!data.readOnly && stripe.pendingCheckout && !finalizingCheckout && (
        <button type="button" disabled={pending} onClick={() => void act('cancel_checkout')} className={SECONDARY_BUTTON}>Cancel checkout</button>
      )}
    </div>
  );
}

function PeriodChoice({
  period,
  onChange,
}: {
  period: BillingPeriod;
  onChange: (period: BillingPeriod) => void;
}): JSX.Element {
  return (
    <fieldset>
      <legend className="sr-only">Show prices by</legend>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-gray-700">
        {PERIODS.map(({ value, label }) => (
          <label key={value} className="flex items-center gap-2">
            <input
              type="radio"
              name="billing-period"
              value={value}
              checked={period === value}
              onChange={() => onChange(value)}
              className="h-4 w-4 border-gray-300 text-brand-700 focus:ring-brand-500"
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function OfferLink({ offer, basePath }: { offer: PlanOffer; basePath: string }): JSX.Element {
  return (
    <Link href={reviewHref(basePath, offer.to)} className={SECONDARY_BUTTON}>
      {offer.label}
      <span className="sr-only">{` ${offer.about}`}</span>
    </Link>
  );
}

function ContactLink({
  owner,
  tier,
  about,
}: {
  owner: BillingOwnerType;
  tier: SubscriptionTier;
  about: string;
}): JSX.Element {
  return (
    <Link href={contactHref(owner, tier)} className={SECONDARY_BUTTON}>
      Contact us<span className="sr-only">{` about ${about}`}</span>
    </Link>
  );
}

function PlanCard({
  data,
  tier,
  offer,
  period,
  basePath,
}: {
  data: BillingPageData;
  tier: SubscriptionTier;
  offer: PlanOffer | null;
  period: BillingPeriod;
  basePath: string;
}): JSX.Element {
  const { players, prices, teams } = data;
  const isCurrent = tier === data.current.tier;
  const bill = buildBill(data.owner.type, selectionFor(data, tier, period), teams.counted, players, prices);
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-lg border border-gray-200 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold text-gray-900">{PLAN_NAMES[tier]}</h3>
        {isCurrent && <Badge>Current plan</Badge>}
      </div>
      <PlanPrice data={data} tier={tier} period={period} bill={bill} />
      {offer && (
        <div className="mt-auto">
          {bill || !canChangePlan(data) ? (
            <OfferLink offer={offer} basePath={basePath} />
          ) : (
            <ContactLink owner={data.owner.type} tier={tier} about={PLAN_NAMES[tier]} />
          )}
        </div>
      )}
    </li>
  );
}

/** What the plan costs at list price, or where the current one comes from. */
function PlanPrice({
  data,
  tier,
  period,
  bill,
}: {
  data: BillingPageData;
  tier: SubscriptionTier;
  period: BillingPeriod;
  bill: ReturnType<typeof buildBill>;
}): JSX.Element {
  const { current, owner, state } = data;
  const text = 'text-sm text-gray-600';
  if (tier === current.tier && state.kind === 'covered') return <p className={text}>Included with {state.by}</p>;
  // Prices set by hand vary, so the list price isn't shown as this customer's bill.
  if (tier === current.tier && state.kind === 'managed') return <p className={text}>Your price was set with InningLink.</p>;
  if (tier === SubscriptionTier.FREE) {
    const fallback = state.kind === 'managed' || state.kind === 'stripe' ? state.fallback : undefined;
    return (
      <>
        <p className={text}>$0</p>
        {fallback && <p className={text}>Your team would go to {coveringPlanLabel(fallback)}.</p>}
      </>
    );
  }
  // A trial of a plan its league already gives: there is nothing here to buy.
  const leaguePlan = leaguePlanOf(state);
  if (tier === current.tier && leaguePlan && tierRank(leaguePlan.tier) >= tierRank(tier)) {
    return <p className={text}>On trial</p>;
  }
  if (!bill) return <p className={text}>No price set yet</p>;
  // What the plan costs whatever the number of teams and players: "$19.99 base + $1.99 per team".
  const listPrice = bill.lines
    .filter((line) => line.kind !== 'players')
    .map((line) => `${formatCents(line.unitCents)} ${line.kind === 'base' ? 'base' : 'per team'}`)
    .join(' + ');
  return (
    <>
      <p className={text}>{`${listPrice}, ${perPeriod(period)}`}</p>
      {(owner.type === 'organization' || bill.lines.length > 1) && <BillLines bill={bill} period={period} />}
    </>
  );
}

function PlayerProfiles({
  data,
  period,
  basePath,
}: {
  data: BillingPageData;
  period: BillingPeriod;
  basePath: string;
}): JSX.Element {
  const offer = playerProfilesOffer(data, period);
  const priced = data.prices.perPlayer !== null;
  const needsHigherPlan =
    data.current.tier !== PLAYER_PROFILES_TIER &&
    !data.current.playerProfiles &&
    data.playerProfilesFrom === undefined;
  return (
    <BillingSection id="player-profiles" title="Player profiles">
      <div className="space-y-1 text-sm text-gray-700">
        <p>
          Player Pro for every player with a login: a recruiting page with career stats, highlights and photos.
          {needsHigherPlan && ` Needs the ${PLAN_NAMES[PLAYER_PROFILES_TIER]} plan.`}
        </p>
        <p>
          {profilesPrice(data, period)} {playersCounted(data)}
        </p>
      </div>
      {offer &&
        (priced || !canChangePlan(data) ? (
          <OfferLink offer={offer} basePath={basePath} />
        ) : (
          <ContactLink owner={data.owner.type} tier={PLAYER_PROFILES_TIER} about="player profiles" />
        ))}
    </BillingSection>
  );
}

/**
 * The list price, unless a plan already includes them or, with the plan
 * they're sold with from its league, only the league's can.
 */
function profilesPrice({ current, playerProfilesFrom, prices, state }: BillingPageData, period: BillingPeriod): string {
  if (playerProfilesFrom !== undefined) return `${playerProfilesFrom}'s plan already includes them.`;
  const leaguePlan = leaguePlanOf(state);
  const givenByLeague = leaguePlan?.tier === PLAYER_PROFILES_TIER;
  if (current.playerProfiles && (state.kind === 'managed' || givenByLeague)) return 'Your plan includes them.';
  if (leaguePlan && givenByLeague) return `${coveringPayer(leaguePlan)} can add player profiles to its plan.`;
  if (prices.perPlayer === null) return '';
  const unitCents = prices.perPlayer * (period === 'yearly' ? 12 : 1);
  return `${formatCents(unitCents)} per player, ${perPeriod(period)}.`;
}

function playersCounted({ owner, players }: BillingPageData): string {
  const where = owner.type === 'organization' ? ' on the teams your bill counts' : '';
  return players === 0 ? `No players have a login yet${where}.` : `${countOf(players, 'player')} with a login now${where}.`;
}

function reasonNotCounted(team: BillingTeamLine): string {
  return team.reason === 'league_plan'
    ? `Not counted: ${team.leagueName} has a plan of its own`
    : 'Not counted: has a plan of its own';
}

function Teams({ teams: { counted, list } }: { teams: BillingPageData['teams'] }): JSX.Element {
  // By id: two leagues may share a name.
  const leagues = [...new Map(list.map((team) => [team.leagueId, team.leagueName]))];
  return (
    <BillingSection id="teams" title="Teams">
      <p className="text-sm text-gray-700">
        {counted === 0
          ? 'No teams count toward the bill. A paid plan is billed for at least one team.'
          : `${countOf(counted, 'team')} ${counted === 1 ? 'counts' : 'count'} toward the bill.`}
      </p>
      {leagues.map(([leagueId, leagueName]) => (
        <div key={leagueId}>
          <h3 className="break-words text-sm font-semibold text-gray-900">{leagueName}</h3>
          <ul className="mt-1 divide-y divide-gray-100">
            {list
              .filter((team) => team.leagueId === leagueId)
              .map((team) => (
                <li key={team.id} className="flex flex-wrap justify-between gap-x-4 py-1.5 text-sm text-gray-700">
                  <span className="min-w-0 break-words">{team.name}</span>
                  {!team.counted && <span className="text-gray-500">{reasonNotCounted(team)}</span>}
                </li>
              ))}
          </ul>
        </div>
      ))}
    </BillingSection>
  );
}
