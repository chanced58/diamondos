import { GOAL_STAT_METRICS } from '@baseball/shared';
import { parseGoalTarget } from '../goal-target';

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
});
