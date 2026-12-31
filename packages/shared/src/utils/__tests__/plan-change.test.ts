import { SubscriptionTier } from '../../constants/tiers';
import {
  buildBill,
  planChangeKind,
  takesEffect,
  type BillPrices,
  type PlanSelection,
} from '../plan-change';

const { FREE, STARTER, PRO } = SubscriptionTier;

const sel = (tier: SubscriptionTier, period: 'monthly' | 'yearly' = 'monthly', playerProfiles = false): PlanSelection => ({
  tier,
  period,
  playerProfiles,
});

const prices: BillPrices = {
  perTeam: { [FREE]: 0, [STARTER]: 599, [PRO]: 799, [SubscriptionTier.ALL_STAR]: 999 },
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
    expect(planChangeKind(sel(PRO), sel(PRO, 'monthly', true))).toBe('upgrade');
    expect(planChangeKind(sel(PRO, 'monthly', true), sel(PRO))).toBe('downgrade');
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
  it('should bill teams and player profiles on Pro', () => {
    const bill = buildBill(sel(PRO, 'monthly', true), 12, 140, prices);
    expect(bill).toEqual({
      lines: [
        { label: 'Teams', quantity: 12, unitCents: 799, totalCents: 9588 },
        { label: 'Player profiles', quantity: 140, unitCents: 199, totalCents: 27860 },
      ],
      totalCents: 37448,
    });
  });
  it('should bill a year as twelve months', () => {
    const bill = buildBill(sel(PRO, 'yearly', true), 12, 140, prices);
    expect(bill?.totalCents).toBe(449376);
  });
  it('should bill one Starter team 599 a month', () => {
    expect(buildBill(sel(STARTER), 1, 0, prices)?.totalCents).toBe(599);
  });
  it('should bill at least one team', () => {
    const bill = buildBill(sel(STARTER), 0, 0, prices);
    expect(bill?.lines[0].quantity).toBe(1);
    expect(bill?.totalCents).toBe(599);
  });
  it('should add no player line on Starter', () => {
    const bill = buildBill(sel(STARTER, 'monthly', true), 2, 50, prices);
    expect(bill?.lines.map((l) => l.label)).toEqual(['Teams']);
  });
  it('should bill nothing on Free', () => {
    expect(buildBill(sel(FREE), 3, 10, prices)).toEqual({ lines: [], totalCents: 0 });
  });
  it('should return null when the tier price is not set', () => {
    expect(buildBill(sel(PRO), 1, 0, { ...prices, perTeam: { ...prices.perTeam, [PRO]: null } })).toBeNull();
  });
  it('should return null when player profiles need an unset price', () => {
    expect(buildBill(sel(PRO, 'monthly', true), 1, 5, { ...prices, perPlayer: null })).toBeNull();
  });
  it('should ignore an unset player price when profiles are off or the tier is Starter', () => {
    const noPlayer = { ...prices, perPlayer: null };
    expect(buildBill(sel(PRO), 1, 5, noPlayer)?.totalCents).toBe(799);
    expect(buildBill(sel(STARTER, 'monthly', true), 1, 5, noPlayer)?.totalCents).toBe(599);
  });
});
