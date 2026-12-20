import { deriveGameState } from '../game-state';
import { computeLineScore } from '../line-score';
import { parseGameChangerGameExport } from '../../integrations/gamechanger/game-export';
import { buildGameChangerImportEvents } from '../../integrations/gamechanger/import-events';
import { GAMECHANGER_GAME_EXPORT } from '../../integrations/gamechanger/__fixtures__/game-export';
import type { GameEvent } from '../../types/game-event';

const parsed = (() => {
  const result = parseGameChangerGameExport(GAMECHANGER_GAME_EXPORT);
  if (!result.ok) throw new Error(result.error);
  return result.export;
})();
const playerIdByLine = new Map(parsed.players.map((p) => [p.line, `player-${p.line}`]));

/** The import's log as the phone holds it: an 8-9 loss. */
function importedLog(ourSide: 'home' | 'away'): GameEvent[] {
  return buildGameChangerImportEvents({
    importId: 'imp-1', fileName: 'game.csv', ourSide, importedBy: 'coach', parsed, playerIdByLine,
  }).map((draft, i) => ({
    id: `e${i + 1}`,
    gameId: 'g1',
    sequenceNumber: i + 1,
    eventType: draft.eventType,
    inning: draft.inning,
    isTopOfInning: draft.isTopOfInning,
    payload: draft.payload,
    occurredAt: '2026-05-01T12:00:00Z',
    createdBy: 'coach',
    deviceId: 'web',
  })) as unknown as GameEvent[];
}

describe('deriveGameState with an imported game', () => {
  it.each([
    ['home', 8, 9],
    ['away', 9, 8],
  ] as const)('should be final at the imported score when we were %s', (ourSide, homeScore, awayScore) => {
    expect(deriveGameState('g1', importedLog(ourSide), 'team')).toMatchObject({ isFinal: true, homeScore, awayScore });
  });

  it('should agree with the line score', () => {
    const events = importedLog('away');
    const state = deriveGameState('g1', events, 'team');
    const line = computeLineScore(events.map((e) => ({ event_type: e.eventType, payload: e.payload })));
    expect([state.homeScore, state.awayScore]).toEqual([line.homeRuns, line.awayRuns]);
  });
});
