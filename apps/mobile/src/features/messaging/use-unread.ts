import { useCallback, useEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getSupabaseClient } from '../../lib/supabase';
import { useAuth } from '../../providers/AuthProvider';
import { useRole } from '../../providers/RoleProvider';
import { getOpenChannel, setOpenChannel } from './open-channel';
import { summarizeUnread, type UnreadRow, type UnreadSummary } from './unread';

/**
 * Unread messages come from the server's read times, not the offline mirror, so
 * reading a channel on the web clears the phone too. Nothing polls: Realtime,
 * returning to the app and opening a channel each ask for a fresh count.
 */

/** A burst of messages asks for one count. */
const REFRESH_DELAY_MS = 1_000;

const unreadQueryKey = ['unread-channels'] as const;

async function fetchUnread(): Promise<UnreadRow[]> {
  const { data, error } = await getSupabaseClient().rpc('unread_channel_counts');
  if (error) {
    console.warn('Could not load unread message counts:', error);
    throw error;
  }
  return (data ?? []).map((row) => ({
    channelId: row.channel_id,
    teamId: row.team_id,
    channelType: row.channel_type,
    unread: row.unread,
  }));
}

/** Best-effort: a channel left unread keeps its badge until it is opened again. */
async function markChannelRead(channelId: string): Promise<void> {
  const { error } = await getSupabaseClient().rpc('mark_channel_read', { p_channel_id: channelId });
  if (error) console.warn(`Could not mark channel ${channelId} read:`, error);
}

export function useUnread(): UnreadSummary {
  const { user } = useAuth();
  const { memberships } = useRole();
  const { data } = useQuery({
    queryKey: [...unreadQueryKey, user?.id],
    queryFn: fetchUnread,
    enabled: Boolean(user),
  });
  return useMemo(() => summarizeUnread(data ?? [], memberships), [data, memberships]);
}

/** Keeps the counts current while the app is open. Mounted once, by the tab layout. */
export function useUnreadRealtime(): void {
  const { user } = useAuth();
  const userId = user?.id;
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let markOpenChannel = false;

    const refresh = async () => {
      timer = undefined;
      const channelId = markOpenChannel ? getOpenChannel() : null;
      markOpenChannel = false;
      if (channelId) await markChannelRead(channelId);
      await queryClient.invalidateQueries({ queryKey: unreadQueryKey });
    };
    const scheduleRefresh = () => {
      timer ??= setTimeout(() => void refresh(), REFRESH_DELAY_MS);
    };
    // Whatever arrived in the conversation on screen has been seen.
    const onNewMessages = () => {
      markOpenChannel = true;
      scheduleRefresh();
    };

    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`unread-${userId}`)
      // RLS limits this to the user's channels. A deleted message is an update.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, onNewMessages)
      // A channel read on another device. Only counts: marking would change the row again.
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'channel_members', filter: `user_id=eq.${userId}` },
        scheduleRefresh,
      )
      .subscribe((status) => {
        // Also a reconnect, which may have missed messages.
        if (status === 'SUBSCRIBED') onNewMessages();
      });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') onNewMessages();
    });

    return () => {
      clearTimeout(timer);
      appState.remove();
      void supabase.removeChannel(channel);
    };
  }, [queryClient, userId]);
}

/** Marks a channel read when its conversation opens, and as the one on screen until it is left. */
export function useChannelOpen(channelId: string): void {
  const queryClient = useQueryClient();

  useFocusEffect(
    useCallback(() => {
      if (!channelId) return;
      setOpenChannel(channelId);
      void markChannelRead(channelId).then(() => queryClient.invalidateQueries({ queryKey: unreadQueryKey }));
      return () => {
        // Another conversation may have opened before this one was left.
        if (getOpenChannel() === channelId) setOpenChannel(null);
      };
    }, [channelId, queryClient]),
  );
}
