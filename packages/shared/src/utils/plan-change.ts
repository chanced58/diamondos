import type { BillingOwnerType } from '../constants/plan-change-copy';
import { SubscriptionTier } from '../constants/tiers';
import { tierRank } from './subscription-plan';

export type BillingPeriod = 'monthly' | 'yearly';

export interface PlanSelection {
  tier: SubscriptionTier;
  period: BillingPeriod;
  playerProfiles: boolean;
}

export type ChangeKind = 'subscribe' | 'upgrade' | 'downgrade' | 'cancel' | 'none';

/** The one plan player profiles are sold with. */
export const PLAYER_PROFILES_TIER = SubscriptionTier.ALL_STAR;

function hasPlayerProfiles(selection: PlanSelection): boolean {
  return selection.playerProfiles && selection.tier === PLAYER_PROFILES_TIER;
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

  const byTier = direction(tierRank(to.tier) - tierRank(from.tier));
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
  /** Organizations: a base fee once, and their own price per team. */
  league: { base: Record<SubscriptionTier, number | null>; perTeam: Record<SubscriptionTier, number | null> };
  perPlayer: number | null;
}

export interface BillLine {
  kind: 'base' | 'teams' | 'players';
  label: string;
  quantity: number;
  unitCents: number;
  totalCents: number;
}

const MONTHS_PER_YEAR = 12;

function billLine(kind: BillLine['kind'], label: string, quantity: number, unitCents: number): BillLine {
  return { kind, label, quantity, unitCents, totalCents: unitCents * quantity };
}

/** Null when a price the selection needs isn't set. A year is twelve months. */
export function buildBill(
  owner: BillingOwnerType,
  selection: PlanSelection,
  teams: number,
  players: number,
  prices: BillPrices,
): { lines: BillLine[]; totalCents: number } | null {
  if (selection.tier === SubscriptionTier.FREE) return { lines: [], totalCents: 0 };

  const months = selection.period === 'yearly' ? MONTHS_PER_YEAR : 1;
  const league = owner === 'organization' ? prices.league : null;
  const teamPrice = (league ?? prices).perTeam[selection.tier];
  if (teamPrice === null) return null;

  const lines: BillLine[] = [];
  if (league) {
    const basePrice = league.base[selection.tier];
    if (basePrice === null) return null;
    lines.push(billLine('base', 'League base fee', 1, basePrice * months));
  }
  lines.push(billLine('teams', 'Teams', Math.max(1, teams), teamPrice * months));

  if (hasPlayerProfiles(selection)) {
    if (prices.perPlayer === null) return null;
    lines.push(billLine('players', 'Player profiles', players, prices.perPlayer * months));
  }

  return { lines, totalCents: lines.reduce((sum, line) => sum + line.totalCents, 0) };
}
