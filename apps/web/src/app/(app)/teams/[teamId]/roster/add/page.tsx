import type { JSX } from 'react';
import { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { AddPlayersClient } from '@/components/roster/AddPlayersClient';
import { getRosterAccess } from '@/lib/roster-access';
import {
  failRead,
  isNewTeam,
  isUuid,
  loadExistingPlayers,
  rosterServiceClient,
  type SearchParams,
} from '@/lib/roster/roster-entry-pages';
import { createServerClient } from '@/lib/supabase/server';
import { saveTeamPlayersAction } from './actions';

export const metadata: Metadata = { title: 'Add Players' };
export const dynamic = 'force-dynamic';

export default async function AddRosterPlayersPage({
  params,
  searchParams,
}: {
  params: { teamId: string };
  searchParams: SearchParams;
}): Promise<JSX.Element> {
  const { teamId } = params;
  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) redirect('/login');
  if (!isUuid(teamId)) notFound();

  const db = rosterServiceClient();
  const access = await getRosterAccess(db, teamId, user.id);
  if (!access.canManage) notFound();

  const { data: team, error } = await db.from('teams').select('name').eq('id', teamId).maybeSingle();
  if (error) failRead('team', `team=${teamId} actor=${user.id}`, error);
  if (!team) notFound();
  const existing = await loadExistingPlayers(db, teamId);

  return (
    <div className="p-8">
      <AddPlayersClient
        key={teamId}
        kind="team"
        teamName={team.name}
        isNewTeam={isNewTeam(searchParams)}
        existing={existing}
        onSave={saveTeamPlayersAction.bind(null, teamId)}
        doneHref={`/teams/${teamId}/roster`}
      />
    </div>
  );
}
