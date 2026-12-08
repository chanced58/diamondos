import { graceDaysForSave, planDraft, planSummary } from '../plan-draft';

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

describe('graceDaysForSave', () => {
  it('should send the typed grace when the add-on is on', () => {
    expect(graceDaysForSave(true, '45')).toBe(45);
  });

  it('should send an invalid grace when the add-on is on, so validation names it', () => {
    expect(graceDaysForSave(true, '400')).toBe(400);
  });

  it('should leave the stored grace alone when the field is blank', () => {
    expect(graceDaysForSave(true, '  ')).toBeUndefined();
    expect(graceDaysForSave(false, '')).toBeUndefined();
  });

  it('should not send a hidden invalid grace when the add-on is off', () => {
    expect(graceDaysForSave(false, '400')).toBeUndefined();
    expect(graceDaysForSave(false, 'abc')).toBeUndefined();
  });

  it('should keep a valid grace when the add-on is turned off', () => {
    expect(graceDaysForSave(false, '45')).toBe(45);
  });
});
