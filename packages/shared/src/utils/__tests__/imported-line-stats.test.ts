import { deriveBattingStats } from '../batting-stats';
import { derivePitchingStats } from '../pitching-stats';
import { deriveFieldingStats } from '../fielding-stats';
import { filterResetAndReverted } from '../event-filters';
import { EventType } from '../../types/game-event';
import { parseGameChangerGameExport } from '../../integrations/gamechanger/game-export';
import { buildGameChangerImportEvents } from '../../integrations/gamechanger/import-events';
import { GAMECHANGER_GAME_EXPORT } from '../../integrations/gamechanger/__fixtures__/game-export';

const parsed = (() => {
  const result = parseGameChangerGameExport(GAMECHANGER_GAME_EXPORT);
  if (!result.ok) throw new Error(result.error);
  return result.export;
})();

const playerIdByLine = new Map(parsed.players.map((p) => [p.line, `player-${p.line}`]));
const players = parsed.players.map((p) => ({
  id: `player-${p.line}`,
  firstName: p.firstName,
  lastName: p.lastName,
}));
const ADAMS = 'player-3';
const DIAZ = 'player-6';

function importRows(gameId: string, startSeq = 1, tweak?: (e: Record<string, unknown>) => void) {
  return buildGameChangerImportEvents({
    importId: `import-${gameId}-${startSeq}`,
    fileName: 'game.csv',
    ourSide: 'home',
    importedBy: 'coach',
    parsed,
    playerIdByLine,
  }).map((draft, i) => {
    const payload = { ...draft.payload };
    if (draft.eventType === EventType.IMPORTED_PLAYER_LINE) tweak?.(payload);
    return {
      game_id: gameId,
      sequence_number: startSeq + i,
      event_type: draft.eventType,
      inning: draft.inning,
      is_top_of_inning: draft.isTopOfInning,
      payload,
      occurred_at: '2026-05-01T12:00:00Z',
    };
  });
}

describe('stat reducers count imported GameChanger lines', () => {
  it('credits an imported batting line', () => {
    const stats = deriveBattingStats(importRows('g1') as never, players).get(ADAMS)!;
    expect(stats).toMatchObject({ plateAppearances: 6, atBats: 6, hits: 5, runs: 3, stolenBases: 1, gamesAppeared: 1 });
    expect(stats.avg).toBeCloseTo(5 / 6);
  });

  it('keeps imported plate appearances out of the QAB rate', () => {
    const live = [
      { game_id: 'live', sequence_number: 1, event_type: EventType.WALK, payload: { batterId: ADAMS }, is_top_of_inning: true },
    ];
    const stats = deriveBattingStats([...live, ...importRows('g2')] as never, players).get(ADAMS)!;
    expect(stats.qab).toBe(1);
    expect(stats.plateAppearances).toBe(7);
    expect(stats.qabPct).toBe(1);
  });

  it('credits an imported pitching line without pitch-level counts', () => {
    const stats = derivePitchingStats(importRows('g1') as never, players).get(ADAMS)!;
    expect(stats).toMatchObject({
      inningsPitchedOuts: 24, hitsAllowed: 16, runsAllowed: 9, earnedRunsAllowed: 6,
      walksAllowed: 2, strikeouts: 3, wildPitches: 1, totalPitches: 0, strikes: 0, totalPAs: 0, gamesAppeared: 1,
    });
  });

  it('credits imported fielding', () => {
    const stats = deriveFieldingStats(importRows('g1') as never, players, new Map()).get(DIAZ)!;
    expect(stats).toMatchObject({ putouts: 16, assists: 1, errors: 0, gamesAppeared: 1 });
  });

  it('counts an imported fielder once per game when the game also has a lineup alignment', () => {
    const alignment = new Map([['g1', { isHome: true, startingPositions: new Map([[6, DIAZ]]) }]]);
    const stats = deriveFieldingStats(importRows('g1') as never, players, alignment).get(DIAZ)!;
    expect(stats).toMatchObject({ putouts: 16, gamesAppeared: 1 });
  });

  it('counts only the newest import after a reset', () => {
    const first = importRows('g1');
    const reset = {
      game_id: 'g1', sequence_number: 100, event_type: 'game_reset',
      inning: 1, is_top_of_inning: true, payload: {}, occurred_at: '2026-05-02T12:00:00Z',
    };
    const second = importRows('g1', 101, (payload) => {
      const line = payload as { playerId: string; batting: { h: number } | null };
      if (line.playerId === ADAMS && line.batting) line.batting = { ...line.batting, h: 2 };
    });
    const effective = filterResetAndReverted([...first, reset, ...second] as never);
    const stats = deriveBattingStats(effective as never, players).get(ADAMS)!;
    expect(stats).toMatchObject({ hits: 2, gamesAppeared: 1 });
  });
});
