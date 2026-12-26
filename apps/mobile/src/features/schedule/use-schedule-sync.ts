import { useCallback, useRef } from 'react';
import { useFocusEffect } from 'expo-router';
import { Q } from '@nozbe/watermelondb';
import { database, type Game } from '../../db';
import { getSupabaseClient } from '../../lib/supabase';
import { useSyncContext } from '../../providers/SyncProvider';
import { mapGame, requestDeletionCheck } from '../../sync/sync-engine';

/** What the Schedule tab shows of a game; an update to nothing else needs no sync. */
const SHOWN_COLUMNS = [
  'opponent_name', 'scheduled_at', 'time_zone', 'status', 'tournament_id', 'location_type', 'neutral_home_team',
  'venue_name', 'home_score', 'away_score', 'current_inning',
] as const;

type GameColumns = Record<string, unknown>;

const shownVersion = (columns: GameColumns) => JSON.stringify(SHOWN_COLUMNS.map((column) => columns[column] ?? null));

/** The phone's copy of one of the team's games, as stored. */
async function localGame(teamId: string, gameId: string): Promise<GameColumns | null> {
  const [game] = await database
    .get<Game>('games')
    .query(Q.where('remote_id', gameId), Q.where('team_id', teamId))
    .fetch();
  return game ? (game._raw as unknown as GameColumns) : null;
}

/**
 * Keeps the team's games current while the Schedule tab is open. Its games
 * come from the offline mirror, which an idle app refreshes only every 5
 * minutes, so a game added on another device would show on Home (read from the
 * server) long before it showed here.
 *
 * Opening the tab asks for a sync once Realtime is listening, so nothing falls
 * between the two; each later change to what the tab shows asks for another.
 * Rows only ever arrive through the sync. When Realtime can't connect the tab
 * still syncs once per visit, not on every retry: that would reset the sync's
 * failure backoff.
 *
 * A sync can itself update a game (pushing a lineup touches its row), so an
 * update is ignored when the phone, or the last event for that game, already
 * has the same shown values. Otherwise a sync that updates a game and then
 * fails would start itself again at once, forever.
 */
export function useScheduleSync(teamId: string | null): void {
  const { triggerSync } = useSyncContext();
  const triggerRef = useRef(triggerSync);
  triggerRef.current = triggerSync;

  useFocusEffect(
    useCallback(() => {
      if (!teamId) return;
      const supabase = getSupabaseClient();
      const seenVersions = new Map<string, string>();
      let left = false;
      let synced = false;
      const requestSync = () => {
        if (!left) void triggerRef.current();
      };

      const onUpdated = async (row: GameColumns) => {
        const gameId = String(row.id);
        const version = shownVersion(mapGame(row, new Map()));
        if (seenVersions.get(gameId) === version) return;
        seenVersions.set(gameId, version);
        const local = await localGame(teamId, gameId);
        if (local && shownVersion(local) === version) return;
        requestSync();
      };
      // Only the id arrives, for any team's game, so the phone says whose it was.
      const onDeleted = async (gameId: unknown) => {
        if (typeof gameId !== 'string' || !(await localGame(teamId, gameId))) return;
        requestDeletionCheck();
        requestSync();
      };
      const warn = (error: unknown) => console.warn('Could not check a changed game against the phone:', error);

      const table = { schema: 'public', table: 'games' } as const;
      const filter = `team_id=eq.${teamId}`;
      const channel = supabase
        .channel(`schedule-games-${teamId}`)
        .on('postgres_changes', { event: 'INSERT', ...table, filter }, requestSync)
        .on('postgres_changes', { event: 'UPDATE', ...table, filter }, (change) => void onUpdated(change.new).catch(warn))
        // A filter on anything but the primary key never matches a delete.
        .on('postgres_changes', { event: 'DELETE', ...table }, (change) => void onDeleted(change.old.id).catch(warn))
        .subscribe((status) => {
          if (left || status === 'CLOSED') return;
          // A reconnect may have missed changes, so it always syncs.
          if (synced && status !== 'SUBSCRIBED') return;
          synced = true;
          requestSync();
        });
      return () => {
        left = true;
        void supabase.removeChannel(channel);
      };
    }, [teamId]),
  );
}
