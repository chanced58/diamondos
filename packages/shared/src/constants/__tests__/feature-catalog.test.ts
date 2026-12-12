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
  Feature.CUSTOM_REGISTRATION_FORM,
].sort();
const PRO_ONLY_KEYS = [
  Feature.OPPONENT_TRACKING,
  Feature.LEAGUE_WIDE_STATS,
  Feature.AI_PRACTICE,
  Feature.CUSTOM_BRANDING,
  Feature.LEAGUE_MANAGEMENT,
];

const MIGRATIONS_DIR = join(__dirname, '../../../../../supabase/migrations');
const SEED_SQL = readFileSync(join(MIGRATIONS_DIR, '20261223000000_plan_matrix.sql'), 'utf8');
const REGISTRATION_SQL = readFileSync(
  join(MIGRATIONS_DIR, '20261224000000_custom_registration_form_feature.sql'),
  'utf8',
);

/** The text between a statement's opening line and its terminating semicolon. */
function statementIn(sql: string, marker: string): string {
  const start = sql.indexOf(marker);
  if (start < 0) throw new Error(`seed marker not found: ${marker}`);
  return sql.slice(start, sql.indexOf(';\n', start));
}

function statementAfter(marker: string): string {
  return statementIn(SEED_SQL, marker);
}

const FEATURE_ROW =
  /^\s+\('([a-z_]+)',\s+'((?:[^']|'')+)',\s+'([a-z]+)',\s+'(team|user)',\s+'((?:[^']|'')*)',\s+(\d+)\)/gm;

function featureRows(sql: string) {
  return [...statementIn(sql, 'insert into public.plan_features').matchAll(FEATURE_ROW)].map((m) => ({
    key: m[1],
    label: m[2].replace(/''/g, "'"),
    category: m[3],
    scope: m[4],
    description: m[5].replace(/''/g, "'"),
    sortOrder: Number(m[6]),
  }));
}

function quotedKeys(sql: string): string[] {
  return [...sql.matchAll(/\('([a-z_]+)'/g)].map((match) => match[1]);
}

describe('feature catalog', () => {
  it('should have exactly one catalog entry per Feature', () => {
    expect(FEATURE_CATALOG.map((e) => e.key).sort()).toEqual(Object.values(Feature).sort());
    expect(FEATURE_CATALOG).toHaveLength(22);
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
    expect(DEFAULT_TIER_FEATURES.free.has(Feature.CUSTOM_REGISTRATION_FORM)).toBe(false);
    expect(DEFAULT_TIER_FEATURES.starter.has(Feature.CUSTOM_REGISTRATION_FORM)).toBe(true);
    expect(DEFAULT_TIER_FEATURES.pro.has(Feature.CUSTOM_REGISTRATION_FORM)).toBe(true);
  });

  describe('plan matrix in 20261223000000_plan_matrix.sql and 20261224000000_custom_registration_form_feature.sql', () => {
    it('should seed exactly the Feature keys', () => {
      const keys = [...featureRows(SEED_SQL), ...featureRows(REGISTRATION_SQL)].map((r) => r.key);
      expect([...new Set(keys)].sort()).toEqual(Object.values(Feature).sort());
    });

    it('should set the tier maps equal to DEFAULT_TIER_FEATURES', () => {
      const statement = statementAfter('insert into plan_matrix_tiers (tier, feature)');
      const [free, shared, proOnly] = statement.split('union all');
      const freeKeys = quotedKeys(free.slice(free.indexOf('from (values')));
      const sharedKeys = quotedKeys(shared.slice(shared.indexOf('cross join')));
      const proOnlyKeys = quotedKeys(proOnly.slice(proOnly.indexOf('from (values')));
      const tierRows = [
        ...statementIn(REGISTRATION_SQL, 'insert into public.plan_tier_features').matchAll(
          /\('([a-z]+)',\s+'([a-z_]+)'\)/g,
        ),
      ].map((m) => [m[1], m[2]]);
      // The later migration adds its key to Starter and Pro.
      expect(tierRows).toEqual([
        ['starter', Feature.CUSTOM_REGISTRATION_FORM],
        ['pro', Feature.CUSTOM_REGISTRATION_FORM],
      ]);
      const added = [Feature.CUSTOM_REGISTRATION_FORM];
      // Free's own; then keys both paid tiers share; then Pro's own.
      expect(freeKeys.sort()).toEqual([...DEFAULT_TIER_FEATURES.free].sort());
      expect([...sharedKeys, ...added].sort()).toEqual([...DEFAULT_TIER_FEATURES.starter].sort());
      expect([...sharedKeys, ...added, ...proOnlyKeys].sort()).toEqual(
        [...DEFAULT_TIER_FEATURES.pro].sort(),
      );
    });

    it('should give each feature the catalog label, category and order', () => {
      // Later migrations win per key.
      const byKey = new Map<string, ReturnType<typeof featureRows>[number]>();
      for (const row of [...featureRows(SEED_SQL), ...featureRows(REGISTRATION_SQL)]) {
        byKey.set(row.key, row);
      }
      const rows = [...byKey.values()].sort((a, b) => a.sortOrder - b.sortOrder);
      expect(rows).toEqual(
        FEATURE_CATALOG.map(({ key, label, category, scope, description, sortOrder }) => ({ key, label, category, scope, description, sortOrder })),
      );
    });
  });
});
