import type { BillPrices } from '@baseball/shared';
import { SubscriptionTier } from '@baseball/shared';

/** Cents a month: Starter and Pro per team, player profiles per player. */
export const BILLING_PRICES: BillPrices = {
  perTeam: {
    [SubscriptionTier.FREE]: 0,
    [SubscriptionTier.STARTER]: 599,
    [SubscriptionTier.PRO]: 799,
  },
  perPlayer: 199,
};
