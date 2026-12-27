import type { JSX } from 'react';
import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@/lib/supabase/server';
import { getUserAccess } from '@/lib/user-access';
import { getTeamFeatures } from '@/lib/features/effective-features';
import { Feature } from '@baseball/shared';
import { loadLatestMessages } from './load-latest-messages';
import { MessageThread } from './MessageThread';
import { DeleteChannelButton } from './DeleteChannelButton';

export const metadata: Metadata = { title: 'Channel' };

const CHANNEL_TYPE_ICONS: Record<string, string> = {
  announcement: '📢',
  topic: '#',
  direct: '💬',
};

export default async function ChannelPage({
  params,
}: {
  params: { channelId: string };
}): Promise<JSX.Element | null> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return null;

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Verify user is a member of this channel
  const { data: myMembership } = await db
    .from('channel_members')
    .select('can_post')
    .eq('channel_id', params.channelId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (!myMembership) redirect('/messages');

  // Fetch channel info + all member profiles (for Realtime sender lookup)
  const { data: channel } = await db
    .from('channels')
    .select(`
      id, name, channel_type, description, team_id,
      channel_members(user_id, user_profiles(first_name, last_name))
    `)
    .eq('id', params.channelId)
    .single();

  if (!channel) redirect('/messages');

  // The announcement channel stays (with its history) for an upgrade, but a
  // team without announcements doesn't open it, as the sidebar doesn't list it.
  if (channel.channel_type === 'announcement' && !(await getTeamFeatures(channel.team_id)).has(Feature.ANNOUNCEMENT_CHANNELS)) {
    redirect('/messages');
  }

  const { isCoach } = await getUserAccess(channel.team_id, user.id);

  // The thread marks these read once they are on screen (useMarkRead).
  const messages = await loadLatestMessages(db, params.channelId);

  // Build member profiles map for Realtime incoming messages
  const memberProfiles: Record<string, { first_name: string; last_name: string }> = {};
  for (const m of channel.channel_members) {
    const profile = m.user_profiles as unknown as { first_name: string; last_name: string } | null;
    if (profile) {
      memberProfiles[m.user_id] = profile;
    }
  }

  // Fetch team member roles for role badges
  const memberRoles: Record<string, string> = {};
  if (channel.team_id) {
    const { data: teamMembers } = await db
      .from('team_members')
      .select('user_id, role')
      .eq('team_id', channel.team_id)
      .eq('is_active', true);
    for (const tm of teamMembers ?? []) {
      memberRoles[tm.user_id] = tm.role;
    }
  }

  // Compute channel display name (DMs use the other participant's name)
  let displayName = channel.name ?? 'Conversation';
  if (channel.channel_type === 'direct') {
    const other = channel.channel_members.find(
      (m) => m.user_id !== user.id,
    );
    const otherProfile = other?.user_profiles as unknown as { first_name: string; last_name: string } | null;
    if (otherProfile) {
      displayName = `${otherProfile.first_name} ${otherProfile.last_name}`;
    }
  }

  const icon = CHANNEL_TYPE_ICONS[channel.channel_type] ?? '#';
  const canDeleteChannel = isCoach && channel.channel_type !== 'direct';

  return (
    <div className="flex flex-col h-full">
      {/* ── Channel header ───────────────────────────────────────────── */}
      <div className="shrink-0 border-b border-gray-200 bg-white px-6 py-4 flex items-center gap-3">
        <span className="text-gray-400 font-mono">{icon}</span>
        <div className="flex-1 min-w-0">
          <h1 className="text-base font-semibold text-gray-900">{displayName}</h1>
          {channel.description && (
            <p className="text-xs text-gray-400">{channel.description}</p>
          )}
        </div>
        {canDeleteChannel && (
          <DeleteChannelButton channelId={params.channelId} channelName={displayName} />
        )}
      </div>

      {/* ── Message thread (real-time) ───────────────────────────────── */}
      <MessageThread
        channelId={params.channelId}
        channelType={channel.channel_type}
        initialMessages={messages}
        canPost={myMembership.can_post}
        currentUserId={user.id}
        memberProfiles={memberProfiles}
        memberRoles={memberRoles}
        isCoach={isCoach}
      />
    </div>
  );
}
