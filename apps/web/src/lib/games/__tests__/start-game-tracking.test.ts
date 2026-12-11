import { DEFAULT_TIER_FEATURES, SubscriptionTier } from '@baseball/shared';
import { startGameTracking } from '../start-game-tracking';

const form = (values: Record<string, string>) => ({ get: (key: string) => values[key] ?? null });
const STARTER = DEFAULT_TIER_FEATURES[SubscriptionTier.STARTER as SubscriptionTier];
const FREE = DEFAULT_TIER_FEATURES[SubscriptionTier.FREE as SubscriptionTier];

describe('startGameTracking', () => {
  it("should keep the coach's choices, missing reading as on, when the plan has both features", () => {
    expect(startGameTracking(form({ pitchLocationEnabled: 'false' }), STARTER)).toEqual({
      pitchTypeEnabled: true,
      pitchLocationEnabled: false,
      sprayChartEnabled: true,
    });
  });

  it("should force every toggle off, and record the mobile hit location off, when the plan lacks both", () => {
    expect(startGameTracking(form({ pitchTypeEnabled: 'true', pitchLocationEnabled: 'true', sprayChartEnabled: 'true' }), FREE)).toEqual({
      pitchTypeEnabled: false,
      pitchLocationEnabled: false,
      sprayChartEnabled: false,
      hitLocationEnabled: false,
    });
  });
});
