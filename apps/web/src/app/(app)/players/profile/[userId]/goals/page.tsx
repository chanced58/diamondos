import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { z } from 'zod';
import { createServerClient } from '@/lib/supabase/server';
import { listPersonalGoals } from '@/lib/services/player-development/personal-goals';
import { AccountGoals } from '../../../me/goals/AccountGoals';
import { NotOnPlan } from '../../../me/goals/NotOnPlan';

export const metadata: Metadata = { title: 'Personal goals' };

/** A linked parent's view of their child's personal goals; `listPersonalGoals` decides who gets in. */
export default async function ChildGoalsPage({ params }: { params: { userId: string } }): Promise<JSX.Element> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) redirect('/login');
  if (params.userId === user.id) redirect('/players/me/goals');
  if (!z.string().uuid().safeParse(params.userId).success) notFound();

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await listPersonalGoals(db, user.id, { playerUserId: params.userId });
  if (!result.ok) {
    if (result.code === 'not_found' || result.code === 'invalid') notFound();
    // Past the access check, the only refusal is the plan: none of the child's teams includes goals and notes.
    if (result.code === 'forbidden') return <NotOnPlan />;
    return <p className="text-sm text-red-600">{result.error}</p>;
  }

  // Read only after listPersonalGoals let the viewer in.
  const { data: owner } = await db.from('user_profiles').select('first_name').eq('id', params.userId).maybeSingle();
  const firstName = (owner as { first_name: string | null } | null)?.first_name?.trim() || 'Your player';

  const { goals, teams, canHide } = result.data;
  return (
    <div className="max-w-2xl">
      <h1 className="text-xl font-semibold text-gray-900 mb-1">{`${firstName}'s goals`}</h1>
      <p className="text-sm text-gray-500 mb-1">{`Goals that are ${firstName}'s, apart from any one team's season.`}</p>
      <p className="text-xs mb-4">
        <Link href={`/players/profile/${params.userId}`} className="text-brand-700 hover:underline">
          Recruiting page →
        </Link>
      </p>
      <AccountGoals playerUserId={params.userId} goals={goals} teams={teams} canHide={canHide} />
    </div>
  );
}
