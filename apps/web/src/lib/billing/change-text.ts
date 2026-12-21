import type { PlanSelection } from '@baseball/shared';
import type { PlanChangeReviewData } from '@/lib/services/billing/preview-change';
import { PLAN_LABEL, countOf, coveringPlanLabel } from './format';

/** The sentences of the review step (spec: "The review step", timing table). */

type Review = PlanChangeReviewData;

const PERIOD_ENDS = "when the period you've paid for ends";

/** The same plan, paid by the month instead of the year or the other way round. */
function isPeriodSwitch({ kind, from, to }: Review): boolean {
  return (kind === 'upgrade' || kind === 'downgrade') && from.tier === to.tier && from.period !== to.period;
}

export function leaguePlanName({ leaguePlan }: Review): string {
  return leaguePlan ? `${leaguePlan}'s plan` : "your league's plan";
}

function selectionLabel({ tier, period, playerProfiles }: PlanSelection, withPeriod: boolean): string {
  return `${PLAN_LABEL[tier]}${withPeriod ? `, ${period}` : ''}${playerProfiles ? ', with player profiles' : ''}`;
}

/** A covered team buying a plan of its own, on top of what its league's plan gives. */
function isBoughtOverLeaguePlan({ kind, leaguePlan }: Review): boolean {
  return kind === 'subscribe' && leaguePlan !== null;
}

/** The current plan's period is named only for a switch of period: plans set by hand don't record one. */
export function fromLabel(review: Review): string {
  const label = selectionLabel(review.from, isPeriodSwitch(review));
  if (review.onTrial) return `${label} (trial)`;
  return isBoughtOverLeaguePlan(review) ? `${label} (from ${review.leaguePlan})` : label;
}

export function toLabel(review: Review): string {
  if (review.kind === 'use_league_plan') return leaguePlanName(review);
  if (review.fallback) return coveringPlanLabel(review.fallback);
  const label = selectionLabel(review.to, review.kind !== 'cancel');
  const keepsProfiles =
    isBoughtOverLeaguePlan(review) && review.from.playerProfiles && !review.to.playerProfiles && !review.playerProfilesEnd;
  return keepsProfiles ? `${label}, keeping your player profiles` : label;
}

export function effectiveText(review: Review): string {
  if (review.takesEffect === 'now') return 'Right away';
  if (review.takesEffect === 'on_payment') return 'When payment succeeds';
  if (review.onTrial) return 'When the trial ends';
  return isPeriodSwitch(review) ? 'At the end of the paid year' : 'At the end of the paid period';
}

export function billingText(review: Review): string {
  const yearly = review.to.period === 'yearly';
  switch (review.kind) {
    case 'use_league_plan':
      return `Nothing to pay. ${review.leaguePlan ? `${review.leaguePlan}'s` : "Your league's"} plan covers your team.`;
    case 'subscribe':
      return `The full period now, then every ${yearly ? 'year' : 'month'} until cancelled.`;
    case 'cancel':
      return cancelText(review);
    case 'upgrade':
      return isPeriodSwitch(review)
        ? 'The yearly price now, less the unused part of this month.'
        : "The difference for the rest of this period now. You'll see the exact amount before you pay.";
    case 'downgrade':
      return isPeriodSwitch(review)
        ? `Nothing now. Monthly charges start ${PERIOD_ENDS}.`
        : `Nothing now, no refund. The new price starts ${PERIOD_ENDS}.`;
  }
}

function cancelText({ fallback, onTrial }: Review): string {
  const money = onTrial
    ? "You haven't paid for this trial, so there's nothing to refund and nothing more to pay."
    : 'No refund, no more charges.';
  return fallback ? `${money} ${fallback.by}'s plan covers your team from then on.` : money;
}

/** What happens to the players when player profiles end, or null when they don't. */
export function playerProfilesLoss(review: Review): string | null {
  const { playersLosing, playerProfilesEnd } = review;
  if (playersLosing) {
    const { count, graceDays } = playersLosing;
    const who = `${countOf(count, 'player')} ${count === 1 ? 'loses' : 'lose'} Player Pro`;
    const gone = 'their public profile pages stop showing';
    return graceDays > 0
      ? `${who}. They keep it for ${countOf(graceDays, 'day')} after the change takes effect, then ${gone}.`
      : `${who} as soon as the change takes effect, and ${gone}.`;
  }
  return playerProfilesEnd ? 'Your plan stops including them. No player loses Player Pro.' : null;
}
