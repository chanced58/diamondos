import { computeLineScore } from '../line-score';

const advance = (payload: Record<string, unknown>) => ({ event_type: 'baserunner_advance', payload });

describe('computeLineScore — team errors', () => {
  it('should charge the fielding team for a runner advance on an error', () => {
    // Top of the 1st: the away team bats, so the home team is in the field.
    const line = computeLineScore([advance({ runnerId: 'r1', fromBase: 1, toBase: 2, reason: 'error', errorBy: 6 })]);
    expect(line.homeErrors).toBe(1);
    expect(line.awayErrors).toBe(0);
  });

  it('should not charge an error for other advances or an error with no fielder', () => {
    const line = computeLineScore([
      advance({ runnerId: 'r1', fromBase: 1, toBase: 2, reason: 'wild_pitch' }),
      advance({ runnerId: 'r1', fromBase: 2, toBase: 3, reason: 'error' }),
    ]);
    expect(line.homeErrors).toBe(0);
  });

  it('should charge an overthrow, as the fielding table does', () => {
    const line = computeLineScore([advance({ runnerId: 'r1', fromBase: 1, toBase: 3, reason: 'overthrow', errorBy: 5 })]);
    expect(line.homeErrors).toBe(1);
  });

  it('should charge one error when it moves two runners', () => {
    const line = computeLineScore([
      advance({ runnerId: 'r2', fromBase: 2, toBase: 3, reason: 'error', errorBy: 6 }),
      advance({ runnerId: 'r1', fromBase: 1, toBase: 2, reason: 'error' }),
    ]);
    expect(line.homeErrors).toBe(1);
  });
});
