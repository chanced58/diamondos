import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { z } from 'zod';
import { createServerClient } from '@/lib/supabase/server';
import { canEditRecruitingProfile } from '@/lib/player-profile-access';
import { loadRecruitingProfileForEditor } from '@/lib/player-profile-load';
import { normalizePlayerHandle } from '@/lib/player-handle';
import { personalGoalsPlanRefusal } from '@/lib/services/player-development/authorize';
import { CreateProfileForm } from '../../me/CreateProfileForm';
import { RecruitingProfileView } from '../../me/RecruitingProfileView';

export const metadata: Metadata = { title: 'Recruiting profile' };

/**
 * A linked parent's editor for their child's recruiting page: the same editor as /players/me, acting on
 * the child's login. 404 unless the viewer may edit it (`canEditRecruitingProfile`).
 */
export default async function ChildRecruitingProfilePage({
  params,
}: {
  params: { userId: string };
}): Promise<JSX.Element> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) redirect('/login');
  if (params.userId === user.id) redirect('/players/me');
  if (!z.string().uuid().safeParse(params.userId).success) notFound();

  // Every read below uses the service role (the owner-only RLS would hide the child's rows from a
  // parent), so this check is the only gate.
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  if (!(await canEditRecruitingProfile(db, user.id, params.userId))) notFound();

  const data = await loadRecruitingProfileForEditor(db, params.userId);
  const { profile, proStatus } = data;
  const firstName = data.firstName || 'Your player';
  // Personal goals need goals and notes on one of the child's team plans; the link is left out otherwise.
  // A failed check keeps the link: the goals page answers for itself.
  const goalsAllowed = (await personalGoalsPlanRefusal(db, params.userId).catch((err: unknown) => {
    console.error(`[child-profile] goals plan check failed owner=${params.userId} viewer=${user.id}:`, err);
    return null;
  })) === null;
  const goalsLink = goalsAllowed ? (
    <p className="text-xs mt-2">
      <Link href={`/players/profile/${params.userId}/goals`} className="text-brand-700 hover:underline">
        Personal goals →
      </Link>
    </p>
  ) : null;

  if (!profile) {
    if (proStatus.isPro) {
      const suggestedHandle = normalizePlayerHandle(`${data.firstName}${data.lastName}`).slice(0, 32);
      return (
        <CreateProfileForm
          suggestedHandle={suggestedHandle}
          includedWith={proStatus.source === 'roster' ? proStatus.sourceName : null}
          ownerUserId={params.userId}
        />
      );
    }
    return (
      <div className="p-8 max-w-xl mx-auto">
        <div className="bg-white border border-gray-200 rounded-xl p-8 text-center">
          <h1 className="text-xl font-bold text-gray-900 mb-2">No recruiting profile yet</h1>
          <p className="text-sm text-gray-500">
            {`${firstName} doesn't have a recruiting profile. Recruiting profiles come with Player Pro.`}
          </p>
          {goalsLink}
        </div>
      </div>
    );
  }

  return (
    <RecruitingProfileView
      data={{ ...data, profile }}
      db={db}
      ownerUserId={params.userId}
      title={`${firstName}'s recruiting profile`}
      subtitle="Everything a college coach needs — measurables, stats, video, all in one link."
      careerNote={`Aggregated across every team ${firstName} is on. Stats automatically appear when coaches score games.`}
      links={goalsLink}
    />
  );
}
