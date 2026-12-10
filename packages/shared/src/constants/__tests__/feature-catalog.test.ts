import { readFileSync } from 'fs';
import { join } from 'path';
import { FEATURE_CATALOG, isFeatureEnforced } from '../feature-catalog';
import { APP_TIERS, DEFAULT_TIER_FEATURES, Feature, SubscriptionTier, hasFeature } from '../tiers';

const STARTER_KEYS = [
  Feature.PITCH_TYPE_LOCATION,
  Feature.SPRAY_CHARTS,
  Feature.ADVANCED_BATTING_STATS,
  Feature.ADVANCED_PITCHING_STATS,
  Feature.UNLIMITED_STAFF,
  Feature.PARENT_ACCESS,
  Feature.TOPIC_CHANNELS,
  Feature.DIRECT_MESSAGES,
  Feature.PUSH_NOTIFICATIONS,
  Feature.PITCH_COUNT_COMPLIANCE,
  Feature.PRACTICE_PLANNING,
  Feature.MAXPREPS_EXPORT,
].sort();
const PRO_ONLY_KEYS = [
  Feature.OPPONENT_TRACKING,
  Feature.LEAGUE_WIDE_STATS,
  Feature.CUSTOM_BRANDING,
  Feature.LEAGUE_MANAGEMENT,
  Feature.MULTI_TEAM_BILLING,
];

const SEED_SQL = readFileSync(
  join(__dirname, '../../../../../supabase/migrations/20261221000000_plan_features.sql'),
  'utf8',
);

/** The text between a statement's opening line and its terminating semicolon. */
function statementAfter(marker: string): string {
  const start = SEED_SQL.indexOf(marker);
  if (start < 0) throw new Error(`seed marker not found: ${marker}`);
  return SEED_SQL.slice(start, SEED_SQL.indexOf(';\n', start));
}

function quotedKeys(sql: string): string[] {
  return [...sql.matchAll(/\('([a-z_]+)'/g)].map((match) => match[1]);
}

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

  it('should mark as enforced only the features the app checks', () => {
    // Each has a check: stats pages and services (advanced stats, opponents), messaging
    // (topics, DMs), the pitch-count edge function, practices, team branding, league
    // pages, and player_pro_status. Moving one out of this list needs a check added.
    expect(FEATURE_CATALOG.filter((e) => e.enforced).map((e) => e.key)).toEqual([
      Feature.ADVANCED_BATTING_STATS,
      Feature.ADVANCED_PITCHING_STATS,
      Feature.OPPONENT_TRACKING,
      Feature.TOPIC_CHANNELS,
      Feature.DIRECT_MESSAGES,
      Feature.PITCH_COUNT_COMPLIANCE,
      Feature.PRACTICE_PLANNING,
      Feature.CUSTOM_BRANDING,
      Feature.LEAGUE_MANAGEMENT,
      Feature.PLAYER_PRO,
    ]);
    expect(isFeatureEnforced(Feature.SPRAY_CHARTS)).toBe(false);
    expect(isFeatureEnforced(Feature.PRACTICE_PLANNING)).toBe(true);
    expect(isFeatureEnforced('no_such_feature')).toBe(false);
  });

  it('should keep the default tier map identical to the pre-database map', () => {
    expect([...DEFAULT_TIER_FEATURES.free]).toEqual([]);
    expect([...DEFAULT_TIER_FEATURES.starter].sort()).toEqual(STARTER_KEYS);
    expect([...DEFAULT_TIER_FEATURES.pro].sort()).toEqual([...STARTER_KEYS, ...PRO_ONLY_KEYS].sort());
    for (const t of APP_TIERS) expect(DEFAULT_TIER_FEATURES[t].has(Feature.PLAYER_PRO)).toBe(false);
    expect(hasFeature(SubscriptionTier.PRO, Feature.LEAGUE_MANAGEMENT)).toBe(true);
  });

  describe('plan_features seed in 20261221000000_plan_features.sql', () => {
    it('should seed exactly the Feature keys', () => {
      const keys = [...statementAfter('insert into public.plan_features').matchAll(/^\s+\('([a-z_]+)',/gm)].map((m) => m[1]);
      expect(keys.sort()).toEqual(Object.values(Feature).sort());
    });

    it('should seed the Starter and Pro tier maps equal to DEFAULT_TIER_FEATURES', () => {
      const statement = statementAfter('insert into public.plan_tier_features (tier, feature)');
      const [shared, proOnly] = statement.split('union all');
      const sharedKeys = quotedKeys(shared.slice(shared.indexOf('cross join')));
      const proOnlyKeys = quotedKeys(proOnly.slice(proOnly.indexOf('from (values')));
      // The first block gives both tiers the same keys; the second adds Pro's own.
      expect(sharedKeys.sort()).toEqual([...DEFAULT_TIER_FEATURES.starter].sort());
      expect([...sharedKeys, ...proOnlyKeys].sort()).toEqual([...DEFAULT_TIER_FEATURES.pro].sort());
    });
  });
});
