import type { JSX } from 'react';
import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { loadRecruitingProfileForEditor } from '@/lib/player-profile-load';
import { CreateProfileForm } from './CreateProfileForm';
import { RecruitingProfileView } from './RecruitingProfileView';
import { normalizePlayerHandle } from '@/lib/player-handle';

export const metadata: Metadata = { title: 'My Profile' };

export default async function PlayerMePage(): Promise<JSX.Element> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) redirect('/login');

  // Service role, shared with the parent page (`loadRecruitingProfileForEditor`): every read is the
  // signed-in user's own profile, highlights and photos.
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const data = await loadRecruitingProfileForEditor(db, user.id);
  const { profile, proStatus } = data;

  // No profile yet: a Player Pro user (covered by their team's plan) creates
  // one here; a self-signup player's is still being provisioned.
  if (!profile) {
    if (proStatus.isPro) {
      const suggestedHandle = normalizePlayerHandle(`${data.firstName}${data.lastName}`).slice(0, 32);
      return (
        <CreateProfileForm
          suggestedHandle={suggestedHandle}
          includedWith={proStatus.source === 'roster' ? proStatus.sourceName : null}
        />
      );
    }
    return <OnboardingPrompt email={user.email ?? ''} />;
  }

  return (
    <RecruitingProfileView
      data={{ ...data, profile }}
      db={db}
      title="Your recruiting profile"
      subtitle="Everything a college coach needs — measurables, stats, video, all in one link."
      careerNote="Aggregated across every team you're on. Stats automatically appear when coaches score games."
    />
  );
}

function OnboardingPrompt({ email }: { email: string }): JSX.Element {
  return (
    <div className="p-8 max-w-xl mx-auto">
      <div className="bg-white border border-gray-200 rounded-xl p-8 text-center">
        <h1 className="text-xl font-bold text-gray-900 mb-2">Finishing up your profile…</h1>
        <p className="text-sm text-gray-500 mb-4">
          We couldn&apos;t find a player profile for <strong>{email}</strong>. If you just signed up, please
          refresh this page — provisioning can take a moment after first login.
        </p>
        <a href="/players/me" className="text-sm text-brand-700 hover:underline">
          Refresh
        </a>
      </div>
    </div>
  );
}
