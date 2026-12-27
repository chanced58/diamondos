import type { SupabaseClient } from '@supabase/supabase-js';

export type MessageRow = {
  id: string;
  body: string;
  sender_id: string;
  created_at: string;
  edited_at: string | null;
  is_pinned: boolean;
  user_profiles: { first_name: string; last_name: string } | null;
};

const PAGE_SIZE = 50;

/** The channel's newest messages with their senders' names, oldest first. */
export async function loadLatestMessages(db: SupabaseClient, channelId: string): Promise<MessageRow[]> {
  const { data, error } = await db
    .from('messages')
    .select('id, body, sender_id, created_at, edited_at, is_pinned, user_profiles(first_name, last_name)')
    .eq('channel_id', channelId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(PAGE_SIZE);
  if (error) throw error;

  return (data ?? [])
    .map((m): MessageRow => ({
      ...m,
      // Many-to-one, so an object at runtime; PostgREST's inferred type says array.
      user_profiles: Array.isArray(m.user_profiles) ? (m.user_profiles[0] ?? null) : (m.user_profiles ?? null),
    }))
    .reverse();
}
