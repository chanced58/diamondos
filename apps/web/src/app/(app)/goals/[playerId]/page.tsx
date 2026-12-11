import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@/lib/supabase/server';
import { getActiveTeam } from '@/lib/active-team';
import { GoalsAndNotes } from '@/components/player-development/GoalsAndNotes';
import { loadPlayerDevelopment } from '@/lib/services/player-development/load-development';
import { loadGoalsChoices } from '@/lib/player-development/goals-choices';
import { goalsLanding } from '@/lib/player-development/goals-landing';

export const metadata: Metadata = { title: 'Goals & notes' };
export const dynamic = 'force-dynamic';

/**
 * One player's goals and notes on the active team. Who may read and write what
 * is decided by `loadPlayerDevelopment`; a refusal answers 404, so a player id
 * doesn't reveal whether that player exists.
 */
export default async function PlayerGoalsPage({ params }: { params: { playerId: string } }): Promise<JSX.Element> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) redirect('/login');

  const activeTeam = await getActiveTeam(createServerClient(), user.id);
  if (!activeTeam) notFound();

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const [development, choices] = await Promise.all([
    loadPlayerDevelopment(db, user.id, { teamId: activeTeam.id, playerId: params.playerId }),
    loadGoalsChoices(db, user.id, activeTeam.id),
  ]);
  if (!development.ok) {
    if (development.code === 'not_found' || development.code === 'forbidden' || development.code === 'invalid') notFound();
    return <p className="p-8 text-sm text-red-600">{development.error}</p>;
  }

  const { player } = development.data;
  const showAllPlayers = choices !== null && goalsLanding(choices.choices, choices.seesEveryPlayer).kind === 'pick';

  return (
    <div className="p-8 max-w-4xl">
      {showAllPlayers && (
        <Link href="/goals" className="text-sm text-brand-700 hover:underline">
          ← All players
        </Link>
      )}
      <h1 className="text-xl font-semibold text-gray-900 mt-2 mb-1">
        {player.firstName} {player.lastName}
      </h1>
      <p className="text-sm text-gray-500 mb-5">Goals &amp; notes · {activeTeam.name}</p>
      <GoalsAndNotes initial={development.data} teamId={activeTeam.id} playerId={params.playerId} />
    </div>
  );
}
