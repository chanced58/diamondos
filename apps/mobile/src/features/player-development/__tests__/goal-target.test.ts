import { GOAL_STAT_METRICS } from '@baseball/shared';
import { goalTargetText, isPercentMetric, parseGoalTarget } from '../goal-target';

const METRIC = GOAL_STAT_METRICS[0]!.key;

describe('parseGoalTarget', () => {
  it('should drop a leftover target when no stat is selected', () => {
    expect(parseGoalTarget(null, '3.5')).toBeNull();
  });

  it('should read the target when a stat is selected', () => {
    expect(parseGoalTarget(METRIC, '0.4')).toBe(0.4);
  });

  it('should treat a blank target as none', () => {
    expect(parseGoalTarget(METRIC, '  ')).toBeNull();
  });

  it('should keep a non-numeric target as NaN so the form can reject it', () => {
    expect(parseGoalTarget(METRIC, 'abc')).toBeNaN();
  });

  it('should read a percent stat typed as a percent and store it as a fraction', () => {
    expect(parseGoalTarget('k_pct', '20')).toBe(0.2);
  });

  it('should keep a non-numeric percent target as NaN', () => {
    expect(parseGoalTarget('k_pct', 'abc')).toBeNaN();
  });
});

describe('goalTargetText', () => {
  it('should show a stored percent target as a percent', () => {
    expect(goalTargetText('k_pct', 0.2)).toBe('20');
  });

  it('should round a stored percent target to two decimals', () => {
    expect(goalTargetText('k_pct', 0.12345)).toBe('12.35');
  });

  it('should show any other target as stored', () => {
    expect(goalTargetText('obp', 0.4)).toBe('0.4');
  });

  it('should show no target as blank', () => {
    expect(goalTargetText('k_pct', null)).toBe('');
    expect(goalTargetText(null, null)).toBe('');
  });
});

describe('isPercentMetric', () => {
  it('should be true only for a percent stat', () => {
    expect(isPercentMetric('k_pct')).toBe(true);
    expect(isPercentMetric('obp')).toBe(false);
    expect(isPercentMetric(null)).toBe(false);
  });
});
