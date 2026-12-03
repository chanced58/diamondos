import type { JSX } from 'react';
import { Metadata } from 'next';
import { AddPlayersClient } from '@/components/roster/AddPlayersClient';
import { isNewTeam, loadExistingPlayers, requireLeagueTeam, type SearchParams } from '@/lib/roster/roster-entry-pages';
import { saveLeagueTeamPlayersAction } from './actions';

export const metadata: Metadata = { title: 'Add Players' };
export const dynamic = 'force-dynamic';

export default async function AddLeagueTeamPlayersPage({
  params,
  searchParams,
}: {
  params: { teamId: string };
  searchParams: SearchParams;
}): Promise<JSX.Element> {
  const { teamId } = params;
  const { db, teamName, rosterHref, leagueAdminHref } = await requireLeagueTeam(teamId, searchParams);
  const existing = await loadExistingPlayers(db, teamId);
  const isNew = isNewTeam(searchParams);

  return (
    <div className="p-8">
      <AddPlayersClient
        key={teamId}
        kind="team"
        teamName={teamName}
        isNewTeam={isNew}
        existing={existing}
        onSave={saveLeagueTeamPlayersAction.bind(null, teamId)}
        doneHref={isNew ? leagueAdminHref : rosterHref}
      />
    </div>
  );
}
