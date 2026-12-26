import { selectResultSource } from '../league-game-result';
import type { ScoreConflict } from '../reconcile-scorelogs';

const live = { completed: true, eventCount: 40 };
const imported = { completed: true, eventCount: 12, imported: true };
const empty = { completed: false, eventCount: 0 };

const finalScoreAway: ScoreConflict = { kind: 'final_score', side: 'away', homeLog: 9, awayLog: 10 };

describe('selectResultSource with an imported book', () => {
  it('should credit only the home team when the home book is the only one and it is imported', () => {
    expect(
      selectResultSource({ home: imported, away: empty, reconciliation: null, hasManualResult: false }),
    ).toEqual({ kind: 'per_side', scoreFrom: 'home', playerLinesFrom: { home: 'home', away: null } });
  });

  it('should credit each side from its own book when home is imported and away is live', () => {
    expect(
      selectResultSource({ home: imported, away: live, reconciliation: null, hasManualResult: false }),
    ).toEqual({ kind: 'per_side', scoreFrom: 'home', playerLinesFrom: { home: 'home', away: 'away' } });
  });

  it('should credit each side from its own book when away is imported and home is live', () => {
    expect(
      selectResultSource({ home: live, away: imported, reconciliation: null, hasManualResult: false }),
    ).toEqual({ kind: 'per_side', scoreFrom: 'home', playerLinesFrom: { home: 'home', away: 'away' } });
  });

  it('should credit both sides from a live book that is the only one counting, unchanged', () => {
    expect(
      selectResultSource({ home: live, away: empty, reconciliation: null, hasManualResult: false }),
    ).toEqual({ kind: 'single', side: 'home' });
  });

  it('should keep two live books dual, unchanged', () => {
    expect(
      selectResultSource({ home: live, away: live, reconciliation: null, hasManualResult: false }),
    ).toEqual({ kind: 'dual', scoreFrom: 'home', playerLineFrom: new Map() });
  });

  it('should take the score from the away book when the away final score was taken', () => {
    expect(
      selectResultSource({
        home: live,
        away: imported,
        reconciliation: {
          conflicts: [finalScoreAway],
          overrides: [{ key: 'final_score:away', useAwayValue: true }],
        },
        hasManualResult: false,
      }),
    ).toEqual({ kind: 'per_side', scoreFrom: 'away', playerLinesFrom: { home: 'home', away: 'away' } });
  });

  it('should ignore the imported flag of a book that does not count', () => {
    expect(
      selectResultSource({
        home: { completed: false, eventCount: 12, imported: true },
        away: live,
        reconciliation: null,
        hasManualResult: false,
      }),
    ).toEqual({ kind: 'single', side: 'away' });
  });
});
