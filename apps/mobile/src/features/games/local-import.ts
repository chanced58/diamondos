import { isImportedBook } from '@baseball/shared';

/** The fields of a synced `game_events` row the import check reads. */
export interface LocalImportMarker {
  gameRemoteId: string;
  eventType: string;
  sequenceNumber: number;
  payload: unknown;
  occurredAt: number;
}

/** The event types `localLogIsImport` needs: a query can read just these. */
export const IMPORT_MARKER_TYPES = ['game_reset', 'imported_game_summary'];

/**
 * Whether a game's effective log (after its last game_reset) is a GameChanger
 * import, from its synced resets and import summaries: `isImportedBook`, the
 * rule the web services and the database apply.
 */
export function localLogIsImport(markers: LocalImportMarker[]): boolean {
  const rows = [...markers]
    .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
    .map((e) => ({
      game_id: e.gameRemoteId,
      event_type: e.eventType,
      sequence_number: e.sequenceNumber,
      payload: e.payload,
      occurred_at: new Date(e.occurredAt).toISOString(),
    }));
  return isImportedBook(rows);
}
