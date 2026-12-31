import type { JSX } from 'react';
import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { getActiveTeam } from '@/lib/active-team';
import { getUserAccess } from '@/lib/user-access';
import { getTeamFeatures } from '@/lib/features/effective-features';
import { Feature } from '@baseball/shared';
import { listChannelCandidates } from '@/lib/services/messaging/channel-members';
import { CreateChannelForm } from './CreateChannelForm';

export const metadata: Metadata = { title: 'New Channel' };

export default async function NewChannelPage(): Promise<JSX.Element | null> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return null;

  const activeTeam = await getActiveTeam(auth, user.id);
  if (!activeTeam) redirect('/messages');

  const { isCoach } = await getUserAccess(activeTeam.id, user.id);

  if (!isCoach) redirect('/messages');

  const features = await getTeamFeatures(activeTeam.id);
  const allowTopic = features.has(Feature.TOPIC_CHANNELS);
  const allowAnnouncement = features.has(Feature.ANNOUNCEMENT_CHANNELS);

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const candidates = await listChannelCandidates(db, user.id, { teamId: activeTeam.id });
  if (!candidates.ok) throw new Error(candidates.error);

  return (
    <div className="flex-1 min-h-0 p-8 max-w-lg overflow-y-auto">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900">New Channel</h1>
        <p className="text-gray-500 text-sm mt-1">
          For the whole team, or only the people you choose.
        </p>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 p-6">
        {allowTopic || allowAnnouncement ? (
          <CreateChannelForm teamId={activeTeam.id} allowTopic={allowTopic} allowAnnouncement={allowAnnouncement} people={candidates.data.people} />
        ) : (
          <p className="text-sm text-gray-600">This team&apos;s plan doesn&apos;t include new channels.</p>
        )}
      </div>
    </div>
  );
}
