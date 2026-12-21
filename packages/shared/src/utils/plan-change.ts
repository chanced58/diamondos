import { SubscriptionTier } from '../constants/tiers';

export type BillingPeriod = 'monthly' | 'yearly';

export interface PlanSelection {
  tier: SubscriptionTier;
  period: BillingPeriod;
  playerProfiles: boolean;
}

export type ChangeKind = 'subscribe' | 'upgrade' | 'downgrade' | 'cancel' | 'none';

const TIER_RANK: Record<SubscriptionTier, number> = {
  [SubscriptionTier.FREE]: 0,
  [SubscriptionTier.STARTER]: 1,
  [SubscriptionTier.PRO]: 2,
};

/** Player profiles are sold with Pro only. */
function hasPlayerProfiles(selection: PlanSelection): boolean {
  return selection.playerProfiles && selection.tier === SubscriptionTier.PRO;
}

function direction(delta: number): ChangeKind {
  if (delta > 0) return 'upgrade';
  if (delta < 0) return 'downgrade';
  return 'none';
}

/** The tier decides first, then the billing period, then player profiles. */
export function planChangeKind(from: PlanSelection, to: PlanSelection): ChangeKind {
  const free = SubscriptionTier.FREE;
  if (from.tier === free && to.tier !== free) return 'subscribe';
  if (from.tier !== free && to.tier === free) return 'cancel';
  if (from.tier === free) return 'none';

  const byTier = direction(TIER_RANK[to.tier] - TIER_RANK[from.tier]);
  if (byTier !== 'none') return byTier;

  if (from.period !== to.period) return to.period === 'yearly' ? 'upgrade' : 'downgrade';

  return direction(Number(hasPlayerProfiles(to)) - Number(hasPlayerProfiles(from)));
}

export function takesEffect(kind: ChangeKind): 'on_payment' | 'period_end' | null {
  if (kind === 'subscribe' || kind === 'upgrade') return 'on_payment';
  if (kind === 'downgrade' || kind === 'cancel') return 'period_end';
  return null;
}

/** Cents a month. */
export interface BillPrices {
  perTeam: Record<SubscriptionTier, number | null>;
  perPlayer: number | null;
}

export interface BillLine {
  label: string;
  quantity: number;
  unitCents: number;
  totalCents: number;
}

const MONTHS_PER_YEAR = 12;

/** Null when a price the selection needs isn't set. A year is twelve months. */
export function buildBill(
  selection: PlanSelection,
  teams: number,
  players: number,
  prices: BillPrices,
): { lines: BillLine[]; totalCents: number } | null {
  if (selection.tier === SubscriptionTier.FREE) return { lines: [], totalCents: 0 };

  const months = selection.period === 'yearly' ? MONTHS_PER_YEAR : 1;
  const teamPrice = prices.perTeam[selection.tier];
  if (teamPrice === null) return null;

  const quantity = Math.max(1, teams);
  const unitCents = teamPrice * months;
  const lines: BillLine[] = [{ label: 'Teams', quantity, unitCents, totalCents: unitCents * quantity }];

  if (hasPlayerProfiles(selection)) {
    if (prices.perPlayer === null) return null;
    const playerUnit = prices.perPlayer * months;
    lines.push({ label: 'Player profiles', quantity: players, unitCents: playerUnit, totalCents: playerUnit * players });
  }

  return { lines, totalCents: lines.reduce((sum, line) => sum + line.totalCents, 0) };
}
