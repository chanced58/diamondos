import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { getActiveTeam } from '@/lib/active-team';
import { GoalsAndNotes } from '@/components/player-development/GoalsAndNotes';
import { loadPlayerDevelopment } from '@/lib/services/player-development/load-development';
import { loadGoalsChoices } from '@/lib/player-development/goals-choices';
import { goalsLanding } from '@/lib/player-development/goals-landing';
import { isUuid } from '@/lib/workspace/workspace-cookie';

export const metadata: Metadata = { title: 'Goals & notes' };
export const dynamic = 'force-dynamic';

/**
 * One player's goals and notes, on the team `?teamId=` names (the roster
 * player page links with it, since a league admin opening another team's
 * roster keeps their own active team), else the active team. Who may read and
 * write what is decided by `loadPlayerDevelopment`; a refusal answers 404, so
 * a player id doesn't reveal whether that player exists.
 */
export default async function PlayerGoalsPage({
  params,
  searchParams,
}: {
  params: { playerId: string };
  searchParams: { teamId?: string };
}): Promise<JSX.Element> {
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) redirect('/login');

  const activeTeam = await getActiveTeam(createServerClient(), user.id);
  const teamId = isUuid(searchParams.teamId) ? searchParams.teamId : activeTeam?.id;
  if (!teamId) notFound();
  const onActiveTeam = teamId === activeTeam?.id;

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const [development, choices, teamName] = await Promise.all([
    loadPlayerDevelopment(db, user.id, { teamId, playerId: params.playerId }),
    onActiveTeam ? loadGoalsChoices(db, user.id, teamId) : Promise.resolve(null),
    onActiveTeam ? Promise.resolve(activeTeam?.name ?? null) : readTeamName(db, teamId),
  ]);
  if (!development.ok) {
    if (development.code === 'not_found' || development.code === 'forbidden' || development.code === 'invalid') notFound();
    return <p className="p-8 text-sm text-red-600">{development.error}</p>;
  }

  const { player } = development.data;
  // The list at /goals is the active team's, so it is offered only on that team.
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
      <p className="text-sm text-gray-500 mb-5">
        Goals &amp; notes{teamName ? ` · ${teamName}` : ''}
      </p>
      <GoalsAndNotes initial={development.data} teamId={teamId} playerId={params.playerId} />
    </div>
  );
}

/** The team's name for the heading; null when the read fails, since the page works without it. */
async function readTeamName(db: SupabaseClient, teamId: string): Promise<string | null> {
  const { data, error } = await db.from('teams').select('name').eq('id', teamId).maybeSingle();
  if (error) console.error(`[goals] team name read failed team=${teamId}:`, error.message);
  return (data?.name as string | undefined) ?? null;
}
