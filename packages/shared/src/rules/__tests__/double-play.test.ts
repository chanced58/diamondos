import { doublePlayRunnerFields } from '../double-play';

function state(
  outs: number,
  bases: { first?: string; second?: string; third?: string },
) {
  return {
    outs,
    runnersOnBase: {
      first: bases.first ?? null,
      second: bases.second ?? null,
      third: bases.third ?? null,
    },
  };
}

describe('doublePlayRunnerFields', () => {
  it('should force the runners on a ground ball and score nobody with 1st and 2nd occupied', () => {
    expect(doublePlayRunnerFields(state(0, { first: 'r1', second: 'r2' }), 1, 'ground_ball')).toEqual({
      forcedRunnersAdvance: true,
      forcedHomeRunnerId: null,
    });
  });

  it('should treat a double play with no trajectory as a ground ball', () => {
    expect(doublePlayRunnerFields(state(0, { first: 'r1', second: 'r2' }), 1).forcedRunnersAdvance).toBe(true);
  });

  it('should force nobody on a caught line drive or fly ball', () => {
    for (const trajectory of ['line_drive', 'fly_ball']) {
      expect(doublePlayRunnerFields(state(0, { first: 'r1', second: 'r2' }), 2, trajectory)).toEqual({
        forcedRunnersAdvance: false,
        forcedHomeRunnerId: null,
      });
    }
  });

  it('should score the runner from 3rd with the bases loaded and no outs', () => {
    expect(
      doublePlayRunnerFields(state(0, { first: 'r1', second: 'r2', third: 'r3' }), 1, 'ground_ball')
        .forcedHomeRunnerId,
    ).toBe('r3');
  });

  it('should score nobody when the double play is the third out', () => {
    expect(
      doublePlayRunnerFields(state(1, { first: 'r1', second: 'r2', third: 'r3' }), 1, 'ground_ball')
        .forcedHomeRunnerId,
    ).toBeNull();
  });

  it('should score nobody when the runner from 3rd is the one forced out at home', () => {
    expect(
      doublePlayRunnerFields(state(0, { first: 'r1', second: 'r2', third: 'r3' }), 3, 'ground_ball')
        .forcedHomeRunnerId,
    ).toBeNull();
  });

  it('should score nobody when the runner on 3rd is not forced', () => {
    expect(
      doublePlayRunnerFields(state(0, { first: 'r1', third: 'r3' }), 1, 'ground_ball').forcedHomeRunnerId,
    ).toBeNull();
  });

  it('should force nobody when no runner out is named', () => {
    expect(doublePlayRunnerFields(state(0, { first: 'r1' }), undefined)).toEqual({
      forcedRunnersAdvance: false,
      forcedHomeRunnerId: null,
    });
  });
});
