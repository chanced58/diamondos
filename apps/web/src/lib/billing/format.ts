import { SubscriptionTier, type BillingPeriod } from '@baseball/shared';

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

/** The contact page, with the paid plan the customer is asking about. */
export function contactHref(tier: SubscriptionTier): string {
  return tier === SubscriptionTier.FREE ? '/contact' : `/contact?plan=${tier}`;
}
