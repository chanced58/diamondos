import { SubscriptionTier } from '@baseball/shared';

/**
 * What the pricing page shows for each plan. `amount: null` is a placeholder:
 * the card reads "Pricing coming soon" until a price is set here.
 */
export interface PlanPrice {
  /** Display amount, e.g. "$0" or "$49". Null until the price is decided. */
  amount: string | null;
  /** What the amount is per, e.g. "per team / month". */
  period: string | null;
}

export const PLAN_PRICES: Readonly<Record<SubscriptionTier, PlanPrice>> = {
  [SubscriptionTier.FREE]: { amount: '$0', period: 'per team, forever' },
  [SubscriptionTier.STARTER]: { amount: null, period: null },
  [SubscriptionTier.PRO]: { amount: null, period: null },
};

/** Shown on Player Pro, the per-player add-on; null until decided. */
export const PLAYER_PRO_PRICE: PlanPrice = { amount: null, period: null };

export const PRICE_PLACEHOLDER_LABEL = 'Pricing coming soon';
