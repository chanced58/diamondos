import { GOAL_STAT_METRICS } from '../../constants/player-goals';
import type { BattingStats } from '../../types/batting';
import type { PitchingStats } from '../../types/pitching';
import { formatGoalMetric, goalProgress, metricValue } from '../goal-progress';

const metric = (key: string) => {
  const found = GOAL_STAT_METRICS.find((m) => m.key === key);
  if (!found) throw new Error(`no metric ${key}`);
  return found;
};

const emptyBatting = {
  plateAppearances: 0,
  hits: 0,
  walks: 0,
  homeRuns: 0,
  rbi: 0,
  avg: NaN,
  obp: NaN,
  slg: NaN,
  ops: NaN,
  kPct: NaN,
} as unknown as BattingStats;

const emptyPitching = {
  inningsPitchedOuts: 0,
  strikeouts: 0,
  walksAllowed: 0,
  era: Infinity,
  whip: Infinity,
} as unknown as PitchingStats;

describe('goalProgress', () => {
  it('shows a higher-is-better goal short of target as a fraction', () => {
    const result = goalProgress(metric('obp'), 0.392, 0.4);
    expect(result.met).toBe(false);
    expect(result.fraction).toBeCloseTo(0.98, 2);
  });

  it('marks a higher-is-better goal met at or above target', () => {
    const result = goalProgress(metric('obp'), 0.41, 0.4);
    expect(result.met).toBe(true);
    expect(result.fraction).toBe(1);
  });

  it('treats lower-is-better goals the other way round', () => {
    const miss = goalProgress(metric('k_pct'), 0.14, 0.12);
    expect(miss.met).toBe(false);
    expect(miss.fraction).toBeCloseTo(0.857, 3);
    expect(goalProgress(metric('k_pct'), 0.1, 0.12).met).toBe(true);
  });

  it('gives a full bar for a lower-is-better value of zero', () => {
    expect(goalProgress(metric('era'), 0, 3)).toMatchObject({ fraction: 1, met: true });
  });

  it('has no fraction and is not met without a current value', () => {
    expect(goalProgress(metric('avg'), null, 0.3)).toEqual({
      current: null,
      target: 0.3,
      fraction: null,
      met: false,
    });
  });
});

describe('metricValue', () => {
  it('returns null for batting rates and 0 for counts with no plate appearances', () => {
    expect(metricValue('avg', emptyBatting, null, 7)).toBeNull();
    expect(metricValue('obp', emptyBatting, null, 7)).toBeNull();
    expect(metricValue('k_pct', emptyBatting, null, 7)).toBeNull();
    expect(metricValue('hits', emptyBatting, null, 7)).toBe(0);
  });

  it('returns null for ERA with no outs', () => {
    expect(metricValue('era', null, emptyPitching, 7)).toBeNull();
  });

  it('computes strikeouts per N innings from outs', () => {
    const pitching = { ...emptyPitching, strikeouts: 9, inningsPitchedOuts: 21 } as PitchingStats;
    expect(metricValue('k_per_n', null, pitching, 9)).toBeCloseTo(11.57, 2);
  });

  it('reads stolen bases as 0 when the line has none', () => {
    expect(metricValue('stolen_bases', emptyBatting, null, 7)).toBe(0);
  });

  it('never returns NaN or Infinity for empty or missing rows', () => {
    for (const { key } of GOAL_STAT_METRICS) {
      for (const [batting, pitching] of [
        [emptyBatting, emptyPitching],
        [null, null],
      ] as const) {
        const value = metricValue(key, batting, pitching, 7);
        expect(value === null || Number.isFinite(value)).toBe(true);
      }
    }
  });
});

describe('formatGoalMetric', () => {
  it('formats each kind', () => {
    expect(formatGoalMetric(metric('avg'), 0.4)).toBe('.400');
    expect(formatGoalMetric(metric('k_pct'), 0.12)).toBe('12%');
    expect(formatGoalMetric(metric('era'), 3.214)).toBe('3.21');
    expect(formatGoalMetric(metric('hits'), 12)).toBe('12');
  });
});
