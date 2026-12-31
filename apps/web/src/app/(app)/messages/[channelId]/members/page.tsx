import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { loadChannelMembers } from '@/lib/services/messaging/channel-members';
import { ChannelMembersClient } from './ChannelMembersClient';

export const metadata: Metadata = { title: 'Channel members' };

export default async function ChannelMembersPage({ params }: { params: { channelId: string } }): Promise<JSX.Element | null> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) return null;

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await loadChannelMembers(db, user.id, { channelId: params.channelId });
  if (!result.ok) {
    if (result.code === 'failed') throw new Error(result.error);
    // Not theirs to manage: back to the channel, which sends away anyone not in it.
    redirect(`/messages/${params.channelId}`);
  }

  return (
    <div className="flex-1 min-h-0 p-8 max-w-2xl overflow-y-auto">
      <Link href={`/messages/${params.channelId}`} className="text-sm text-brand-700 hover:underline">← {result.data.name}</Link>
      <h1 className="text-2xl font-bold text-gray-900 mt-2 mb-6">Members</h1>
      <ChannelMembersClient data={result.data} />
    </div>
  );
}
