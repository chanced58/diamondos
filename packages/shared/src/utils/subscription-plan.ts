/**
 * Subscription plans as the database stores them (`subscription_tier`,
 * `subscription_status`). A league's plan is the higher of its own and its
 * organization's; enterprise reads as All-Star in the app (`toTier`).
 */
export const PLAN_TIERS = ['free', 'starter', 'pro', 'all_star', 'enterprise'] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];

/** Where a tier stands in `PLAN_TIERS`, free first. */
export function tierRank(tier: PlanTier): number {
  return PLAN_TIERS.indexOf(tier);
}

export const PLAN_STATUSES = ['active', 'trial', 'past_due', 'cancelled', 'expired'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

/**
 * A plan record. `includesPlayerPro` gives every player on the active rosters
 * the plan covers Player Pro, kept `playerProGraceDays` after coverage ends
 * (RosterPlayerPro); absent reads as off / the default grace.
 */
export type PlanRecord = {
  tier: PlanTier;
  status: PlanStatus;
  includesPlayerPro?: boolean;
  playerProGraceDays?: number;
};

/** Grace days a plan's roster Player Pro starts with, and the most it may have. */
export const DEFAULT_PLAYER_PRO_GRACE_DAYS = 30;
export const MAX_PLAYER_PRO_GRACE_DAYS = 365;

/** Statuses that grant a plan's features, as every tier resolver reads them. */
function counts(record: PlanRecord | null | undefined): record is PlanRecord {
  return record != null && (record.status === 'active' || record.status === 'trial');
}

/** A tier other than free that is active or on trial. */
export function isPaidPlan(record: PlanRecord | null | undefined): boolean {
  return counts(record) && record.tier !== 'free';
}

export function higherTier(a: PlanTier, b: PlanTier): PlanTier {
  return tierRank(a) >= tierRank(b) ? a : b;
}

/** The plan a league gets: the highest of its own and its organization's records that count. */
export function appliedLeagueTier(own: PlanRecord | null, organization: PlanRecord | null): PlanTier {
  let tier: PlanTier = 'free';
  for (const record of [own, organization]) {
    if (counts(record)) tier = higherTier(tier, record.tier);
  }
  return tier;
}

/**
 * True when an organization with two or more leagues has no paid plan while a
 * league in it has a paid plan of its own (left from before organization plans).
 */
export function needsOrganizationPlan(
  leagueCount: number,
  organization: PlanRecord | null,
  ownPlans: Array<PlanRecord | null>,
): boolean {
  return leagueCount >= 2 && !isPaidPlan(organization) && ownPlans.some((plan) => isPaidPlan(plan));
}
