/**
 * Subscription tier definitions and feature gating.
 *
 * Four tiers: Free → Starter → Pro → All-Star.
 * `DEFAULT_TIER_FEATURES` is the default map and the fallback when the
 * database cannot be read; the database (plan feature tables) is the source
 * of truth at runtime.
 * The `enterprise` value still exists in the Postgres enum but is not
 * surfaced in the application — removing a Postgres enum value is
 * unnecessarily destructive.
 */

export enum SubscriptionTier {
  FREE = 'free',
  STARTER = 'starter',
  PRO = 'pro',
  ALL_STAR = 'all_star',
}

export enum Feature {
  // Schedule
  UNLIMITED_GAMES = 'unlimited_games',
  TOURNAMENTS = 'tournaments',
  FACILITIES = 'facilities',

  // Scoring
  PITCH_TYPE_LOCATION = 'pitch_type_location',
  SPRAY_CHARTS = 'spray_charts',

  // Stats
  ADVANCED_BATTING_STATS = 'advanced_batting_stats',
  ADVANCED_PITCHING_STATS = 'advanced_pitching_stats',
  OPPONENT_TRACKING = 'opponent_tracking',
  LEAGUE_WIDE_STATS = 'league_wide_stats',

  // Roster and players
  UNLIMITED_STAFF = 'unlimited_staff',
  PARENT_ACCESS = 'parent_access',
  PLAYER_DOCUMENTS = 'player_documents',
  PLAYER_DEVELOPMENT = 'player_development',

  // Communication
  ANNOUNCEMENT_CHANNELS = 'announcement_channels',
  TOPIC_CHANNELS = 'topic_channels',
  DIRECT_MESSAGES = 'direct_messages',
  PUSH_NOTIFICATIONS = 'push_notifications',

  // Practices
  PRACTICE_PLANNING = 'practice_planning',
  AI_PRACTICE = 'ai_practice',

  // Compliance
  PITCH_COUNT_COMPLIANCE = 'pitch_count_compliance',
  MAXPREPS_EXPORT = 'maxpreps_export',

  // Branding, leagues and registration
  CUSTOM_BRANDING = 'custom_branding',
  LEAGUE_MANAGEMENT = 'league_management',
  CUSTOM_REGISTRATION_FORM = 'custom_registration_form',

  // Player (user-scoped; in no tier by default)
  PLAYER_PRO = 'player_pro',
}

/**
 * The plan matrix (docs/superpowers/specs/2026-12-30-four-plan-tiers-design.md,
 * migration 20270104000001_four_plan_matrix.sql). Everything with no feature
 * key (roster, schedule, scoring, basic stats, RSVPs, player invitations and
 * logins, the calendar feed, coach training) is on every plan, Free included.
 */
const FREE_FEATURES = new Set<Feature>();

const STARTER_FEATURES = new Set<Feature>([
  Feature.UNLIMITED_GAMES,
  Feature.TOURNAMENTS,
  Feature.FACILITIES,
  Feature.PARENT_ACCESS,
]);

const PRO_FEATURES = new Set<Feature>([
  ...STARTER_FEATURES,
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
]);

const ALL_STAR_FEATURES = new Set<Feature>([
  ...PRO_FEATURES,
  Feature.OPPONENT_TRACKING,
  Feature.LEAGUE_WIDE_STATS,
  Feature.AI_PRACTICE,
  Feature.CUSTOM_BRANDING,
  Feature.LEAGUE_MANAGEMENT,
]);

/** Default features per tier; `player_pro` is in no tier. */
export const DEFAULT_TIER_FEATURES: Readonly<Record<SubscriptionTier, ReadonlySet<Feature>>> = {
  [SubscriptionTier.FREE]: FREE_FEATURES,
  [SubscriptionTier.STARTER]: STARTER_FEATURES,
  [SubscriptionTier.PRO]: PRO_FEATURES,
  [SubscriptionTier.ALL_STAR]: ALL_STAR_FEATURES,
};

/**
 * What every paid league or organization plan includes on top of its tier, as
 * `plan_league_features` does. A team's own plan has these only when its tier does.
 */
export const LEAGUE_PLAN_FEATURES: ReadonlySet<Feature> = new Set([Feature.LEAGUE_MANAGEMENT]);

/**
 * Coaching staff a team without `unlimited_staff` (Free, Starter) may have: active members and
 * pending invitations in any role but player and parent.
 */
export const STAFF_LIMIT = 3;

/**
 * Games a team without `unlimited_games` (Free) may have in a calendar year, league games
 * and unplayed cancelled games aside.
 */
export const FREE_GAME_LIMIT = 10;

/** Check whether a subscription tier grants access to a specific feature. */
export function hasFeature(tier: SubscriptionTier, feature: Feature): boolean {
  return DEFAULT_TIER_FEATURES[tier]?.has(feature) ?? false;
}

/** All tiers available in the application (excludes enterprise). */
export const APP_TIERS = [
  SubscriptionTier.FREE,
  SubscriptionTier.STARTER,
  SubscriptionTier.PRO,
  SubscriptionTier.ALL_STAR,
] as const;
