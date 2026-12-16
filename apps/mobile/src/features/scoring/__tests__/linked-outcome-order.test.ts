import { sacrificeOutcomeOrder } from '../linked-outcome-order';
import type { RunnerOutcome } from '../PitchInput';

describe('sacrificeOutcomeOrder', () => {
  it('should put every runner out after the runs and moves, so a run that beat the third out counts', () => {
    const outcomes: RunnerOutcome[] = [
      { runnerId: 'r1', fromBase: 1, kind: 'thrown_out' },
      { runnerId: 'r2', fromBase: 2, kind: 'advanced', toBase: 4 },
      { runnerId: 'r3', fromBase: 3, kind: 'auto' },
    ];
    expect(sacrificeOutcomeOrder(outcomes).map((o) => o.runnerId)).toEqual(['r2', 'r3', 'r1']);
  });

  it('should keep the scorer order within the runs and within the outs', () => {
    const outcomes: RunnerOutcome[] = [
      { runnerId: 'r1', fromBase: 1, kind: 'thrown_out' },
      { runnerId: 'r2', fromBase: 2, kind: 'thrown_out' },
      { runnerId: 'r3', fromBase: 3, kind: 'held', toBase: 3 },
    ];
    expect(sacrificeOutcomeOrder(outcomes).map((o) => o.runnerId)).toEqual(['r3', 'r1', 'r2']);
  });
});
