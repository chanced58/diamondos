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
    expect(buildBill(sel(ALL_STAR, 'monthly', true), 2, 5, prices)?.totalCents).toBe(2 * 799 + 5 * 199);
    const bill = buildBill(sel(ALL_STAR, 'monthly', true), 12, 140, prices);
    expect(bill).toEqual({
      lines: [
        { label: 'Teams', quantity: 12, unitCents: 799, totalCents: 9588 },
        { label: 'Player profiles', quantity: 140, unitCents: 199, totalCents: 27860 },
      ],
      totalCents: 37448,
    });
  });
  it('should bill a year as twelve months', () => {
    const bill = buildBill(sel(ALL_STAR, 'yearly', true), 12, 140, prices);
    expect(bill?.totalCents).toBe(449376);
  });
  it('should bill one Starter team 399 a month', () => {
    expect(buildBill(sel(STARTER), 1, 0, prices)?.totalCents).toBe(399);
  });
  it('should bill at least one team', () => {
    const bill = buildBill(sel(STARTER), 0, 0, prices);
    expect(bill?.lines[0].quantity).toBe(1);
    expect(bill?.totalCents).toBe(399);
  });
  it.each([STARTER, PRO])('should add no player line on %s', (tier) => {
    const bill = buildBill(sel(tier, 'monthly', true), 2, 50, prices);
    expect(bill?.lines.map((l) => l.label)).toEqual(['Teams']);
    expect(bill?.totalCents).toBe(2 * (prices.perTeam[tier] ?? 0));
  });
  it('should bill nothing on Free', () => {
    expect(buildBill(sel(FREE), 3, 10, prices)).toEqual({ lines: [], totalCents: 0 });
  });
  it('should return null when the tier price is not set', () => {
    expect(buildBill(sel(PRO), 1, 0, { ...prices, perTeam: { ...prices.perTeam, [PRO]: null } })).toBeNull();
  });
  it('should return null when player profiles need an unset price', () => {
    expect(buildBill(sel(ALL_STAR, 'monthly', true), 1, 5, { ...prices, perPlayer: null })).toBeNull();
  });
  it('should ignore an unset player price when profiles are off or the tier is below All-Star', () => {
    const noPlayer = { ...prices, perPlayer: null };
    expect(buildBill(sel(ALL_STAR), 1, 5, noPlayer)?.totalCents).toBe(799);
    expect(buildBill(sel(PRO, 'monthly', true), 1, 5, noPlayer)?.totalCents).toBe(599);
  });
});
