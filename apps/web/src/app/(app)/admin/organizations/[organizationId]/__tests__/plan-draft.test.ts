import { planDraft } from '../plan-draft';

describe('planDraft', () => {
  it('should start an edit from the current plan', () => {
    expect(planDraft({ tier: 'starter', status: 'trial' })).toEqual({ tier: 'starter', status: 'trial' });
  });

  it('should start an edit at Free and Active when there is no plan', () => {
    expect(planDraft(null)).toEqual({ tier: 'free', status: 'active' });
  });
});
