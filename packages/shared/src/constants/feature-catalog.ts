import { Feature } from './tiers';

export type FeatureCategory =
  | 'schedule'
  | 'scoring'
  | 'stats'
  | 'roster'
  | 'communication'
  | 'practice'
  | 'compliance'
  | 'league'
  | 'player';

/** `team` features resolve for a team; `user` features resolve for a person. */
export type FeatureScope = 'team' | 'user';

export interface FeatureCatalogEntry {
  key: Feature;
  label: string;
  category: FeatureCategory;
  scope: FeatureScope;
  description: string;
  sortOrder: number;
  /**
   * Whether the app checks the feature anywhere (web, mobile or an edge
   * function), so a tier change or an override actually changes what a
   * customer gets. The admin pages show the rest as "Not enforced yet" and
   * refuse to change them.
   */
  enforced: boolean;
}

type CatalogRow = [Feature, string, FeatureCategory, string];

/**
 * Features with no check in the app yet: forcing them on or off, or moving
 * them between tiers, would change nothing. Empty while every feature is
 * wired; keep it for the next feature added ahead of its check.
 */
const UNENFORCED_FEATURES: ReadonlySet<Feature> = new Set<Feature>();

const ROWS: CatalogRow[] = [
  [Feature.UNLIMITED_GAMES, 'Unlimited games', 'schedule', 'Schedule any number of games (Free teams have up to 10 a year).'],
  [Feature.TOURNAMENTS, 'Tournaments', 'schedule', 'Tournament teams, games and stats.'],
  [Feature.FACILITIES, 'Facilities', 'schedule', 'Book cages, fields and bullpens.'],
  [Feature.PITCH_TYPE_LOCATION, 'Pitch type & location', 'scoring', 'Record pitch type and location on every pitch.'],
  [Feature.SPRAY_CHARTS, 'Spray charts', 'scoring', 'Record and view where each ball was hit.'],
  [Feature.ADVANCED_BATTING_STATS, 'Advanced batting stats', 'stats', 'Advanced batting statistics beyond the basic line.'],
  [Feature.ADVANCED_PITCHING_STATS, 'Advanced pitching stats', 'stats', 'Advanced pitching statistics beyond the basic line.'],
  [Feature.OPPONENT_TRACKING, 'Opponent tracking', 'stats', 'Track opponent players and tendencies across games, with AI scouting cards.'],
  [Feature.LEAGUE_WIDE_STATS, 'League-wide stats', 'league', 'League stats and team comparisons across every team in the league.'],
  [Feature.UNLIMITED_STAFF, 'Unlimited staff', 'roster', 'Add any number of coaching staff to a team (Free and Starter teams have up to 3).'],
  [Feature.PARENT_ACCESS, 'Parent access', 'roster', 'Invite parents and link them to their children.'],
  [Feature.PLAYER_DOCUMENTS, 'Player documents & availability', 'roster', 'Waivers, medical releases, and injury and availability flags for each player.'],
  [Feature.PLAYER_DEVELOPMENT, 'Goals & notes', 'roster', 'Season goals, personal goals, and player and coach notes.'],
  [Feature.ANNOUNCEMENT_CHANNELS, 'Team announcements', 'communication', 'Post announcements to everyone on the team.'],
  [Feature.TOPIC_CHANNELS, 'Topic channels', 'communication', 'Create threaded topic channels for a team.'],
  [Feature.DIRECT_MESSAGES, 'Direct messages', 'communication', 'One-to-one messages between team members.'],
  [Feature.PUSH_NOTIFICATIONS, 'Push notifications', 'communication', 'Push notifications for games, messages and practices.'],
  [Feature.PRACTICE_PLANNING, 'Practice planning', 'practice', 'Plan and run practices with drills and templates.'],
  [Feature.AI_PRACTICE, 'AI practice tools', 'practice', 'AI-drafted practices, next-game prep plans and post-practice summaries.'],
  [Feature.PITCH_COUNT_COMPLIANCE, 'Pitch count compliance', 'compliance', 'Pitch count limits, required rest tracking and the bullpen planner.'],
  [Feature.MAXPREPS_EXPORT, 'MaxPreps export', 'compliance', 'Export game data for MaxPreps.'],
  [Feature.CUSTOM_BRANDING, 'Custom branding', 'roster', 'Use the team or organization logo and colors.'],
  [Feature.LEAGUE_MANAGEMENT, 'League management', 'league', 'Run a league: teams, schedules, standings and promotions.'],
  [Feature.CUSTOM_REGISTRATION_FORM, 'Custom registration form', 'league', 'Add your own questions to the registration form.'],
  [Feature.PLAYER_PRO, 'Player Pro', 'player', "A player's recruiting profile, highlights and photo gallery."],
];

export const FEATURE_CATALOG: readonly FeatureCatalogEntry[] = ROWS.map(
  ([key, label, category, description], index) => ({
    key,
    label,
    category,
    scope: key === Feature.PLAYER_PRO ? 'user' : 'team',
    description,
    sortOrder: (index + 1) * 10,
    enforced: !UNENFORCED_FEATURES.has(key),
  }),
);

/** Whether the app checks `feature` anywhere; unknown keys read as not enforced. */
export function isFeatureEnforced(feature: string): boolean {
  return FEATURE_CATALOG.some((entry) => entry.key === feature && entry.enforced);
}

export const OVERRIDE_ENTITY_TYPES = ['player', 'team', 'league', 'organization'] as const;
export type OverrideEntityType = (typeof OVERRIDE_ENTITY_TYPES)[number];

export const SEARCH_ENTITY_TYPES = ['player', 'coach', 'team', 'league', 'organization'] as const;
export type SearchEntityType = (typeof SEARCH_ENTITY_TYPES)[number];
