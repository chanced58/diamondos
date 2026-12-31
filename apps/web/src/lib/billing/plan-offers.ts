import {
  APP_TIERS,
  PLAN_NAMES,
  PLAYER_PROFILES_TIER,
  SubscriptionTier,
  tierRank,
  type BillingPeriod,
  type PlanSelection,
} from '@baseball/shared';
import type { BillingPageData, BillingState, CoveringPlan } from '@/lib/services/billing/load-billing';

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

const LOOK = 'See what changes';

/**
 * What buying a plan means here. The player profiles another plan already gives
 * the team are never sold to it again.
 */
export function selectionFor(
  { current, playerProfilesFrom }: BillingPageData,
  tier: SubscriptionTier,
  period: BillingPeriod,
): PlanSelection {
  return { tier, period, playerProfiles: current.playerProfiles && playerProfilesFrom === undefined };
}

export function canChangePlan({ readOnly, state }: BillingPageData): boolean {
  return !readOnly && state.kind !== 'managed';
}

export function stripePlanChangesBlocked(data: BillingPageData): boolean {
  return !!data.stripe?.hasSubscription &&
    (data.stripe.cancelAtPeriodEnd || data.stripe.scheduleActive || !!data.stripe.scheduledPlan || data.state.kind !== 'stripe');
}

export function awaitingStripeCheckoutActivation(data: BillingPageData): boolean {
  return !data.readOnly && !!data.stripe && (data.stripe.pendingCheckout || data.stripe.status === 'incomplete' ||
    (data.stripe.status === 'active' && data.state.kind !== 'stripe'));
}

/** The plan a team's league, or its tournament, gives it, or would give it without the team's own. */
export function leaguePlanOf(state: BillingState): CoveringPlan | null {
  if (state.kind === 'covered' || state.kind === 'held_back') return state;
  return (state.kind !== 'free' && state.fallback) || null;
}

/** Never a plan the team's league, or its tournament, already matches or beats. */
function isOffered({ state, current }: BillingPageData, tier: SubscriptionTier): boolean {
  const leaguePlan = leaguePlanOf(state);
  const isAboveLeague = leaguePlan === null || tierRank(tier) > tierRank(leaguePlan.tier);
  switch (state.kind) {
    case 'free':
      return tier !== current.tier;
    case 'stripe':
    case 'managed':
      return tier !== current.tier && (tier === SubscriptionTier.FREE || isAboveLeague);
    case 'trial':
      return tier !== SubscriptionTier.FREE && isAboveLeague;
    case 'covered':
      return isAboveLeague;
    case 'held_back':
      return false;
  }
}

function planOffer(data: BillingPageData, tier: SubscriptionTier, period: BillingPeriod): PlanOffer | null {
  if (!isOffered(data, tier)) return null;
  const to = selectionFor(data, tier, period);
  if (!canChangePlan(data)) return { label: LOOK, about: `on ${PLAN_NAMES[tier]}`, to };
  return { label: 'Review change', about: `to ${PLAN_NAMES[tier]}`, to };
}

/** The plans to show: the current one and those on offer. Empty when nothing is on offer. */
export function planOffers(
  data: BillingPageData,
  period: BillingPeriod,
): Array<{ tier: SubscriptionTier; offer: PlanOffer | null }> {
  if (stripePlanChangesBlocked(data)) return [];
  const plans = APP_TIERS.map((tier) => ({ tier, offer: planOffer(data, tier, period) }));
  if (plans.every(({ offer }) => offer === null)) return [];
  return plans.filter(({ tier, offer }) => offer !== null || tier === data.current.tier);
}

/**
 * Adding or removing player profiles on the plan they're sold with, or that
 * plan bought with them; null when neither is possible.
 */
export function playerProfilesOffer(data: BillingPageData, period: BillingPeriod): PlanOffer | null {
  if (stripePlanChangesBlocked(data)) return null;
  const { current, playerProfilesFrom, state } = data;
  const looking = !canChangePlan(data);
  const isOnTier = current.tier === PLAYER_PROFILES_TIER;
  const isManagedOnTier = isOnTier && state.kind === 'managed';

  // Dropping its own from a plan set by hand buys nothing, so nothing stands in the way.
  if (isManagedOnTier && current.playerProfiles) {
    return { label: LOOK, about: 'without player profiles', to: { ...current, playerProfiles: false } };
  }
  // Another plan gives them already, or its league gives the plan they are sold with.
  if (playerProfilesFrom !== undefined || leaguePlanOf(state)?.tier === PLAYER_PROFILES_TIER) return null;

  if (isOnTier) {
    const adding = !current.playerProfiles;
    // A plan set by hand has no billing period of its own to switch.
    const to = {
      tier: PLAYER_PROFILES_TIER,
      period: isManagedOnTier ? current.period : period,
      playerProfiles: adding,
    };
    if (looking) return { label: LOOK, about: adding ? 'with player profiles' : 'without player profiles', to };
    return { label: adding ? 'Review adding' : 'Review removing', about: 'player profiles', to };
  }
  // Already included by hand on a lower plan: the link to the plan they're sold with carries them.
  if (current.playerProfiles) return null;
  const to = { tier: PLAYER_PROFILES_TIER, period, playerProfiles: true };
  const name = PLAN_NAMES[PLAYER_PROFILES_TIER];
  if (looking) return { label: LOOK, about: `on ${name} with player profiles`, to };
  return { label: `Review ${name}`, about: 'with player profiles', to };
}
