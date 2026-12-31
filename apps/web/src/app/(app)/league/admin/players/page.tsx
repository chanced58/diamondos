import type { JSX } from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAdminLeague } from '@/lib/league-admin/resolve-admin-league';
import {
  getLeagueTeamsAll,
  getLeagueDivisions,
  getLeaguePlayers,
} from '@baseball/database';
import { listHistoricalLeaguePlayers } from '@/lib/services/league-admin/league-players';
import { LeaguePlayersTable } from './LeaguePlayersTable';

export const metadata: Metadata = { title: 'League Players' };

export default async function LeaguePlayersPage({
  searchParams,
}: {
  searchParams: { leagueId?: string };
}): Promise<JSX.Element | null> {
  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const league = await resolveAdminLeague(auth, db, user.id, searchParams.leagueId);
  if (!league) redirect('/dashboard');
  const leagueId = league.id;

  const [players, teams, divisions, history] = await Promise.all([
    getLeaguePlayers(db, leagueId),
    getLeagueTeamsAll(db, leagueId),
    getLeagueDivisions(db, leagueId),
    listHistoricalLeaguePlayers(db, user.id, { leagueId }),
  ]);
  // The history list is extra: a failed read (already logged) shows an empty tab, not an error page.
  const historyPlayers = history.ok ? history.data : [];

  const rosterTeams = teams
    .filter((t) => !t.opponent_team_id && t.is_active)
    .map((t) => ({
      id: t.team_id!,
      name: t.teams?.name ?? 'Unknown',
      divisionId: t.division_id,
    }));

  const freeAgentCount = players.filter((p) => p.player.team_id === null).length;

  return (
    <div className="p-8 max-w-6xl">
      <h1 className="text-2xl font-bold text-gray-900 mb-1">League Players</h1>
      <p className="text-gray-500 mb-6">
        {players.length} players · {freeAgentCount} free agents · {rosterTeams.length} teams
      </p>
      <LeaguePlayersTable
        key={leagueId}
        leagueId={leagueId}
        leagueSlug={league.seat.slug ?? null}
        players={players}
        teams={rosterTeams}
        divisions={divisions.map((d) => ({ id: d.id, name: d.name }))}
        historyPlayers={historyPlayers}
        canEdit={league.isLeagueAdmin}
      />
    </div>
  );
}
