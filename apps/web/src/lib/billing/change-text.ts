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

/** The current plan's period is named only for a switch of period, and never for a plan set by hand: none is on record. */
export function fromLabel(review: Review): string {
  const label = selectionLabel(review.from, isPeriodSwitch(review) && !review.isManaged);
  if (review.onTrial) return `${label} (trial)`;
  return review.kind === 'subscribe' && review.leaguePlan ? `${label} (from ${review.leaguePlan})` : label;
}

export function toLabel(review: Review): string {
  const { fallback, from, kind, isManaged, leaguePlan, to } = review;
  if (kind === 'use_league_plan') return `${leaguePlanName(review)}${keptProfiles(review, leaguePlan)}`;
  if (fallback) return `${coveringPlanLabel(fallback)}${keptProfiles(review, fallback.by)}`;
  // For a plan set by hand, only a period the customer picked is one they asked for.
  const namesPeriod = kind !== 'cancel' && (!isManaged || to.period !== from.period);
  return `${selectionLabel(to, namesPeriod)}${keptProfiles(review, null)}`;
}

/** Player profiles that stay because another plan goes on giving them, and whose when it isn't the plan named. */
function keptProfiles({ from, playerProfilesFrom }: Review, planBy: string | null): string {
  if (!from.playerProfiles || !playerProfilesFrom) return '';
  return `, with player profiles${playerProfilesFrom === planBy ? '' : ` from ${playerProfilesFrom}`}`;
}

export function effectiveText(review: Review): string {
  if (review.takesEffect === 'now') return 'Right away';
  if (review.takesEffect === 'on_payment') return 'When payment succeeds';
  if (review.takesEffect === 'by_diamondos') return 'When DiamondOS makes the change';
  return isPeriodSwitch(review) ? 'At the end of the paid year' : 'At the end of the paid period';
}

export function billingText(review: Review): string {
  if (review.isManaged) return managedText(review);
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

/** A plan set by hand has a price and payments we don't have on record, so nothing is said about either. */
function managedText({ kind, fallback }: Review): string {
  if (kind !== 'cancel') return 'Your price was set with DiamondOS. Contact us for the new price.';
  const next = fallback
    ? `${fallback.by}'s plan covers your team from then on, so there's nothing more for you to pay.`
    : "There's nothing to pay on the Free plan.";
  return `${next} Contact us about anything you've already paid.`;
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
  if (!playersLosing) return playerProfilesEnd ? 'Your plan stops including them. No player loses Player Pro.' : null;

  const { count } = playersLosing;
  const who = `${countOf(count, 'player')} ${count === 1 ? 'loses' : 'lose'} Player Pro`;
  if (playersLosing.timing === 'later') {
    const { graceDays } = playersLosing;
    return graceDays > 0
      ? `${who}. They keep it for ${countOf(graceDays, 'day')} after the change takes effect, then ${PROFILES_GONE}.`
      : `${who} as soon as the change takes effect, and ${PROFILES_GONE}.`;
  }

  // A change made now: grace is only what has already been recorded.
  const { rightAway, graceUntil } = playersLosing;
  if (graceUntil === null || rightAway >= count) return `${who} right away, and ${PROFILES_GONE}.`;
  const until = graceUntilText(graceUntil);
  if (rightAway === 0) return `${who}. They keep it ${until}, then ${PROFILES_GONE}.`;
  const kept = count - rightAway;
  return `${who}: ${rightAway} right away, and ${kept} ${kept === 1 ? 'keeps' : 'keep'} it ${until}. Then ${PROFILES_GONE}.`;
}

const PROFILES_GONE = 'their public profile pages stop showing';

/** Grace ends are dated in UTC, as trial end dates are, so the server and the browser agree. */
const GRACE_DATE = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });

function graceUntilText({ earliest, latest }: { earliest: string; latest: string }): string {
  const first = GRACE_DATE.format(new Date(earliest));
  const last = GRACE_DATE.format(new Date(latest));
  return first === last ? `until ${first}` : `until between ${first} and ${last}`;
}
