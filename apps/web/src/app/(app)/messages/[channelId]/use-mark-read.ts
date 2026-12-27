import { useEffect } from 'react';
import { createBrowserClient } from '@/lib/supabase/client';

/**
 * Reads the channel up to the newest message shown, while the page is looked
 * at, so the phone's badge clears only for what was on screen. Best-effort: a
 * failed call leaves the badge until the next message or visit.
 */
export function useMarkRead(channelId: string, newestMessageId: string | undefined): void {
  useEffect(() => {
    if (!newestMessageId) return;
    let marked = false;
    const mark = () => {
      if (marked || document.visibilityState !== 'visible') return;
      marked = true;
      void createBrowserClient()
        .rpc('mark_channel_read', { p_channel_id: channelId, p_message_id: newestMessageId })
        .then(({ error }) => {
          if (error) console.warn(`Could not mark channel ${channelId} read:`, error);
        });
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [channelId, newestMessageId]);
}
