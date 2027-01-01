import type { BillPrices } from '@baseball/shared';
import { SubscriptionTier } from '@baseball/shared';

/**
 * Cents a month: a team's plan per team; an organization's, a base fee once and
 * a price per team; player profiles per player.
 */
export const BILLING_PRICES: BillPrices = {
  perTeam: {
    [SubscriptionTier.FREE]: 0,
    [SubscriptionTier.STARTER]: 399,
    [SubscriptionTier.PRO]: 599,
    [SubscriptionTier.ALL_STAR]: 799,
  },
  league: {
    base: {
      [SubscriptionTier.FREE]: 0,
      [SubscriptionTier.STARTER]: 1999,
      [SubscriptionTier.PRO]: 2999,
      [SubscriptionTier.ALL_STAR]: 3999,
    },
    perTeam: {
      [SubscriptionTier.FREE]: 0,
      [SubscriptionTier.STARTER]: 199,
      [SubscriptionTier.PRO]: 299,
      [SubscriptionTier.ALL_STAR]: 399,
    },
  },
  perPlayer: 199,
};
