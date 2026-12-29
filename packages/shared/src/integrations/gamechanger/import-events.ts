/**
 * Events that record one GameChanger-scored game inside an InningLink game's
 * append-only log: a game start, a summary of the result, one line per player
 * and a game end. They carry totals, not plays, so every reader that replays
 * plays ignores the two imported types.
 */
import { EventType } from '../../types/game-event';
import { filterResetAndReverted } from '../../utils/event-filters';
import type {
  GameChangerBattingLine,
  GameChangerFieldingLine,
  GameChangerGameExport,
  GameChangerPitchingLine,
} from './game-export';

export interface ImportedGameSummaryPayload {
  source: 'gamechanger';
  importId: string;
  fileName: string;
  ourSide: 'home' | 'away';
  ourRuns: number;
  ourHits: number;
  ourErrors: number;
  opponentRuns: number;
  opponentHits: number;
  defensiveOuts: number;
  importedBy: string;
}

export interface ImportedPlayerLinePayload {
  importId: string;
  playerId: string;
  sourceJerseyNumber: string | null;
  sourceName: string;
  batting: GameChangerBattingLine | null;
  pitching: GameChangerPitchingLine | null;
  fielding: GameChangerFieldingLine | null;
}

export interface ImportEventDraft {
  eventType: string;
  inning: number;
  isTopOfInning: boolean;
  payload: Record<string, unknown>;
}

export function importScores(
  summary: Pick<ImportedGameSummaryPayload, 'ourSide' | 'ourRuns' | 'opponentRuns'>,
): { homeScore: number; awayScore: number } {
  return summary.ourSide === 'home'
    ? { homeScore: summary.ourRuns, awayScore: summary.opponentRuns }
    : { homeScore: summary.opponentRuns, awayScore: summary.ourRuns };
}

export function buildGameChangerImportEvents(input: {
  importId: string;
  fileName: string;
  ourSide: 'home' | 'away';
  importedBy: string;
  parsed: GameChangerGameExport;
  playerIdByLine: ReadonlyMap<number, string>;
}): ImportEventDraft[] {
  const { importId, fileName, ourSide, importedBy, parsed, playerIdByLine } = input;
  const { team } = parsed;

  const summary: ImportedGameSummaryPayload = {
    source: 'gamechanger',
    importId,
    fileName,
    ourSide,
    ourRuns: team.runsFor,
    ourHits: team.hitsFor,
    ourErrors: team.errors,
    opponentRuns: team.runsAgainst,
    opponentHits: team.hitsAgainst,
    defensiveOuts: team.defensiveOuts,
    importedBy,
  };

  const playerLines: ImportEventDraft[] = parsed.players.map((player) => {
    const playerId = playerIdByLine.get(player.line);
    if (!playerId) throw new Error(`No player matched for row ${player.line}.`);
    const payload: ImportedPlayerLinePayload = {
      importId,
      playerId,
      sourceJerseyNumber: player.jerseyNumber,
      sourceName: `${player.firstName} ${player.lastName}`.trim(),
      batting: player.batting,
      pitching: player.pitching,
      fielding: player.fielding,
    };
    return {
      eventType: EventType.IMPORTED_PLAYER_LINE,
      inning: 1,
      isTopOfInning: true,
      payload: { ...payload },
    };
  });

  return [
    { eventType: EventType.GAME_START, inning: 1, isTopOfInning: true, payload: { imported: 'gamechanger', importId } },
    { eventType: EventType.IMPORTED_GAME_SUMMARY, inning: 1, isTopOfInning: true, payload: { ...summary } },
    ...playerLines,
    {
      eventType: EventType.GAME_END,
      inning: Math.max(1, Math.ceil(team.defensiveOuts / 3)),
      isTopOfInning: true,
      payload: importScores(summary),
    },
  ];
}

/** The summary of the effective log (after the last game_reset), with when it was written. */
export function importedGameSummary(
  events: Record<string, unknown>[],
): (ImportedGameSummaryPayload & { importedAt: string }) | null {
  const effective = filterResetAndReverted(events);
  for (let i = effective.length - 1; i >= 0; i--) {
    const event = effective[i];
    if (event.event_type !== EventType.IMPORTED_GAME_SUMMARY) continue;
    return {
      ...(event.payload as ImportedGameSummaryPayload),
      importedAt: event.occurred_at as string,
    };
  }
  return null;
}

export function isImportedBook(events: Record<string, unknown>[]): boolean {
  return importedGameSummary(events) !== null;
}
