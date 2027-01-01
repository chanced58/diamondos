import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { FEATURE_CATALOG, isFeatureEnforced } from '../feature-catalog';
import {
  APP_TIERS,
  DEFAULT_TIER_FEATURES,
  FREE_GAME_LIMIT,
  Feature,
  LEAGUE_PLAN_FEATURES,
  STAFF_LIMIT,
  SubscriptionTier,
  hasFeature,
} from '../tiers';

const STARTER_KEYS = [Feature.UNLIMITED_GAMES, Feature.TOURNAMENTS, Feature.FACILITIES, Feature.PARENT_ACCESS].sort();
const PRO_ONLY_KEYS = [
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
];
const ALL_STAR_ONLY_KEYS = [
  Feature.OPPONENT_TRACKING,
  Feature.LEAGUE_WIDE_STATS,
  Feature.AI_PRACTICE,
  Feature.CUSTOM_BRANDING,
  Feature.LEAGUE_MANAGEMENT,
];
const PRO_KEYS = [...STARTER_KEYS, ...PRO_ONLY_KEYS].sort();
const ALL_STAR_KEYS = [...PRO_KEYS, ...ALL_STAR_ONLY_KEYS].sort();

const MIGRATIONS_DIR = join(__dirname, '../../../../../supabase/migrations');
const SEED_SQL = readFileSync(join(MIGRATIONS_DIR, '20270104000001_four_plan_matrix.sql'), 'utf8');

/** The text between a statement's opening line and its terminating semicolon. */
function statementIn(sql: string, marker: string): string {
  const start = sql.indexOf(marker);
  if (start < 0) throw new Error(`seed marker not found: ${marker}`);
  return sql.slice(start, sql.indexOf(';\n', start));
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

/** The `v_limit` a migration's definition of a function declares. */
function limitIn(sql: string, functionName: string): number {
  const start = sql.indexOf(`create or replace function ${functionName}(`);
  if (start < 0) throw new Error(`function not found: ${functionName}`);
  const limit = /v_limit\s+constant integer := (\d+);/.exec(sql.slice(start, sql.indexOf('\n$$;', start)));
  if (!limit) throw new Error(`no v_limit in ${functionName}`);
  return Number(limit[1]);
}

/** The newest migration that defines a function, the definition the database ends up with. */
function lastMigrationDefining(functionName: string): string {
  const defining = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => readFileSync(join(MIGRATIONS_DIR, file), 'utf8'))
    .filter((sql) => sql.includes(`create or replace function ${functionName}(`));
  if (defining.length === 0) throw new Error(`no migration defines ${functionName}`);
  return defining[defining.length - 1];
}

function quotedKeys(sql: string): string[] {
  return [...sql.matchAll(/\('([a-z_]+)'/g)].map((match) => match[1]);
}

describe('feature catalog', () => {
  it('should have exactly one catalog entry per Feature', () => {
    expect(FEATURE_CATALOG.map((e) => e.key).sort()).toEqual(Object.values(Feature).sort());
    expect(FEATURE_CATALOG).toHaveLength(25);
  });

  it('should mark only player_pro as user-scoped', () => {
    expect(FEATURE_CATALOG.filter((e) => e.scope === 'user').map((e) => e.key)).toEqual([
      Feature.PLAYER_PRO,
    ]);
  });

  it('should mark every feature as enforced', () => {
    // A feature added ahead of its check goes in UNENFORCED_FEATURES until the
    // check exists.
    expect(FEATURE_CATALOG.filter((e) => !e.enforced)).toEqual([]);
    expect(isFeatureEnforced(Feature.SPRAY_CHARTS)).toBe(true);
    expect(isFeatureEnforced('multi_team_billing')).toBe(false);
    expect(isFeatureEnforced('no_such_feature')).toBe(false);
  });

  it('should match the plan matrix', () => {
    expect([...DEFAULT_TIER_FEATURES.free]).toEqual([]);
    expect([...DEFAULT_TIER_FEATURES.starter].sort()).toEqual(STARTER_KEYS);
    expect([...DEFAULT_TIER_FEATURES.pro].sort()).toEqual(PRO_KEYS);
    expect([...DEFAULT_TIER_FEATURES.all_star].sort()).toEqual(ALL_STAR_KEYS);
    for (const t of APP_TIERS) expect(DEFAULT_TIER_FEATURES[t].has(Feature.PLAYER_PRO)).toBe(false);
    expect(hasFeature(SubscriptionTier.ALL_STAR, Feature.LEAGUE_MANAGEMENT)).toBe(true);
    expect(hasFeature(SubscriptionTier.PRO, Feature.LEAGUE_MANAGEMENT)).toBe(false);
  });

  it('should limit the coaching staff of plans without unlimited staff to 3, as the database does', () => {
    const guard = 'private.refuse_staff_seat_over_limit';
    expect(STAFF_LIMIT).toBe(3);
    expect(limitIn(lastMigrationDefining(guard), guard)).toBe(STAFF_LIMIT);
  });

  it('should limit a Free team to 10 games a year, as the database does', () => {
    const guard = 'private.guard_team_game_limit';
    expect(FREE_GAME_LIMIT).toBe(10);
    expect(limitIn(lastMigrationDefining(guard), guard)).toBe(FREE_GAME_LIMIT);
  });

  it('should add league management to every paid league plan, as the database does', () => {
    const sql = readFileSync(join(MIGRATIONS_DIR, '20270105000000_league_plan_features.sql'), 'utf8');
    expect(quotedKeys(statementIn(sql, 'insert into public.plan_league_features'))).toEqual([...LEAGUE_PLAN_FEATURES]);
    expect([...LEAGUE_PLAN_FEATURES]).toEqual([Feature.LEAGUE_MANAGEMENT]);
  });

  describe('plan matrix in 20270104000001_four_plan_matrix.sql', () => {
    it('should set the tier maps equal to DEFAULT_TIER_FEATURES', () => {
      const statement = statementIn(SEED_SQL, 'insert into four_plan_tiers (tier, feature)');
      const sql: Record<string, string[]> = { free: [], starter: [], pro: [], all_star: [] };
      // Each block lists tiers, then the features all of them get.
      for (const block of statement.split('union all')) {
        const [tiers, features] = block.split('cross join');
        for (const tier of quotedKeys(tiers)) sql[tier].push(...quotedKeys(features));
      }
      for (const tier of APP_TIERS) {
        expect([tier, sql[tier].sort()]).toEqual([tier, [...DEFAULT_TIER_FEATURES[tier]].sort()]);
      }
    });

    it('should give each feature the catalog label, category and order', () => {
      expect(featureRows(SEED_SQL)).toEqual(
        FEATURE_CATALOG.map(({ key, label, category, scope, description, sortOrder }) => ({ key, label, category, scope, description, sortOrder })),
      );
    });
  });
});
