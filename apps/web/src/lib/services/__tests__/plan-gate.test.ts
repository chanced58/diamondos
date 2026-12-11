import { Feature } from '@baseball/shared';
import { planRefusalMessage, requireTeamFeature } from '../plan-gate';

const mockLoadTeamFeatures = jest.fn();
jest.mock('@/lib/features/effective-features', () => ({
  loadTeamFeatures: (...args: unknown[]) => mockLoadTeamFeatures(...args),
}));

const db = {} as never;

describe('requireTeamFeature', () => {
  it('should pass a team whose plan includes the feature', async () => {
    mockLoadTeamFeatures.mockResolvedValue(new Set([Feature.ANNOUNCEMENT_CHANNELS]));
    expect(await requireTeamFeature(db, 't1', Feature.ANNOUNCEMENT_CHANNELS)).toBeNull();
    expect(mockLoadTeamFeatures).toHaveBeenCalledWith(db, 't1');
  });

  it('should refuse, naming the feature, when the plan lacks it', async () => {
    mockLoadTeamFeatures.mockResolvedValue(new Set());
    expect(await requireTeamFeature(db, 't1', Feature.AI_PRACTICE)).toEqual({
      ok: false,
      code: 'forbidden',
      error: "This team's plan doesn't include AI practice tools.",
    });
  });
});

describe('planRefusalMessage', () => {
  it('should name the catalog label', () => {
    expect(planRefusalMessage(Feature.PLAYER_DEVELOPMENT)).toBe("This team's plan doesn't include Goals & notes.");
  });
});
