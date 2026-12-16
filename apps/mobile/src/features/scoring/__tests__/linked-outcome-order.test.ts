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

  it('should turn a run that came after the third out into a crossing with no run, written after the outs', () => {
    const outcomes: RunnerOutcome[] = [
      { runnerId: 'r1', fromBase: 1, kind: 'thrown_out' },
      { runnerId: 'r2', fromBase: 2, kind: 'advanced', toBase: 4 },
      { runnerId: 'r3', fromBase: 3, kind: 'auto' },
    ];
    expect(sacrificeOutcomeOrder(outcomes, { 3: true, 2: false })).toEqual([
      { runnerId: 'r3', fromBase: 3, kind: 'auto' },
      { runnerId: 'r1', fromBase: 1, kind: 'thrown_out' },
      { runnerId: 'r2', fromBase: 2, kind: 'advanced', toBase: 4, afterThirdOut: true },
    ]);
  });

  it('should take a standard run from 3rd off the play when it came after the third out', () => {
    const outcomes: RunnerOutcome[] = [
      { runnerId: 'r1', fromBase: 1, kind: 'thrown_out', atBase: 3 },
      { runnerId: 'r3', fromBase: 3, kind: 'auto' },
    ];
    expect(sacrificeOutcomeOrder(outcomes, { 3: false })).toEqual([
      { runnerId: 'r1', fromBase: 1, kind: 'thrown_out', atBase: 3 },
      { runnerId: 'r3', fromBase: 3, kind: 'advanced', toBase: 4, afterThirdOut: true },
    ]);
  });
});
