/** The HINT the database raises with when a game's log is an import and a phone writes plays to it. */
export const GAME_IMPORTED_HINT = 'game_imported';

interface DatabaseErrorLike {
  code?: string | null;
  hint?: string | null;
}

/** Is this error the server refusing a write to a game whose book was imported? */
export function isGameImportedRejection(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, hint } = error as DatabaseErrorLike;
  return code === 'P0001' && hint === GAME_IMPORTED_HINT;
}

/**
 * Why a game can't take a GameChanger import, or null when it can. The
 * database function that commits an import raises the same messages.
 */
export function gameImportRefusal(
  game: { status: string; tournamentId: string | null },
  log: { hasPlays: boolean; isImport: boolean },
  hasManualResult: boolean,
): string | null {
  if (game.status === 'in_progress') return 'This game is in progress. Finish or reset it before importing.';
  if (game.tournamentId) return "Tournament games can't be imported from GameChanger yet.";
  if (game.status === 'cancelled') return "This game was cancelled, so it can't be imported.";
  if (game.status === 'postponed') return 'This game was postponed. Move it to its new date before importing.';
  if (log.hasPlays && !log.isImport) return "This game has plays scored in InningLink, so it can't be imported.";
  if (hasManualResult) return 'This league game has a hand-entered result. Remove it first.';
  return null;
}
