import { SubscriptionTier, type BillingPeriod, type PlanSelection } from '@baseball/shared';

/** The review step's address: `<billing page>/change?plan=&period=&players=`. */

export type SearchParams = Record<string, string | string[] | undefined>;

export function reviewHref(basePath: string, to: PlanSelection): string {
  return `${basePath}/change?plan=${to.tier}&period=${to.period}&players=${to.playerProfiles ? 'on' : 'off'}`;
}

export interface ReviewQuery {
  plan: SubscriptionTier;
  period: BillingPeriod;
  /** Null when the link doesn't say on or off: whatever the current plan has. */
  players: boolean | null;
}

/** Null when the plan or the period is missing or unknown. */
export function parseReviewQuery({ plan, period, players }: SearchParams): ReviewQuery | null {
  const tier = Object.values(SubscriptionTier).find((value) => value === plan);
  if (!tier || (period !== 'monthly' && period !== 'yearly')) return null;
  return { plan: tier, period, players: players === 'on' ? true : players === 'off' ? false : null };
}
