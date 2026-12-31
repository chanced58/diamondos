import type { BillPrices } from '@baseball/shared';
import { SubscriptionTier } from '@baseball/shared';

/** Cents a month: the plans per team, player profiles per player. */
export const BILLING_PRICES: BillPrices = {
  perTeam: {
    [SubscriptionTier.FREE]: 0,
    [SubscriptionTier.STARTER]: 399,
    [SubscriptionTier.PRO]: 599,
    [SubscriptionTier.ALL_STAR]: 799,
  },
  perPlayer: 199,
};
