import { doublePlayForcesRunners, doublePlayRunnerFields, doublePlayRunnerOnThird } from '../double-play';

const bases = (first: string | null, second: string | null, third: string | null) => ({ first, second, third });

describe('doublePlayForcesRunners', () => {
  it('should force the runners on a ground ball or when no trajectory was recorded', () => {
    expect(doublePlayForcesRunners('ground_ball')).toBe(true);
    expect(doublePlayForcesRunners(undefined)).toBe(true);
  });

  it('should force nobody on a caught line drive, fly ball or pop-up', () => {
    for (const trajectory of ['line_drive', 'fly_ball', 'pop_up']) {
      expect(doublePlayForcesRunners(trajectory)).toBe(false);
    }
  });
});

describe('doublePlayRunnerOnThird', () => {
  it('should name the runner on 3rd when another runner was put out', () => {
    expect(doublePlayRunnerOnThird(bases('r1', 'r2', 'r3'), 1)).toBe('r3');
    expect(doublePlayRunnerOnThird(bases('r1', null, 'r3'), 1)).toBe('r3');
  });

  it('should name nobody when the runner from 3rd was put out, 3rd is empty or no runner out is named', () => {
    expect(doublePlayRunnerOnThird(bases('r1', 'r2', 'r3'), 3)).toBeNull();
    expect(doublePlayRunnerOnThird(bases('r1', 'r2', null), 1)).toBeNull();
    expect(doublePlayRunnerOnThird(bases('r1', 'r2', 'r3'), undefined)).toBeNull();
  });
});

describe('doublePlayRunnerFields', () => {
  it('should record the out runner and the force on a ground ball', () => {
    expect(doublePlayRunnerFields(bases('r1', 'r2', null), 1, true)).toEqual({
      runnerOutBase: 1,
      forcedRunnersAdvance: true,
    });
  });

  it('should leave the force off on a caught ball', () => {
    expect(doublePlayRunnerFields(bases('r1', 'r2', null), 1, false)).toEqual({ runnerOutBase: 1 });
  });

  it('should record the scorer\'s answer for a runner left on 3rd, held or scored', () => {
    expect(doublePlayRunnerFields(bases('r1', 'r2', 'r3'), 1, true, false).runnerFromThirdScored).toBe(false);
    expect(doublePlayRunnerFields(bases('r1', 'r2', 'r3'), 1, true, true).runnerFromThirdScored).toBe(true);
  });

  it('should drop an answer when no runner is left on 3rd', () => {
    expect(doublePlayRunnerFields(bases('r1', 'r2', 'r3'), 3, true, true)).toEqual({
      runnerOutBase: 3,
      forcedRunnersAdvance: true,
    });
  });

  it('should record nothing when no runner out is named', () => {
    expect(doublePlayRunnerFields(bases('r1', null, null), undefined, true, true)).toEqual({});
  });
});
