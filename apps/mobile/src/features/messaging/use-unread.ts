import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Q } from '@nozbe/watermelondb';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { database } from '../../db';
import type { Channel } from '../../db/models/Channel';
import { getSupabaseClient } from '../../lib/supabase';
import { useAuth } from '../../providers/AuthProvider';
import { useRole } from '../../providers/RoleProvider';
import { useSyncContext } from '../../providers/SyncProvider';
import { getOpenChannel, setOpenChannel, subscribeOpenChannel } from './open-channel';
import { summarizeUnread, type UnreadRow, type UnreadSummary } from './unread';

/**
 * Unread messages come from the server's read times, not the offline mirror, so
 * reading a channel on the web clears the phone too. Nothing polls: Realtime,
 * returning to the app and reading a channel each ask for a fresh count.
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

/** Best-effort: a failure leaves the badge until the next message or visit. */
async function markChannelRead(channelId: string, messageId: string): Promise<void> {
  const { error } = await getSupabaseClient().rpc('mark_channel_read', { p_channel_id: channelId, p_message_id: messageId });
  if (error) console.warn(`Could not mark channel ${channelId} read:`, error);
}

/** What is unread, apart from the conversation on screen. */
export function useUnread(): UnreadSummary {
  const { user } = useAuth();
  const { memberships } = useRole();
  const openChannelId = useSyncExternalStore(subscribeOpenChannel, getOpenChannel);
  const { data } = useQuery({
    queryKey: [...unreadQueryKey, user?.id],
    queryFn: fetchUnread,
    enabled: Boolean(user),
  });
  return useMemo(
    () => summarizeUnread((data ?? []).filter((row) => row.channelId !== openChannelId), memberships),
    [data, memberships, openChannelId],
  );
}

/**
 * The channel list comes from the offline mirror, so a conversation someone
 * just started would be counted with nothing to open until the next sync.
 * Asks for one, once per channel: it may be slow to arrive, or never.
 */
function useSyncMissingChannels(): void {
  const { channelIds } = useUnread();
  const { triggerSync } = useSyncContext();
  const triggerRef = useRef(triggerSync);
  triggerRef.current = triggerSync;
  const checkedRef = useRef(new Set<string>());

  useEffect(() => {
    const unchecked = [...channelIds].filter((id) => !checkedRef.current.has(id));
    if (unchecked.length === 0) return;
    unchecked.forEach((id) => checkedRef.current.add(id));
    void database
      .get<Channel>('channels')
      .query(Q.where('remote_id', Q.oneOf(unchecked)))
      .fetch()
      .then((channels) => {
        const onPhone = new Set(channels.map((channel) => channel.remoteId));
        if (unchecked.some((id) => !onPhone.has(id))) return triggerRef.current();
      })
      .catch((error) => console.warn('Could not check for channels missing from the phone:', error));
  }, [channelIds]);
}

/** Keeps the counts current while the app is open. Mounted once, by the tab layout. */
export function useUnreadRealtime(): void {
  const { user } = useAuth();
  const userId = user?.id;
  const queryClient = useQueryClient();
  useSyncMissingChannels();

  useEffect(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const scheduleRefresh = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        void queryClient.invalidateQueries({ queryKey: unreadQueryKey });
      }, REFRESH_DELAY_MS);
    };

    const supabase = getSupabaseClient();
    const channel = supabase
      .channel(`unread-${userId}`)
      // RLS limits this to the user's channels. A deleted message is an update.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, scheduleRefresh)
      // A channel read, here or on another device.
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'channel_members', filter: `user_id=eq.${userId}` },
        scheduleRefresh,
      )
      .subscribe((status) => {
        // Also a reconnect, which may have missed messages.
        if (status === 'SUBSCRIBED') scheduleRefresh();
      });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') scheduleRefresh();
    });

    return () => {
      clearTimeout(timer);
      appState.remove();
      void supabase.removeChannel(channel);
    };
  }, [queryClient, userId]);
}

/**
 * For the open conversation: keeps it out of the badges, and marks it read up
 * to the newest message it shows, on opening and as more arrive. Only while
 * the app is in front, so what comes in behind it waits to be seen.
 */
export function useChannelOpen(channelId: string, newestMessageId: string | undefined): void {
  const queryClient = useQueryClient();

  useFocusEffect(
    useCallback(() => {
      if (!channelId) return;
      setOpenChannel(channelId);
      return () => {
        // Another conversation may have opened before this one was left.
        if (getOpenChannel() === channelId) setOpenChannel(null);
      };
    }, [channelId]),
  );

  useFocusEffect(
    useCallback(() => {
      if (!channelId || !newestMessageId) return;
      let marked = false;
      const mark = () => {
        if (marked || AppState.currentState !== 'active') return;
        marked = true;
        void markChannelRead(channelId, newestMessageId).then(() =>
          queryClient.invalidateQueries({ queryKey: unreadQueryKey }),
        );
      };
      mark();
      const appState = AppState.addEventListener('change', mark);
      return () => appState.remove();
    }, [channelId, newestMessageId, queryClient]),
  );
}
