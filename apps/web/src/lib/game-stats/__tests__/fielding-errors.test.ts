import { computeFieldingStats } from '../derive';

const LINEUP = [
  {
    playerId: 'p-ss',
    battingOrder: 6,
    startingPosition: 'SS',
    player: { id: 'p-ss', firstName: 'Steve', lastName: 'Short', jerseyNumber: 6 },
  },
];
const NAMES = new Map([['p-ss', { name: 'Steve Short', position: 'SS' }]]);

describe('computeFieldingStats — runner advance on an error', () => {
  it('should charge the fielder named on an advance on an error', () => {
    // We're home, so we field the top of the 1st.
    const rows = computeFieldingStats(
      [{ event_type: 'baserunner_advance', payload: { runnerId: 'r1', fromBase: 1, toBase: 2, reason: 'error', errorBy: 6 } }],
      LINEUP,
      true,
      NAMES,
    );
    expect(rows.find((row) => row.playerId === 'p-ss')?.errors).toBe(1);
  });

  it('should charge nothing for a wild-pitch advance', () => {
    const rows = computeFieldingStats(
      [{ event_type: 'baserunner_advance', payload: { runnerId: 'r1', fromBase: 1, toBase: 2, reason: 'wild_pitch', errorBy: 6 } }],
      LINEUP,
      true,
      NAMES,
    );
    expect(rows.find((row) => row.playerId === 'p-ss')?.errors ?? 0).toBe(0);
  });
});
