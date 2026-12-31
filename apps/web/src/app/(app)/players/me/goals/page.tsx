import type { JSX } from 'react';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { listPersonalGoals } from '@/lib/services/player-development/personal-goals';
import { AccountGoals } from './AccountGoals';
import { NotOnPlan } from './NotOnPlan';

export const metadata: Metadata = { title: 'My Goals' };

export default async function MyGoalsPage(): Promise<JSX.Element> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const result = await listPersonalGoals(db, user.id, { playerUserId: user.id });
  if (!result.ok) {
    if (result.code === 'not_found') notFound();
    // The only refusal for the login itself: none of their teams' plans includes goals and notes.
    if (result.code === 'forbidden') return <NotOnPlan />;
    return <p className="text-sm text-red-600">{result.error}</p>;
  }

  const { goals, teams, canHide } = result.data;
  return (
    <div className="max-w-2xl">
      <h1 className="text-xl font-semibold text-gray-900 mb-1">My goals</h1>
      <p className="text-sm text-gray-500 mb-4">Goals that are yours, apart from any one team&apos;s season.</p>
      <AccountGoals playerUserId={user.id} goals={goals} teams={teams} canHide={canHide} />
    </div>
  );
}
