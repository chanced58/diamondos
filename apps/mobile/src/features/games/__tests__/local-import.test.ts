import { localLogIsImport, type LocalImportMarker } from '../local-import';

const marker = (eventType: string, sequenceNumber: number): LocalImportMarker => ({
  gameRemoteId: 'g1',
  eventType,
  sequenceNumber,
  payload: eventType === 'imported_game_summary' ? { source: 'gamechanger' } : {},
  occurredAt: Date.parse('2026-12-01T10:00:00Z'),
});

describe('localLogIsImport', () => {
  it('should say a log whose last summary follows its last reset is an import', () => {
    expect(localLogIsImport([marker('imported_game_summary', 2)])).toBe(true);
    expect(localLogIsImport([marker('game_reset', 5), marker('imported_game_summary', 7)])).toBe(true);
  });

  it('should say a log with no summary, or one a later reset took out, is not', () => {
    expect(localLogIsImport([])).toBe(false);
    expect(localLogIsImport([marker('game_reset', 3)])).toBe(false);
    expect(localLogIsImport([marker('imported_game_summary', 2), marker('game_reset', 5)])).toBe(false);
  });

  it('should read the markers in sequence order whatever order they arrive in', () => {
    expect(localLogIsImport([marker('game_reset', 5), marker('imported_game_summary', 2)])).toBe(false);
  });
});
