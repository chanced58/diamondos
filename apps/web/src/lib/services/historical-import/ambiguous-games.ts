/**
 * Game rows with no game id are matched across imports by date and opponent,
 * so a later import of a different game with the same date and opponent (one
 * half of a doubleheader, imported separately) would replace the earlier
 * game's lines. The preview counts those games so the admin can add game ids
 * or undo the earlier import first.
 */

interface GameLine {
  isSeasonSummary: boolean;
  externalGameId: string | null;
  gameDate: string | null;
  opponentLabel: string | null;
}

const opponentKey = (label: string | null) => (label ?? '').trim().toLowerCase();

function idlessGames(lines: readonly GameLine[]): GameLine[] {
  return lines.filter((line) => !line.isSeasonSummary && !line.externalGameId && line.gameDate);
}

/** The dates of this import's game rows with no game id, once each. */
export function idlessGameDates(lines: readonly GameLine[]): string[] {
  return [...new Set(idlessGames(lines).map((line) => line.gameDate as string))];
}

/**
 * How many of this import's games with no game id an earlier import of the
 * season already has (same date, same opponent): each would replace that
 * import's lines for the game.
 */
export function ambiguousGameCount(
  lines: readonly GameLine[],
  earlierRows: ReadonlyArray<{ game_date: string | null; opponent_label: string | null }>,
): number {
  const earlier = new Set(earlierRows.map((row) => `${row.game_date}|${opponentKey(row.opponent_label)}`));
  const games = new Set(idlessGames(lines).map((line) => `${line.gameDate}|${opponentKey(line.opponentLabel)}`));
  return [...games].filter((key) => earlier.has(key)).length;
}
