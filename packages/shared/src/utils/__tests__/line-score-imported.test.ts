import { computeLineScore } from '../line-score';
import { filterResetAndReverted } from '../event-filters';
import { parseGameChangerGameExport } from '../../integrations/gamechanger/game-export';
import { buildGameChangerImportEvents } from '../../integrations/gamechanger/import-events';
import { GAMECHANGER_GAME_EXPORT } from '../../integrations/gamechanger/__fixtures__/game-export';

const parsed = (() => {
  const result = parseGameChangerGameExport(GAMECHANGER_GAME_EXPORT);
  if (!result.ok) throw new Error(result.error);
  return result.export;
})();
const playerIdByLine = new Map(parsed.players.map((p) => [p.line, `player-${p.line}`]));

function importRows(ourSide: 'home' | 'away', importId: string, startSeq = 1) {
  return buildGameChangerImportEvents({
    importId, fileName: 'game.csv', ourSide, importedBy: 'coach', parsed, playerIdByLine,
  }).map((draft, i) => ({
    game_id: 'g1',
    sequence_number: startSeq + i,
    event_type: draft.eventType,
    inning: draft.inning,
    is_top_of_inning: draft.isTopOfInning,
    payload: draft.payload,
    occurred_at: '2026-05-01T12:00:00Z',
  }));
}

describe('computeLineScore with an imported summary', () => {
  it('takes the totals from an imported summary when we were away', () => {
    expect(computeLineScore(importRows('away', 'a'))).toEqual({
      awayRuns: 8, homeRuns: 9, awayHits: 14, homeHits: 16, awayErrors: 3, homeErrors: 0,
      awayRunsByInning: [], homeRunsByInning: [],
    });
  });

  it('takes the totals when we were home', () => {
    expect(computeLineScore(importRows('home', 'a'))).toEqual({
      awayRuns: 9, homeRuns: 8, awayHits: 16, homeHits: 14, awayErrors: 0, homeErrors: 3,
      awayRunsByInning: [], homeRunsByInning: [],
    });
  });

  it('uses only the newest import after a reset', () => {
    const first = importRows('away', 'first');
    const reset = { game_id: 'g1', sequence_number: first.length + 1, event_type: 'game_reset', payload: {}, occurred_at: '2026-05-01T12:01:00Z' };
    const second = importRows('home', 'second', first.length + 2);
    const rows = filterResetAndReverted([...first, reset, ...second]);
    expect(computeLineScore(rows)).toMatchObject({ awayRuns: 9, homeRuns: 8, homeErrors: 3, awayErrors: 0 });
  });
});
