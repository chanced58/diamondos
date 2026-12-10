import type { BattingStats } from '../types/batting';
import type { PitchingStats } from '../types/pitching';
import { GOAL_STAT_METRICS, type GoalMetricKey, type GoalStatMetric } from '../constants/player-goals';

function finiteOrNull(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function battingValue(key: GoalMetricKey, batting: BattingStats | null): number | null {
  const isCount = key === 'walks' || key === 'hits' || key === 'home_runs' || key === 'rbi' || key === 'stolen_bases';
  if (!batting) return isCount ? 0 : null;
  switch (key) {
    case 'walks':
      return batting.walks;
    case 'hits':
      return batting.hits;
    case 'home_runs':
      return batting.homeRuns;
    case 'rbi':
      return batting.rbi;
    case 'stolen_bases':
      return batting.stolenBases ?? 0;
    default:
      break;
  }
  if (batting.plateAppearances === 0) return null;
  switch (key) {
    case 'avg':
      return finiteOrNull(batting.avg);
    case 'obp':
      return finiteOrNull(batting.obp);
    case 'slg':
      return finiteOrNull(batting.slg);
    case 'ops':
      return finiteOrNull(batting.ops);
    case 'k_pct':
      return finiteOrNull(batting.kPct);
    default:
      return null;
  }
}

function pitchingValue(
  key: GoalMetricKey,
  pitching: PitchingStats | null,
  statInnings: number,
): number | null {
  if (key === 'strikeouts_p') return pitching?.strikeouts ?? 0;
  if (!pitching || pitching.inningsPitchedOuts === 0) return null;
  switch (key) {
    case 'era':
      return finiteOrNull(pitching.era);
    case 'whip':
      return finiteOrNull(pitching.whip);
    case 'k_per_n':
      return (pitching.strikeouts * statInnings * 3) / pitching.inningsPitchedOuts;
    case 'bb_per_n':
      return (pitching.walksAllowed * statInnings * 3) / pitching.inningsPitchedOuts;
    default:
      return null;
  }
}

/** A goal metric's current value from a season's stat lines, or null when there is no sample yet. */
export function metricValue(
  key: GoalMetricKey,
  batting: BattingStats | null,
  pitching: PitchingStats | null,
  statInnings: number,
): number | null {
  const metric = GOAL_STAT_METRICS.find((candidate) => candidate.key === key);
  if (!metric) return null;
  return metric.kind === 'batting'
    ? battingValue(key, batting)
    : pitchingValue(key, pitching, statInnings);
}

export interface GoalProgress {
  current: number | null;
  target: number;
  fraction: number | null;
  met: boolean;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function goalProgress(
  metric: GoalStatMetric,
  current: number | null,
  target: number,
): GoalProgress {
  if (current === null) return { current, target, fraction: null, met: false };
  if (metric.better === 'higher') {
    const fraction = target > 0 ? clamp01(current / target) : 1;
    return { current, target, fraction, met: current >= target };
  }
  const fraction = current === 0 ? 1 : clamp01(target / current);
  return { current, target, fraction, met: current <= target };
}

export function formatGoalMetric(metric: GoalStatMetric, value: number): string {
  switch (metric.format) {
    case 'rate3': {
      const text = value.toFixed(3);
      return value < 1 ? text.replace(/^0/, '') : text;
    }
    case 'pct':
      return `${Math.round(value * 100)}%`;
    case 'era2':
      return value.toFixed(2);
    case 'count':
      return String(Math.round(value));
  }
}
