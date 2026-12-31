import { SubscriptionTier } from './tiers';

/** What customers and admins see each plan called. */
export const PLAN_NAMES: Readonly<Record<SubscriptionTier, string>> = {
  [SubscriptionTier.FREE]: 'Free',
  [SubscriptionTier.STARTER]: 'Starter',
  [SubscriptionTier.PRO]: 'Pro',
  [SubscriptionTier.ALL_STAR]: 'All-Star',
};

/**
 * The name of a stored tier. `enterprise`, which the app never offers, keeps
 * its own name where admins see stored records.
 */
export function planName(storedTier: string): string {
  const known = (PLAN_NAMES as Readonly<Record<string, string | undefined>>)[storedTier];
  return known ?? storedTier.charAt(0).toUpperCase() + storedTier.slice(1);
}
