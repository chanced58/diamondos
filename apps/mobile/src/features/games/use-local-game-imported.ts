import { useEffect, useState } from 'react';
import { Q } from '@nozbe/watermelondb';
import { database } from '../../db';
import type { GameEvent } from '../../db/models/GameEvent';
import { IMPORT_MARKER_TYPES, localLogIsImport } from './local-import';

/**
 * Whether the device's synced copy of a game's log is a GameChanger import,
 * kept current as events sync. False until the import has synced, so the
 * server's refusal still covers a game the device hasn't caught up with.
 */
export function useLocalGameImported(gameId: string): boolean {
  const [imported, setImported] = useState(false);

  useEffect(() => {
    if (!gameId) return undefined;
    const subscription = database
      .get<GameEvent>('game_events')
      .query(Q.where('game_remote_id', gameId), Q.where('event_type', Q.oneOf(IMPORT_MARKER_TYPES)))
      .observe()
      .subscribe((markers) => setImported(localLogIsImport(markers)));
    return () => subscription.unsubscribe();
  }, [gameId]);

  return imported;
}
