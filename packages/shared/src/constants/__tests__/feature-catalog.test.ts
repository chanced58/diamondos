import { readFileSync } from 'fs';
import { join } from 'path';
import { FEATURE_CATALOG, isFeatureEnforced } from '../feature-catalog';
import { APP_TIERS, DEFAULT_TIER_FEATURES, Feature, SubscriptionTier, hasFeature } from '../tiers';

const FREE_KEYS = [Feature.PARENT_ACCESS];
const STARTER_KEYS = [
  ...FREE_KEYS,
  Feature.PITCH_TYPE_LOCATION,
  Feature.SPRAY_CHARTS,
  Feature.ADVANCED_BATTING_STATS,
  Feature.ADVANCED_PITCHING_STATS,
  Feature.UNLIMITED_STAFF,
  Feature.PLAYER_DOCUMENTS,
  Feature.PLAYER_DEVELOPMENT,
  Feature.ANNOUNCEMENT_CHANNELS,
  Feature.TOPIC_CHANNELS,
  Feature.DIRECT_MESSAGES,
  Feature.PUSH_NOTIFICATIONS,
  Feature.PRACTICE_PLANNING,
  Feature.PITCH_COUNT_COMPLIANCE,
  Feature.MAXPREPS_EXPORT,
].sort();
const PRO_ONLY_KEYS = [
  Feature.OPPONENT_TRACKING,
  Feature.LEAGUE_WIDE_STATS,
  Feature.AI_PRACTICE,
  Feature.CUSTOM_BRANDING,
  Feature.LEAGUE_MANAGEMENT,
];

const SEED_SQL = readFileSync(
  join(__dirname, '../../../../../supabase/migrations/20261223000000_plan_matrix.sql'),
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
    expect(FEATURE_CATALOG).toHaveLength(21);
  });

  it('should mark only player_pro as user-scoped', () => {
    expect(FEATURE_CATALOG.filter((e) => e.scope === 'user').map((e) => e.key)).toEqual([
      Feature.PLAYER_PRO,
    ]);
  });

  it('should mark every feature as enforced', () => {
    // The plan matrix wired a check for every feature. A feature added ahead of
    // its check goes in UNENFORCED_FEATURES until the check exists.
    expect(FEATURE_CATALOG.filter((e) => !e.enforced)).toEqual([]);
    expect(isFeatureEnforced(Feature.SPRAY_CHARTS)).toBe(true);
    expect(isFeatureEnforced('multi_team_billing')).toBe(false);
    expect(isFeatureEnforced('no_such_feature')).toBe(false);
  });

  it('should match the plan matrix', () => {
    expect([...DEFAULT_TIER_FEATURES.free]).toEqual(FREE_KEYS);
    expect([...DEFAULT_TIER_FEATURES.starter].sort()).toEqual(STARTER_KEYS);
    expect([...DEFAULT_TIER_FEATURES.pro].sort()).toEqual([...STARTER_KEYS, ...PRO_ONLY_KEYS].sort());
    for (const t of APP_TIERS) expect(DEFAULT_TIER_FEATURES[t].has(Feature.PLAYER_PRO)).toBe(false);
    expect(hasFeature(SubscriptionTier.PRO, Feature.LEAGUE_MANAGEMENT)).toBe(true);
  });

  describe('plan matrix in 20261223000000_plan_matrix.sql', () => {
    it('should seed exactly the Feature keys', () => {
      const keys = [...statementAfter('insert into public.plan_features').matchAll(/^\s+\('([a-z_]+)',/gm)].map((m) => m[1]);
      expect(keys.sort()).toEqual(Object.values(Feature).sort());
    });

    it('should set the tier maps equal to DEFAULT_TIER_FEATURES', () => {
      const statement = statementAfter('insert into plan_matrix_tiers (tier, feature)');
      const [free, shared, proOnly] = statement.split('union all');
      const freeKeys = quotedKeys(free.slice(free.indexOf('from (values')));
      const sharedKeys = quotedKeys(shared.slice(shared.indexOf('cross join')));
      const proOnlyKeys = quotedKeys(proOnly.slice(proOnly.indexOf('from (values')));
      // Free's own; then keys both paid tiers share; then Pro's own.
      expect(freeKeys.sort()).toEqual([...DEFAULT_TIER_FEATURES.free].sort());
      expect(sharedKeys.sort()).toEqual([...DEFAULT_TIER_FEATURES.starter].sort());
      expect([...sharedKeys, ...proOnlyKeys].sort()).toEqual([...DEFAULT_TIER_FEATURES.pro].sort());
    });

    it('should give each feature the catalog label, category and order', () => {
      const rows = [...statementAfter('insert into public.plan_features').matchAll(/^\s+\('([a-z_]+)',\s+'((?:[^']|'')+)',\s+'([a-z]+)',\s+'(team|user)',\s+'((?:[^']|'')*)',\s+(\d+)\)/gm)];
      expect(rows.map((m) => ({ key: m[1], label: m[2].replace(/''/g, "'"), category: m[3], scope: m[4], description: m[5].replace(/''/g, "'"), sortOrder: Number(m[6]) }))).toEqual(
        FEATURE_CATALOG.map(({ key, label, category, scope, description, sortOrder }) => ({ key, label, category, scope, description, sortOrder })),
      );
    });
  });
});
