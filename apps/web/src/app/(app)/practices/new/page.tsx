import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { createServerClient } from '@/lib/supabase/server';
import { getActiveTeam } from '@/lib/active-team';
import { getUserAccess } from '@/lib/user-access';
import { getTeamFeatures } from '@/lib/features/effective-features';
import { Feature } from '@baseball/shared';
import { CreatePracticeForm } from './CreatePracticeForm';

export const metadata: Metadata = { title: 'Log Practice' };

export default async function NewPracticePage(): Promise<JSX.Element | null> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return null;

  const activeTeam = await getActiveTeam(auth, user.id);

  if (!activeTeam) {
    return (
      <div className="p-8">
        <p className="text-gray-500">No team found. <Link href="/admin/create-team" className="text-brand-700 hover:underline">Create a team</Link> first.</p>
      </div>
    );
  }

  // Verify coach role
  const [{ isCoach }, teamFeatures] = await Promise.all([getUserAccess(activeTeam.id, user.id), getTeamFeatures(activeTeam.id)]);
  const canUseAiPractice = teamFeatures.has(Feature.PRACTICE_PLANNING) && teamFeatures.has(Feature.AI_PRACTICE);

  if (!isCoach) {
    return (
      <div className="p-8">
        <p className="text-gray-500">Only coaches can log practices.</p>
      </div>
    );
  }

  return (
    <div className="p-8 max-w-lg">
      <div className="mb-6">
        <Link href="/practices" className="text-sm text-brand-700 hover:underline">
          ← Back to practices
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 mt-2">Log a Practice</h1>
        <p className="text-gray-500 text-sm">{activeTeam.name}</p>
      </div>
      {canUseAiPractice && (
        <div className="mb-5">
          <Link
            href="/practices/new/ai"
            className="inline-flex items-center gap-2 text-sm font-medium text-brand-700 bg-brand-50 border border-brand-200 rounded-lg px-3 py-2 hover:bg-brand-100"
          >
            Generate with AI instead
          </Link>
        </div>
      )}
      <CreatePracticeForm teamId={activeTeam.id} />
    </div>
  );
}
