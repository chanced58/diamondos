import { GAME_IMPORTED_HINT, gameImportRefusal, isGameImportedRejection } from '../game-import-refusal';

const ok = { status: 'completed', tournamentId: null };
const log = { hasPlays: false, isImport: false };

describe('isGameImportedRejection', () => {
  it('matches P0001 with the hint only', () => {
    expect(GAME_IMPORTED_HINT).toBe('game_imported');
    expect(isGameImportedRejection({ code: 'P0001', hint: 'game_imported' })).toBe(true);
    expect(isGameImportedRejection({ code: '42501', hint: 'game_imported' })).toBe(false);
    expect(isGameImportedRejection({ code: 'P0001', hint: 'other' })).toBe(false);
    expect(isGameImportedRejection(null)).toBe(false);
    expect(isGameImportedRejection('x')).toBe(false);
  });
});

describe('gameImportRefusal', () => {
  it('refuses an in-progress game', () => {
    expect(gameImportRefusal({ ...ok, status: 'in_progress' }, log, false)).toBe(
      'This game is in progress. Finish or reset it before importing.',
    );
  });
  it('refuses a cancelled game', () => {
    expect(gameImportRefusal({ ...ok, status: 'cancelled' }, log, false)).toBe(
      "This game was cancelled, so it can't be imported.",
    );
  });
  it('refuses a postponed game', () => {
    expect(gameImportRefusal({ ...ok, status: 'postponed' }, log, false)).toBe(
      'This game was postponed. Move it to its new date before importing.',
    );
  });
  it('checks tournament before cancelled and postponed, and both before plays', () => {
    expect(gameImportRefusal({ status: 'cancelled', tournamentId: 't' }, log, false)).toBe(
      "Tournament games can't be imported from GameChanger yet.",
    );
    expect(gameImportRefusal({ ...ok, status: 'postponed' }, { hasPlays: true, isImport: false }, true)).toBe(
      'This game was postponed. Move it to its new date before importing.',
    );
  });
  it('refuses a tournament game', () => {
    expect(gameImportRefusal({ ...ok, tournamentId: 't' }, log, false)).toBe(
      "Tournament games can't be imported from GameChanger yet.",
    );
  });
  it('refuses a game with scored plays', () => {
    expect(gameImportRefusal(ok, { hasPlays: true, isImport: false }, false)).toBe(
      'This game has plays scored in InningLink, so it can\'t be imported.',
    );
  });
  it('allows replacing an earlier import', () => {
    expect(gameImportRefusal(ok, { hasPlays: true, isImport: true }, false)).toBeNull();
  });
  it('refuses a hand-entered result', () => {
    expect(gameImportRefusal(ok, log, true)).toBe('This league game has a hand-entered result. Remove it first.');
  });
  it('allows a clean game', () => {
    expect(gameImportRefusal({ status: 'scheduled', tournamentId: null }, log, false)).toBeNull();
  });
});
