import { reconcileScoreLogs } from '../reconcile-scorelogs';
import { computeLineScore } from '../line-score';
import { parseGameChangerGameExport } from '../../integrations/gamechanger/game-export';
import { buildGameChangerImportEvents } from '../../integrations/gamechanger/import-events';
import { GAMECHANGER_GAME_EXPORT } from '../../integrations/gamechanger/__fixtures__/game-export';
import type { BattingStats } from '../../types/batting';

const parsed = (() => {
  const result = parseGameChangerGameExport(GAMECHANGER_GAME_EXPORT);
  if (!result.ok) throw new Error(result.error);
  return result.export;
})();
const playerIdByLine = new Map(parsed.players.map((p) => [p.line, `player-${p.line}`]));

/** The fixture imported as the home team's book: home 8 runs, 14 hits, 3 errors; away 9 runs, 16 hits. */
function importedHomeBook(): Record<string, unknown>[] {
  return buildGameChangerImportEvents({
    importId: 'imp', fileName: 'game.csv', ourSide: 'home', importedBy: 'coach', parsed, playerIdByLine,
  }).map((draft, i) => ({
    game_id: 'home-game',
    sequence_number: i + 1,
    event_type: draft.eventType,
    inning: draft.inning,
    is_top_of_inning: draft.isTopOfInning,
    payload: draft.payload,
    occurred_at: '2026-05-01T12:00:00Z',
  }));
}

/**
 * A live away book built play by play: each half-inning is a list of hits
 * (`H` a solo home run, `1` a single; at most two singles a half, so no run
 * scores from them), then an inning change.
 */
function liveBook(halves: string[]): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  let seq = 1;
  let inning = 1;
  let isTop = true;
  for (const half of halves) {
    for (const hit of half) {
      rows.push({
        id: `e-${seq}`,
        game_id: 'away-game',
        sequence_number: seq++,
        event_type: 'hit',
        inning,
        is_top_of_inning: isTop,
        payload: { hitType: hit === 'H' ? 'home_run' : 'single', batterId: `b-${seq}` },
      });
    }
    rows.push({ id: `e-${seq}`, game_id: 'away-game', sequence_number: seq++, event_type: 'inning_change', inning, is_top_of_inning: isTop, payload: {} });
    if (!isTop) inning++;
    isTop = !isTop;
  }
  return rows;
}

/** Away 9 runs on 16 hits, home 8 runs on 14 hits: the imported book's totals, inning by inning. */
const SAME_FINAL = ['HHHHHHHHH11', 'HHHHHHHH11', '11', '11', '11', '11', '1'];
/** Away 10 runs, still on 16 hits. */
const AWAY_TEN = ['HHHHHHHHHH1', 'HHHHHHHH11', '11', '11', '11', '11', '1'];

function batting(playerId: string, hits: number): BattingStats {
  return { playerId, hits, atBats: 4 } as BattingStats;
}

describe('reconcileScoreLogs with an imported book', () => {
  it('should build live books with the totals the tests rely on', () => {
    expect(computeLineScore(liveBook(SAME_FINAL))).toMatchObject({ homeRuns: 8, awayRuns: 9, homeHits: 14, awayHits: 16 });
    expect(computeLineScore(liveBook(AWAY_TEN))).toMatchObject({ homeRuns: 8, awayRuns: 10, homeHits: 14, awayHits: 16 });
  });

  it('should agree when the final score and hits match, whatever the innings, errors and player lines', () => {
    const result = reconcileScoreLogs(
      { events: importedHomeBook(), batting: new Map([['player-1', batting('player-1', 3)]]) },
      { events: liveBook(SAME_FINAL), batting: new Map([['player-1', batting('player-1', 1)], ['away-1', batting('away-1', 2)]]) },
    );
    expect(result.conflicts).toEqual([]);
    expect(result.inAgreement).toBe(true);
  });

  it('should report only the final score when the away runs differ', () => {
    const result = reconcileScoreLogs({ events: importedHomeBook() }, { events: liveBook(AWAY_TEN) });
    expect(result.conflicts).toEqual([{ kind: 'final_score', side: 'away', homeLog: 9, awayLog: 10 }]);
    expect(result.inAgreement).toBe(false);
  });

  it('should compare totals only when the away book is the imported one', () => {
    const awayImported = buildGameChangerImportEvents({
      importId: 'imp', fileName: 'game.csv', ourSide: 'away', importedBy: 'coach', parsed, playerIdByLine,
    }).map((draft, i) => ({
      game_id: 'away-game', sequence_number: i + 1, event_type: draft.eventType, inning: draft.inning,
      is_top_of_inning: draft.isTopOfInning, payload: draft.payload, occurred_at: '2026-05-01T12:00:00Z',
    }));
    // Imported as away: away 8 runs on 14 hits, home 9 on 16. The live home book has the mirror totals.
    const homeLive = liveBook(['HHHHHHHH11', 'HHHHHHHHH11', '11', '11', '11', '11', '', '1']);
    expect(computeLineScore(homeLive)).toMatchObject({ homeRuns: 9, awayRuns: 8, homeHits: 16, awayHits: 14 });
    const result = reconcileScoreLogs(
      { events: homeLive, batting: new Map([['home-1', batting('home-1', 2)]]) },
      { events: awayImported },
    );
    expect(result.inAgreement).toBe(true);
  });
});
