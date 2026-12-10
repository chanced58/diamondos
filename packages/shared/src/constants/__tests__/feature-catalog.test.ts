import { FEATURE_CATALOG } from '../feature-catalog';
import { APP_TIERS, DEFAULT_TIER_FEATURES, Feature, SubscriptionTier, hasFeature } from '../tiers';

describe('feature catalog', () => {
  it('should have exactly one catalog entry per Feature', () => {
    expect(FEATURE_CATALOG.map((e) => e.key).sort()).toEqual(Object.values(Feature).sort());
    expect(FEATURE_CATALOG).toHaveLength(18);
  });

  it('should mark only player_pro as user-scoped', () => {
    expect(FEATURE_CATALOG.filter((e) => e.scope === 'user').map((e) => e.key)).toEqual([
      Feature.PLAYER_PRO,
    ]);
  });

  it('should keep the default tier map identical to the pre-database map', () => {
    expect([...DEFAULT_TIER_FEATURES.free]).toEqual([]);
    expect(DEFAULT_TIER_FEATURES.starter.size).toBe(12);
    expect(DEFAULT_TIER_FEATURES.pro.size).toBe(17);
    for (const t of APP_TIERS) expect(DEFAULT_TIER_FEATURES[t].has(Feature.PLAYER_PRO)).toBe(false);
    expect(hasFeature(SubscriptionTier.PRO, Feature.LEAGUE_MANAGEMENT)).toBe(true);
  });
});
