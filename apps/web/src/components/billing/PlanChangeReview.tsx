'use client';

import type { JSX, ReactNode } from 'react';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Feature, PLAN_CHANGE_COPY } from '@baseball/shared';
import type { PlanChangeReviewData } from '@/lib/services/billing/preview-change';
import { applyLeaguePlanAction, startStripePlanChangeAction } from '@/lib/billing/actions';
import {
  billingText,
  effectiveText,
  fromLabel,
  leaguePlanName,
  playerProfilesLoss,
  toLabel,
} from '@/lib/billing/change-text';
import { contactHref, countOf } from '@/lib/billing/format';
import { BillLines } from './BillLines';
import { BillingSection } from './BillingSection';
import { CARD, PRIMARY_BUTTON, SECONDARY_BUTTON, TEXT_LINK } from './billing-styles';

interface PlanChangeReviewProps {
  review: PlanChangeReviewData;
  billingHref: string;
}

interface ChangeItem {
  label: string;
  text: string;
  data: string | null;
}

/** Everything a plan change does to this customer, before they make it. */
export function PlanChangeReview({ review, billingHref }: PlanChangeReviewProps): JSX.Element {
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 sm:p-8">
      <header>
        <Link href={billingHref} className={`text-sm ${TEXT_LINK}`}>
          <span aria-hidden="true">← </span>Back to billing
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-gray-900">Review your change</h1>
        <p className="break-words text-gray-500">{review.owner.name}</p>
      </header>
      {review.unavailable !== null ? (
        <Unavailable review={review} reason={review.unavailable} />
      ) : (
        <Details review={review} billingHref={billingHref} />
      )}
    </div>
  );
}

function Unavailable({ review, reason }: { review: PlanChangeReviewData; reason: string }): JSX.Element {
  return (
    <div className={`${CARD} space-y-4`}>
      <p className="text-sm text-gray-700">
        {fromLabel(review)} to {toLabel(review)}
      </p>
      <p className="font-medium text-gray-900">{reason}</p>
      {!review.readOnly && (
        <Link href={contactHref(review.owner.type, review.to.tier)} className={PRIMARY_BUTTON}>
          Contact us
        </Link>
      )}
    </div>
  );
}

function lossItems(review: PlanChangeReviewData): ChangeItem[] {
  const profiles = playerProfilesLoss(review);
  if (profiles === null) return review.losses;
  return [...review.losses, { label: 'Player profiles', text: profiles, data: PLAN_CHANGE_COPY[Feature.PLAYER_PRO].data({}) }];
}

function Details({ review, billingHref }: PlanChangeReviewProps): JSX.Element {
  const { affected, bill, gains, keeps } = review;
  const losses = lossItems(review);
  const kept = losses.filter((item) => item.data !== null);
  const hasAffected = affected.total > 0 || affected.unaffected > 0;

  return (
    <>
      <BillingSection id="what-changes" title="What changes, and when">
        <dl className="grid gap-3 text-sm md:grid-cols-3">
          <Fact term="From">{fromLabel(review)}</Fact>
          <Fact term="To">{toLabel(review)}</Fact>
          <Fact term="Takes effect">{effectiveText(review)}</Fact>
        </dl>
        {gains.length === 0 && losses.length === 0 && (
          <p className="text-sm text-gray-700">Nothing changes for your features.</p>
        )}
      </BillingSection>

      {gains.length > 0 && (
        <BillingSection id="you-gain" title="You gain">
          <ItemList items={gains} read={(item) => item.text} />
        </BillingSection>
      )}
      {losses.length > 0 && (
        <BillingSection id="you-lose" title="You lose">
          <ItemList items={losses} read={(item) => item.text} />
        </BillingSection>
      )}
      {keeps.length > 0 && (
        <BillingSection id="you-keep" title="You keep">
          <ul className="grid list-disc gap-x-8 gap-y-1 pl-5 text-sm text-gray-700 md:grid-cols-2">
            {keeps.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        </BillingSection>
      )}
      {kept.length > 0 && (
        <BillingSection id="your-data" title="What happens to your data">
          <ItemList items={kept} read={(item) => item.data} />
        </BillingSection>
      )}
      {hasAffected && (
        <BillingSection id="who-else" title="Who else is affected">
          <Affected affected={affected} />
        </BillingSection>
      )}

      <BillingSection id="billing" title="Billing">
        <p className="text-sm text-gray-700">{billingText(review)}</p>
        {bill && (
          <div className="max-w-sm space-y-2">
            <h3 className="text-sm font-semibold text-gray-900">New bill</h3>
            <BillLines bill={bill} period={review.to.period} />
          </div>
        )}
        {/* For a plan set by hand, the text above already says who to ask. */}
        {!bill && !review.isManaged && <p className="text-sm text-gray-700">Contact us for the price.</p>}
      </BillingSection>

      {review.readOnly ? (
        <p role="note" className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          You&apos;re viewing this as a platform admin, so you can look but not make this change here.
        </p>
      ) : (
        <Decision review={review} billingHref={billingHref} losesSomething={losses.length > 0} />
      )}
    </>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }): JSX.Element {
  return (
    <div className="min-w-0">
      <dt className="text-gray-500">{term}</dt>
      <dd className="break-words font-medium text-gray-900">{children}</dd>
    </div>
  );
}

function ItemList({ items, read }: { items: ChangeItem[]; read: (item: ChangeItem) => string | null }): JSX.Element {
  return (
    <ul className="space-y-3 text-sm">
      {items.map((item) => (
        <li key={item.label}>
          <span className="block font-medium text-gray-900">{item.label}</span>
          <span className="block text-gray-700">{read(item)}</span>
        </li>
      ))}
    </ul>
  );
}

function Affected({ affected: { names, total, unaffected } }: { affected: PlanChangeReviewData['affected'] }): JSX.Element {
  const unnamed = total - names.length;
  return (
    <div className="space-y-2 text-sm text-gray-700">
      {total > 0 && (
        <>
          <p>These leagues and teams change too:</p>
          <ul className="list-disc space-y-1 pl-5">
            {names.map((name, index) => (
              // Two teams may share a name, and the list never reorders.
              <li key={index} className="break-words">
                {name}
              </li>
            ))}
            {unnamed > 0 && <li>and {unnamed} more</li>}
          </ul>
        </>
      )}
      {unaffected > 0 && (
        <p>
          {unaffected === 1
            ? "1 team on another plan doesn't change."
            : `${countOf(unaffected, 'team')} on other plans don't change.`}
        </p>
      )}
    </div>
  );
}

const TICK_HINT_ID = 'understand-hint';

/**
 * Whether there is something to understand first: any loss, and any step down
 * but two that change nothing, the team's own plan for a league plan that gives
 * the same, and only its own player profiles while another plan gives them.
 */
function needsUnderstanding(review: PlanChangeReviewData, losesSomething: boolean): boolean {
  const { fallback, from, gains, kind, playerProfilesFrom, to } = review;
  if (losesSomething) return true;
  if (kind !== 'downgrade' && kind !== 'cancel') return false;
  const isSwapForLeaguePlan = fallback !== null && gains.length === 0;
  const onlyDropsKeptProfiles =
    playerProfilesFrom !== null && from.playerProfiles && from.tier === to.tier && from.period === to.period;
  return !isSwapForLeaguePlan && !onlyDropsKeptProfiles;
}

/** The tick a loss needs, then the two ways on: keep the current plan, or continue. */
function Decision({
  review,
  billingHref,
  losesSomething,
}: PlanChangeReviewProps & { losesSomething: boolean }): JSX.Element {
  const router = useRouter();
  const [understood, setUnderstood] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsTick = needsUnderstanding(review, losesSomething);
  const stripeAction = review.stripeAction === true;
  const blocked = (needsTick || (stripeAction && (review.kind === 'downgrade' || review.kind === 'cancel'))) && !understood;
  const useLeaguePlan = review.kind === 'use_league_plan';
  const describedBy = blocked ? TICK_HINT_ID : undefined;

  async function applyPlan(): Promise<void> {
    setError(null);
    setIsPending(true);
    try {
      const refused = await applyLeaguePlanAction(review.owner.id, review.confirmation ?? '');
      if (refused === null) {
        router.push(billingHref);
        router.refresh();
        return;
      }
      setError(refused);
    } catch (thrown) {
      console.error(`[billing] use league plan failed team=${review.owner.id}:`, thrown);
      setError('Something went wrong. Please try again.');
    }
    setIsPending(false);
  }

  async function openStripe(): Promise<void> {
    setError(null);
    setIsPending(true);
    try {
      const result = await startStripePlanChangeAction({
        teamId: review.owner.id, plan: review.to.tier, period: review.to.period,
        players: review.to.playerProfiles, confirmation: review.confirmation, understood,
      });
      if (result.ok) {
        window.location.assign(result.data);
        return;
      }
      setError(result.error);
    } catch (thrown) {
      console.error('[billing] Stripe checkout failed', thrown);
      setError('Something went wrong. Please try again.');
    }
    setIsPending(false);
  }

  return (
    <div className={`${CARD} space-y-4`}>
      {(needsTick || (stripeAction && (review.kind === 'downgrade' || review.kind === 'cancel'))) && (
        <div className="space-y-1">
          <label className="flex items-start gap-2 text-sm font-medium text-gray-900">
            <input
              type="checkbox"
              required
              checked={understood}
              onChange={(event) => setUnderstood(event.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 text-brand-700 focus:ring-brand-500"
            />
            I understand what changes (required)
          </label>
          {blocked && (
            <p id={TICK_HINT_ID} className="pl-6 text-sm text-gray-600">
              Tick this box to continue.
            </p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-3 sm:flex-row">
        <Link href={billingHref} className={SECONDARY_BUTTON}>
          Keep current plan
        </Link>
        {useLeaguePlan && (
          <button
            type="button"
            disabled={blocked || isPending}
            aria-describedby={describedBy}
            onClick={() => void applyPlan()}
            className={PRIMARY_BUTTON}
          >
            {`Use ${leaguePlanName(review)}`}
          </button>
        )}
        {stripeAction && (
          <button type="button" disabled={blocked || isPending} aria-describedby={describedBy}
            onClick={() => void openStripe()} className={PRIMARY_BUTTON}>
            {review.kind === 'subscribe' ? 'Continue to checkout' : 'Continue to Stripe'}
          </button>
        )}
        {!stripeAction && !useLeaguePlan && blocked && (
          <button type="button" disabled aria-describedby={describedBy} className={PRIMARY_BUTTON}>
            Contact us to continue
          </button>
        )}
        {!stripeAction && !useLeaguePlan && !blocked && (
          <Link href={contactHref(review.owner.type, review.to.tier)} className={PRIMARY_BUTTON}>
            Contact us to continue
          </Link>
        )}
      </div>
    </div>
  );
}
