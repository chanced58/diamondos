export const GOAL_CATEGORIES = [
  { key: 'hitting', label: 'Hitting' },
  { key: 'pitching', label: 'Pitching' },
  { key: 'fielding_catching', label: 'Fielding / Catching' },
  { key: 'baserunning', label: 'Baserunning' },
  { key: 'athleticism', label: 'Athleticism' },
  { key: 'attitude', label: 'Attitude' },
  { key: 'academic', label: 'Academic' },
  { key: 'other', label: 'Other' },
] as const;

export type GoalCategory = (typeof GOAL_CATEGORIES)[number]['key'];

export const GOAL_STATUSES = ['active', 'achieved', 'dropped'] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

/** Most season goals one player can hold per team and season. */
export const GOAL_LIMIT = 30;
/**
 * How long a deleted goal stays restorable (soft-deleted, its notes still linked). Older deleted goals
 * are purged for good the next time one of the player's goals is deleted. The web's Undo offer is shorter.
 */
export const GOAL_UNDO_WINDOW_MS = 10 * 60 * 1000;
export const NOTE_MAX_LENGTH = 4000;
export const NOTES_PAGE_SIZE = 30;

export type GoalMetricKey =
  | 'avg'
  | 'obp'
  | 'slg'
  | 'ops'
  | 'k_pct'
  | 'walks'
  | 'hits'
  | 'home_runs'
  | 'rbi'
  | 'stolen_bases'
  | 'era'
  | 'whip'
  | 'strikeouts_p'
  | 'k_per_n'
  | 'bb_per_n';

export interface GoalStatMetric {
  key: GoalMetricKey;
  label: string;
  kind: 'batting' | 'pitching';
  better: 'higher' | 'lower';
  format: 'rate3' | 'pct' | 'count' | 'era2';
}

export const GOAL_STAT_METRICS: readonly GoalStatMetric[] = [
  { key: 'avg', label: 'Batting average', kind: 'batting', better: 'higher', format: 'rate3' },
  { key: 'obp', label: 'On-base percentage', kind: 'batting', better: 'higher', format: 'rate3' },
  { key: 'slg', label: 'Slugging percentage', kind: 'batting', better: 'higher', format: 'rate3' },
  { key: 'ops', label: 'OPS', kind: 'batting', better: 'higher', format: 'rate3' },
  { key: 'k_pct', label: 'Strikeout rate', kind: 'batting', better: 'lower', format: 'pct' },
  { key: 'walks', label: 'Walks', kind: 'batting', better: 'higher', format: 'count' },
  { key: 'hits', label: 'Hits', kind: 'batting', better: 'higher', format: 'count' },
  { key: 'home_runs', label: 'Home runs', kind: 'batting', better: 'higher', format: 'count' },
  { key: 'rbi', label: 'RBI', kind: 'batting', better: 'higher', format: 'count' },
  { key: 'stolen_bases', label: 'Stolen bases', kind: 'batting', better: 'higher', format: 'count' },
  { key: 'era', label: 'ERA', kind: 'pitching', better: 'lower', format: 'era2' },
  { key: 'whip', label: 'WHIP', kind: 'pitching', better: 'lower', format: 'era2' },
  { key: 'strikeouts_p', label: 'Strikeouts (pitching)', kind: 'pitching', better: 'higher', format: 'count' },
  { key: 'k_per_n', label: 'Strikeouts per game', kind: 'pitching', better: 'higher', format: 'era2' },
  { key: 'bb_per_n', label: 'Walks per game', kind: 'pitching', better: 'lower', format: 'era2' },
];
