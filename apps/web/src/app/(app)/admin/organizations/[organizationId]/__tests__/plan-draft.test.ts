import { planDraft, planSummary } from '../plan-draft';

describe('planDraft', () => {
  it('should start an edit from the current plan', () => {
    expect(
      planDraft({ tier: 'starter', status: 'trial', includesPlayerPro: true, playerProGraceDays: 14 }),
    ).toEqual({ tier: 'starter', status: 'trial', includesPlayerPro: true, playerProGraceDays: 14 });
  });

  it('should start an edit at Free and Active without Player Pro when there is no plan', () => {
    expect(planDraft(null)).toEqual({ tier: 'free', status: 'active', includesPlayerPro: false, playerProGraceDays: 30 });
  });
});

describe('planSummary', () => {
  it('should name the tier and status', () => {
    expect(planSummary({ tier: 'pro', status: 'active' })).toBe('Pro · Active');
  });

  it('should add Player Pro for rosters with its grace', () => {
    expect(planSummary({ tier: 'pro', status: 'active', includesPlayerPro: true, playerProGraceDays: 30 })).toBe(
      'Pro · Active · Player Pro for rosters (30-day grace)',
    );
  });

  it('should say Free (no plan) without a record', () => {
    expect(planSummary(null)).toBe('Free (no plan)');
  });
});
