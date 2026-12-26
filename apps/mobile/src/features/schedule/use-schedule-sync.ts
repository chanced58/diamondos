import { useCallback, useRef } from 'react';
import { useFocusEffect } from 'expo-router';
import { getSupabaseClient } from '../../lib/supabase';
import { useSyncContext } from '../../providers/SyncProvider';

/**
 * Keeps the team's games current while the Schedule tab is open. Its games
 * come from the offline mirror, which an idle app refreshes only every 5
 * minutes, so a game added on another device would show on Home (read from the
 * server) long before it showed here.
 *
 * Opening the tab asks for a sync once Realtime is listening, so nothing falls
 * between the two; each later change to the team's games asks for another.
 * Rows only ever arrive through the sync. When Realtime can't connect the tab
 * still syncs once per visit, not on every retry: that would reset the sync's
 * failure backoff.
 */
export function useScheduleSync(teamId: string | null): void {
  const { triggerSync } = useSyncContext();
  const triggerRef = useRef(triggerSync);
  triggerRef.current = triggerSync;

  useFocusEffect(
    useCallback(() => {
      if (!teamId) return;
      const requestSync = () => void triggerRef.current();
      const supabase = getSupabaseClient();
      let left = false;
      let synced = false;
      const channel = supabase
        .channel(`schedule-games-${teamId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'games', filter: `team_id=eq.${teamId}` },
          requestSync,
        )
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
