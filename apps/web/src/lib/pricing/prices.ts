import { SubscriptionTier } from '@baseball/shared';
import { BILLING_PRICES } from '@/lib/billing/prices';

/**
 * What the pricing page shows for each plan. Team prices come from
 * `BILLING_PRICES`; `amount: null` is a placeholder ("Pricing coming soon").
 */
export interface PlanPrice {
  /** Display amount, e.g. "$0" or "$49". Null until the price is decided. */
  amount: string | null;
  /** What the amount is per, e.g. "per team / month". */
  period: string | null;
}

/**
 * A price in cents a month as the page shows it; null is undecided, not free.
 * `per` is what it is charged for: a team, or the organization's base fee.
 */
export function priceFromCents(cents: number | null, per = 'per team'): PlanPrice {
  if (cents === null) return { amount: null, period: null };
  if (cents === 0) return { amount: '$0', period: per };
  return { amount: `$${(cents / 100).toFixed(2)}`, period: `${per} / month` };
}

/** The amount Billing charges a team for a month, so the two pages can't disagree. */
function teamPrice(tier: SubscriptionTier): PlanPrice {
  return priceFromCents(BILLING_PRICES.perTeam[tier]);
}

export const PLAN_PRICES: Readonly<Record<SubscriptionTier, PlanPrice>> = {
  [SubscriptionTier.FREE]: teamPrice(SubscriptionTier.FREE),
  [SubscriptionTier.STARTER]: teamPrice(SubscriptionTier.STARTER),
  [SubscriptionTier.PRO]: teamPrice(SubscriptionTier.PRO),
  [SubscriptionTier.ALL_STAR]: teamPrice(SubscriptionTier.ALL_STAR),
};

/** Shown on Player Pro, the per-player add-on; null until decided. */
export const PLAYER_PRO_PRICE: PlanPrice = { amount: null, period: null };

export const PRICE_PLACEHOLDER_LABEL = 'Pricing coming soon';
