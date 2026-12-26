import { computeFieldingStats, type LineupEntry } from '../derive';

function entry(playerId: string, battingOrder: number, startingPosition: string): LineupEntry {
  return {
    playerId,
    battingOrder,
    startingPosition,
    player: { id: playerId, firstName: playerId, lastName: 'Player', jerseyNumber: null },
  };
}

const lineup = [entry('catcher', 1, 'C'), entry('pitcher', 2, 'P')];
const names = new Map([
  ['catcher', { name: 'Catcher', position: 'C' }],
  ['pitcher', { name: 'Pitcher', position: 'P' }],
]);

describe('computeFieldingStats with a courtesy runner', () => {
  it('should keep crediting the catcher after a courtesy runner ran for him', () => {
    // Home team: bats in the bottom half, fields in the top.
    const events = [
      { event_type: 'inning_change', payload: {} }, // to the bottom: we bat
      {
        event_type: 'substitution',
        is_top_of_inning: false,
        payload: { substitutionType: 'courtesy_runner', outPlayerId: 'catcher', inPlayerId: 'cr', runnerBase: 1 },
      },
      { event_type: 'inning_change', payload: {} }, // back to the top: we field
      { event_type: 'strikeout', is_top_of_inning: true, payload: {} },
    ];
    const rows = computeFieldingStats(events, lineup, true, names);
    expect(rows.find((row) => row.playerId === 'catcher')?.putouts).toBe(1);
    expect(rows.some((row) => row.playerId === 'cr')).toBe(false);
  });
});
