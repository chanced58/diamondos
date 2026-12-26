import { SubscriptionTier, type BillingPeriod } from '@baseball/shared';
import type { CoveringPlan } from '@/lib/services/billing/load-billing';

/** Wording and money shared by the Billing page, the review step and its service. */

export const PLAN_LABEL: Readonly<Record<SubscriptionTier, string>> = {
  [SubscriptionTier.FREE]: 'Free',
  [SubscriptionTier.STARTER]: 'Starter',
  [SubscriptionTier.PRO]: 'Pro',
};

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

/** "Valley League's plan (Starter)" */
export function coveringPlanLabel({ by, tier }: CoveringPlan): string {
  return `${by}'s plan (${PLAN_LABEL[tier]})`;
}

/** The contact page, with the paid plan the customer is asking about. */
export function contactHref(tier: SubscriptionTier): string {
  return tier === SubscriptionTier.FREE ? '/contact' : `/contact?plan=${tier}`;
}
