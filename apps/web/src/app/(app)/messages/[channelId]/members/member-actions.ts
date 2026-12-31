'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import type { UpdateChannelInput } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { addChannelMembers, removeChannelMember, updateChannel } from '@/lib/services/messaging/channel-members';
import type { ServiceResult } from '@/lib/services/result';

/** Thin wrappers over `channel-members`, shared with the mobile routes. Each returns null, or the message to show. */
async function run(change: (db: SupabaseClient, userId: string) => Promise<ServiceResult<unknown>>): Promise<string | null> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) return 'Not authenticated.';

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await change(db, user.id);
  // Refused or not, show the channel as it is now.
  revalidatePath('/messages', 'layout');
  return result.ok ? null : result.error;
}

export async function addChannelMembersAction(channelId: string, userIds: string[]): Promise<string | null> {
  return run((db, userId) => addChannelMembers(db, userId, { channelId, userIds }));
}

export async function removeChannelMemberAction(channelId: string, memberId: string): Promise<string | null> {
  return run((db, userId) => removeChannelMember(db, userId, { channelId, userId: memberId }));
}

export async function updateChannelAction(channelId: string, changes: Omit<UpdateChannelInput, 'channelId'>): Promise<string | null> {
  return run((db, userId) => updateChannel(db, userId, { ...changes, channelId }));
}
