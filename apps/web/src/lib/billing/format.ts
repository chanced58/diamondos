import { PLAN_NAMES, SubscriptionTier, type BillingOwnerType, type BillingPeriod } from '@baseball/shared';
import type { CoveringPlan } from '@/lib/services/billing/load-billing';

/** Wording and money shared by the Billing page, the review step and its service. */

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** "$1,150.56" */
export function formatCents(cents: number): string {
  return usd.format(cents / 100);
}

export function perPeriod(period: BillingPeriod): string {
  return period === 'yearly' ? 'per year' : 'per month';
}

export function countOf(n: number, singular: string): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? singular : `${singular}s`}`;
}

/** Who pays for a league plan, with the league the team knows when its organization does. */
export function coveringPayer({ by, via }: CoveringPlan): string {
  return via ? `${by} (${via}'s organization)` : by;
}

/** "Valley League's plan (Starter)", or "Starter from July Cup": a tournament has no plan of its own. */
export function coveringPlanLabel({ by, fromTournament, tier }: CoveringPlan): string {
  return fromTournament ? `${PLAN_NAMES[tier]} from ${by}` : `${by}'s plan (${PLAN_NAMES[tier]})`;
}

/** What a team has once its own plan ends, without the full stop. */
export function coveredFromThenOn({ by, fromTournament, tier }: CoveringPlan): string {
  const covers = fromTournament ? `${by} gives your team ${PLAN_NAMES[tier]}` : `${by}'s plan covers your team`;
  return `${covers} from then on`;
}

/** The contact page, with the paid plan the customer is asking about: a team's, or a league's. */
export function contactHref(owner: BillingOwnerType, tier: SubscriptionTier): string {
  if (tier === SubscriptionTier.FREE) return '/contact';
  return `/contact?plan=${owner === 'organization' ? 'league_' : ''}${tier}`;
}
