import { GAMECHANGER_GAME_EXPORT } from '../__fixtures__/game-export';
import { parseGameChangerGameExport } from '../game-export';
import {
  buildGameChangerImportEvents,
  importedGameSummary,
  importScores,
  isImportedBook,
} from '../import-events';

const result = parseGameChangerGameExport(GAMECHANGER_GAME_EXPORT);
if (!result.ok) throw new Error(result.error);
const parsed = result.export;

const playerIdByLine = new Map<number, string>();
for (let line = 3; line <= 11; line++) {
  playerIdByLine.set(line, `00000000-0000-4000-8000-${String(line).padStart(12, '0')}`);
}

const base = { importId: 'imp-1', fileName: 'game.csv', importedBy: 'user-1', parsed, playerIdByLine };

describe('buildGameChangerImportEvents', () => {
  it('builds game start, the summary, one line per player and game end, in that order', () => {
    const events = buildGameChangerImportEvents({ ...base, ourSide: 'away' });
    expect(events.map((e) => e.eventType)).toEqual([
      'game_start',
      'imported_game_summary',
      ...Array(9).fill('imported_player_line'),
      'game_end',
    ]);
    expect(events[0].payload).toEqual({ imported: 'gamechanger', importId: 'imp-1' });
    expect(events[2].payload).toMatchObject({
      importId: 'imp-1',
      playerId: playerIdByLine.get(3),
      sourceName: 'Alex Adams',
      sourceJerseyNumber: '17',
    });
  });

  it('puts the result on our side', () => {
    const away = buildGameChangerImportEvents({ ...base, ourSide: 'away' });
    expect(away[1].payload).toMatchObject({
      source: 'gamechanger', ourSide: 'away', ourRuns: 8, opponentRuns: 9,
      ourHits: 14, opponentHits: 16, ourErrors: 3, defensiveOuts: 24,
    });
    expect(away[away.length - 1].payload).toEqual({ homeScore: 9, awayScore: 8 });
    const home = buildGameChangerImportEvents({ ...base, ourSide: 'home' });
    expect(home[home.length - 1].payload).toEqual({ homeScore: 8, awayScore: 9 });
  });

  it('ends the game in the last inning played', () => {
    const events = buildGameChangerImportEvents({ ...base, ourSide: 'home' });
    expect(events[events.length - 1].inning).toBe(8);
  });

  it('throws when a player row has no matched player', () => {
    const missing = new Map(playerIdByLine);
    missing.delete(4);
    expect(() => buildGameChangerImportEvents({ ...base, ourSide: 'home', playerIdByLine: missing }))
      .toThrow('No player matched for row 4.');
  });
});

describe('importedGameSummary', () => {
  const row = (event_type: string, sequence_number: number, payload: Record<string, unknown> = {}) => ({
    game_id: 'g1', event_type, sequence_number, payload, occurred_at: `2026-01-0${sequence_number}T00:00:00Z`,
  });
  const summary = (n: number) => row('imported_game_summary', n, { source: 'gamechanger', importId: `i${n}`, ourSide: 'home', ourRuns: n, opponentRuns: 0 });

  it('finds the summary of the effective log only', () => {
    const reset = [summary(1), row('game_reset', 2)];
    expect(importedGameSummary(reset)).toBeNull();
    expect(isImportedBook(reset)).toBe(false);
    const again = [summary(1), row('game_reset', 2), summary(3)];
    expect(importedGameSummary(again)).toMatchObject({ importId: 'i3', importedAt: '2026-01-03T00:00:00Z' });
    expect(isImportedBook(again)).toBe(true);
  });
});

describe('importScores', () => {
  it('maps our runs to the home or away score', () => {
    expect(importScores({ ourSide: 'home', ourRuns: 8, opponentRuns: 9 })).toEqual({ homeScore: 8, awayScore: 9 });
    expect(importScores({ ourSide: 'away', ourRuns: 8, opponentRuns: 9 })).toEqual({ homeScore: 9, awayScore: 8 });
  });
});
