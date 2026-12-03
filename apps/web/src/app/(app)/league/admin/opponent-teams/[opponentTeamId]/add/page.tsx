import type { JSX } from 'react';
import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AddPlayersClient } from '@/components/roster/AddPlayersClient';
import {
  canAddOpponentPlayers,
  failRead,
  isNewTeam,
  isUuid,
  requireAdminLeague,
  type SearchParams,
} from '@/lib/roster/roster-entry-pages';
import { saveOpponentPlayersAction } from './actions';

export const metadata: Metadata = { title: 'Add Players' };
export const dynamic = 'force-dynamic';

export default async function AddOpponentPlayersPage({
  params,
  searchParams,
}: {
  params: { opponentTeamId: string };
  searchParams: SearchParams;
}): Promise<JSX.Element> {
  const { opponentTeamId } = params;
  const { db, league, leagueAdminHref } = await requireAdminLeague(searchParams);
  if (!isUuid(opponentTeamId)) redirect(leagueAdminHref);

  const ids = `league=${league.id} opponentTeam=${opponentTeamId}`;
  const { data: team, error: teamError } = await db
    .from('opponent_teams')
    .select('name, league_id, team_id, linked_team_id, is_historical')
    .eq('id', opponentTeamId)
    .maybeSingle();
  if (teamError) failRead('opponent team', ids, teamError);
  if (!team || team.league_id !== league.id || !canAddOpponentPlayers(team)) redirect(leagueAdminHref);

  const { data: players, error: playersError } = await db
    .from('opponent_players')
    .select('first_name, last_name, jersey_number')
    .eq('opponent_team_id', opponentTeamId)
    .eq('is_active', true);
  if (playersError) failRead('opponent players', ids, playersError);

  return (
    <div className="p-8">
      <AddPlayersClient
        key={opponentTeamId}
        kind="opponent"
        teamName={team.name}
        isNewTeam={isNewTeam(searchParams)}
        existing={(players ?? []).map((player) => ({
          firstName: player.first_name,
          lastName: player.last_name,
          jersey: player.jersey_number,
        }))}
        onSave={saveOpponentPlayersAction.bind(null, opponentTeamId)}
        doneHref={`/league/admin/opponent-teams/${opponentTeamId}?leagueId=${encodeURIComponent(league.id)}`}
      />
    </div>
  );
}
