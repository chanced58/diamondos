import { SubscriptionTier, type BillingPeriod, type PlanSelection } from '@baseball/shared';
import type { BillingPageData } from '@/lib/services/billing/load-billing';
import { PLAN_LABEL } from './format';

/**
 * The review links a Billing page shows, from the state of the plan. Where the
 * viewer can't change it here (a platform admin looking, or a plan set by hand)
 * a link still opens the review, worded as looking and not as a change.
 */

export interface PlanOffer {
  /** The link's text; `about` completes its accessible name. */
  label: string;
  about: string;
  to: PlanSelection;
}

const TIERS = [SubscriptionTier.FREE, SubscriptionTier.STARTER, SubscriptionTier.PRO] as const;
const rank = (tier: SubscriptionTier): number => TIERS.indexOf(tier);
const LOOK = 'See what changes';

export function canChangePlan({ readOnly, state }: BillingPageData): boolean {
  return !readOnly && state.kind !== 'managed';
}

function isOffered({ state, current }: BillingPageData, tier: SubscriptionTier): boolean {
  switch (state.kind) {
    case 'free':
    case 'managed':
      return tier !== current.tier;
    case 'trial':
      return tier !== SubscriptionTier.FREE;
    case 'covered':
      return rank(tier) > rank(state.tier);
    case 'held_back':
      return false;
  }
}

function planOffer(data: BillingPageData, tier: SubscriptionTier, period: BillingPeriod): PlanOffer | null {
  if (!isOffered(data, tier)) return null;
  const { current } = data;
  const to: PlanSelection = { tier, period, playerProfiles: current.playerProfiles };
  if (!canChangePlan(data)) return { label: LOOK, about: `on ${PLAN_LABEL[tier]}`, to };
  if (tier === current.tier && period !== current.period) {
    return { label: `Switch to ${period}`, about: `on ${PLAN_LABEL[tier]}`, to };
  }
  return { label: 'Review change', about: `to ${PLAN_LABEL[tier]}`, to };
}

/** The plans to show: the current one and those on offer. Empty when nothing is on offer. */
export function planOffers(
  data: BillingPageData,
  period: BillingPeriod,
): Array<{ tier: SubscriptionTier; offer: PlanOffer | null }> {
  const plans = TIERS.map((tier) => ({ tier, offer: planOffer(data, tier, period) }));
  if (plans.every(({ offer }) => offer === null)) return [];
  return plans.filter(({ tier, offer }) => offer !== null || tier === data.current.tier);
}

/** Adding or removing player profiles on Pro, or Pro bought with them; null when neither is possible. */
export function playerProfilesOffer(data: BillingPageData, period: BillingPeriod): PlanOffer | null {
  const { current, state } = data;
  if (!isOffered(data, SubscriptionTier.PRO) && !(state.kind === 'managed' && current.tier === SubscriptionTier.PRO)) {
    return null;
  }
  const looking = !canChangePlan(data);

  if (current.tier === SubscriptionTier.PRO) {
    const adding = !current.playerProfiles;
    // A plan set by hand has no billing period of its own to switch.
    const to = { tier: SubscriptionTier.PRO, period: state.kind === 'managed' ? current.period : period, playerProfiles: adding };
    if (looking) return { label: LOOK, about: adding ? 'with player profiles' : 'without player profiles', to };
    return { label: adding ? 'Review adding' : 'Review removing', about: 'player profiles', to };
  }
  // Already included by hand on a lower plan: the Pro link above carries them.
  if (current.playerProfiles) return null;
  const to = { tier: SubscriptionTier.PRO, period, playerProfiles: true };
  if (looking) return { label: LOOK, about: 'on Pro with player profiles', to };
  return { label: 'Review Pro', about: 'with player profiles', to };
}
