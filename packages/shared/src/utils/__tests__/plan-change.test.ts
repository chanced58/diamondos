import type { BillingOwnerType } from '../../constants/plan-change-copy';
import { SubscriptionTier } from '../../constants/tiers';
import {
  PLAYER_PROFILES_TIER,
  buildBill,
  planChangeKind,
  takesEffect,
  type BillPrices,
  type PlanSelection,
} from '../plan-change';

const { FREE, STARTER, PRO, ALL_STAR } = SubscriptionTier;

const sel = (tier: SubscriptionTier, period: 'monthly' | 'yearly' = 'monthly', playerProfiles = false): PlanSelection => ({
  tier,
  period,
  playerProfiles,
});

const prices: BillPrices = {
  perTeam: { [FREE]: 0, [STARTER]: 399, [PRO]: 599, [ALL_STAR]: 799 },
  league: {
    base: { [FREE]: 0, [STARTER]: 1999, [PRO]: 2999, [ALL_STAR]: 3999 },
    perTeam: { [FREE]: 0, [STARTER]: 199, [PRO]: 299, [ALL_STAR]: 399 },
  },
  perPlayer: 199,
};

describe('planChangeKind', () => {
  it('should call free to starter a subscribe', () => {
    expect(planChangeKind(sel(FREE), sel(STARTER))).toBe('subscribe');
  });
  it('should call starter to pro an upgrade', () => {
    expect(planChangeKind(sel(STARTER), sel(PRO))).toBe('upgrade');
  });
  it('should call pro to starter a downgrade', () => {
    expect(planChangeKind(sel(PRO), sel(STARTER))).toBe('downgrade');
  });
  it('should call pro to free a cancel', () => {
    expect(planChangeKind(sel(PRO), sel(FREE))).toBe('cancel');
  });
  it('should call an identical selection none', () => {
    expect(planChangeKind(sel(PRO), sel(PRO))).toBe('none');
  });
  it('should call monthly to yearly an upgrade', () => {
    expect(planChangeKind(sel(PRO), sel(PRO, 'yearly'))).toBe('upgrade');
  });
  it('should call yearly to monthly a downgrade', () => {
    expect(planChangeKind(sel(PRO, 'yearly'), sel(PRO))).toBe('downgrade');
  });
  it('should follow the tier when the tier and period move opposite ways', () => {
    expect(planChangeKind(sel(PRO, 'yearly'), sel(STARTER))).toBe('downgrade');
    expect(planChangeKind(sel(STARTER, 'yearly'), sel(PRO))).toBe('upgrade');
  });
  it('should call adding player profiles an upgrade and removing them a downgrade', () => {
    expect(PLAYER_PROFILES_TIER).toBe(ALL_STAR);
    expect(planChangeKind(sel(ALL_STAR), sel(ALL_STAR, 'monthly', true))).toBe('upgrade');
    expect(planChangeKind(sel(ALL_STAR, 'monthly', true), sel(ALL_STAR))).toBe('downgrade');
  });
  it.each([STARTER, PRO])('should call player profiles on %s none, since they are sold with All-Star only', (tier) => {
    expect(planChangeKind(sel(tier), sel(tier, 'monthly', true))).toBe('none');
  });
  it('should call pro to all-star an upgrade and all-star to pro a downgrade', () => {
    expect(planChangeKind(sel(PRO), sel(ALL_STAR))).toBe('upgrade');
    expect(planChangeKind(sel(ALL_STAR), sel(PRO))).toBe('downgrade');
  });
  it('should call free monthly to free yearly none', () => {
    expect(planChangeKind(sel(FREE), sel(FREE, 'yearly'))).toBe('none');
  });
});

describe('takesEffect', () => {
  it('should take effect on payment for subscribe and upgrade', () => {
    expect(takesEffect('subscribe')).toBe('on_payment');
    expect(takesEffect('upgrade')).toBe('on_payment');
  });
  it('should take effect at period end for downgrade and cancel', () => {
    expect(takesEffect('downgrade')).toBe('period_end');
    expect(takesEffect('cancel')).toBe('period_end');
  });
  it('should never take effect for none', () => {
    expect(takesEffect('none')).toBeNull();
  });
});

describe('buildBill', () => {
  it('should bill teams and player profiles on All-Star', () => {
    expect(buildBill('team', sel(ALL_STAR, 'monthly', true), 2, 5, prices)?.totalCents).toBe(2 * 799 + 5 * 199);
    const bill = buildBill('team', sel(ALL_STAR, 'monthly', true), 12, 140, prices);
    expect(bill).toEqual({
      lines: [
        { kind: 'teams', label: 'Teams', quantity: 12, unitCents: 799, totalCents: 9588 },
        { kind: 'players', label: 'Player profiles', quantity: 140, unitCents: 199, totalCents: 27860 },
      ],
      totalCents: 37448,
    });
  });
  it('should bill a year as twelve months', () => {
    const bill = buildBill('team', sel(ALL_STAR, 'yearly', true), 12, 140, prices);
    expect(bill?.totalCents).toBe(449376);
  });
  it('should bill one Starter team 399 a month', () => {
    expect(buildBill('team', sel(STARTER), 1, 0, prices)?.totalCents).toBe(399);
  });
  it('should bill at least one team', () => {
    const bill = buildBill('team', sel(STARTER), 0, 0, prices);
    expect(bill?.lines[0].quantity).toBe(1);
    expect(bill?.totalCents).toBe(399);
  });
  it.each([STARTER, PRO])('should add no player line on %s', (tier) => {
    const bill = buildBill('team', sel(tier, 'monthly', true), 2, 50, prices);
    expect(bill?.lines.map((l) => l.label)).toEqual(['Teams']);
    expect(bill?.totalCents).toBe(2 * (prices.perTeam[tier] ?? 0));
  });
  it('should bill nothing on Free', () => {
    expect(buildBill('team', sel(FREE), 3, 10, prices)).toEqual({ lines: [], totalCents: 0 });
  });
  it('should return null when the tier price is not set', () => {
    expect(buildBill('team', sel(PRO), 1, 0, { ...prices, perTeam: { ...prices.perTeam, [PRO]: null } })).toBeNull();
  });
  it('should return null when player profiles need an unset price', () => {
    expect(buildBill('team', sel(ALL_STAR, 'monthly', true), 1, 5, { ...prices, perPlayer: null })).toBeNull();
  });
  it('should ignore an unset player price when profiles are off or the tier is below All-Star', () => {
    const noPlayer = { ...prices, perPlayer: null };
    expect(buildBill('team', sel(ALL_STAR), 1, 5, noPlayer)?.totalCents).toBe(799);
    expect(buildBill('team', sel(PRO, 'monthly', true), 1, 5, noPlayer)?.totalCents).toBe(599);
  });

  it.each([
    // tier, teams, total cents a month
    [STARTER, 1, 2198],
    [STARTER, 9, 3790],
    [STARTER, 10, 3989],
    [STARTER, 22, 6377],
    [PRO, 1, 3298],
    [PRO, 9, 5690],
    [PRO, 10, 5989],
    [PRO, 22, 9577],
    [ALL_STAR, 1, 4398],
    [ALL_STAR, 9, 7590],
    [ALL_STAR, 10, 7989],
    [ALL_STAR, 22, 12777],
  ])('should bill an organization on %s with %i teams %i cents', (tier, teams, total) => {
    expect(buildBill('organization', sel(tier), teams, 0, prices)?.totalCents).toBe(total);
  });
  it('should cost less than separate team plans from 10 teams, on every plan', () => {
    for (const tier of [STARTER, PRO, ALL_STAR]) {
      const cost = (owner: BillingOwnerType, teams: number) => buildBill(owner, sel(tier), teams, 0, prices)!.totalCents;
      expect(cost('organization', 10)).toBeLessThan(cost('team', 1) * 10);
      expect(cost('organization', 9)).toBeGreaterThan(cost('team', 1) * 9);
    }
  });
  it('should put the base fee first, once, and bill at least one team', () => {
    expect(buildBill('organization', sel(PRO), 0, 0, prices)?.lines).toEqual([
      { kind: 'base', label: 'League base fee', quantity: 1, unitCents: 2999, totalCents: 2999 },
      { kind: 'teams', label: 'Teams', quantity: 1, unitCents: 299, totalCents: 299 },
    ]);
  });
  it('should bill twelve months of everything for a year', () => {
    expect(buildBill('organization', sel(ALL_STAR, 'yearly', true), 12, 140, prices)?.totalCents).toBe(
      (3999 + 12 * 399 + 140 * 199) * 12,
    );
  });
  it('should have no bill when the base fee is not set', () => {
    const unset = { ...prices, league: { ...prices.league, base: { ...prices.league.base, [PRO]: null } } };
    expect(buildBill('organization', sel(PRO), 3, 0, unset)).toBeNull();
  });
  it("should have no bill when an organization's price per team is not set", () => {
    const unset = { ...prices, league: { ...prices.league, perTeam: { ...prices.league.perTeam, [PRO]: null } } };
    expect(buildBill('organization', sel(PRO), 3, 0, unset)).toBeNull();
    expect(buildBill('team', sel(PRO), 3, 0, unset)?.totalCents).toBe(3 * 599);
  });
});
