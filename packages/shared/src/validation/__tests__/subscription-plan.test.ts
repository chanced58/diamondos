import { setPlanInputSchema } from '../subscription-plan';
import { DEFAULT_PLAYER_PRO_GRACE_DAYS, MAX_PLAYER_PRO_GRACE_DAYS } from '../../utils/subscription-plan';

const base = {
  entityType: 'team',
  entityId: '11111111-1111-4111-8111-111111111111',
  tier: 'pro',
  status: 'active',
};

function graceIssue(playerProGraceDays: unknown): string | undefined {
  const parsed = setPlanInputSchema.safeParse({ ...base, details: { includesPlayerPro: true, playerProGraceDays } });
  return parsed.success ? undefined : parsed.error.issues[0]?.message;
}

describe('setPlanInputSchema Player Pro fields', () => {
  it('should default grace to 30 days and cap it at 365', () => {
    expect(DEFAULT_PLAYER_PRO_GRACE_DAYS).toBe(30);
    expect(MAX_PLAYER_PRO_GRACE_DAYS).toBe(365);
  });

  it('should accept grace days from 0 to 365', () => {
    expect(graceIssue(0)).toBeUndefined();
    expect(graceIssue(365)).toBeUndefined();
  });

  it.each([-1, 366, 2.5])('should refuse %p grace days with a readable message', (value) => {
    expect(graceIssue(value)).toBe('Grace days must be a whole number from 0 to 365.');
  });

  it('should accept a plan without the Player Pro fields', () => {
    expect(setPlanInputSchema.safeParse(base).success).toBe(true);
  });
});
