import type { SupabaseClient } from '@supabase/supabase-js';
import type { TournamentListResponse } from '@baseball/shared';
import { tournamentTeamIds } from '@/lib/tournaments/tournament-access';
import { authorizePlatformAdmin } from '../organizations/authorize';
import { serviceError, serviceOk, type ServiceResult } from '../result';

type Row = {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: string;
  tournament_teams: Array<{ team_id: string }>;
};

/**
 * The tournaments a platform admin sees, newest first: every one whose team
 * has them on its plan, as the web list shows and `loadTournament` opens.
 * Platform admins only.
 */
export async function listTournamentsForAdmin(
  db: SupabaseClient,
  actorUserId: string,
): Promise<ServiceResult<TournamentListResponse>> {
  const authorized = await authorizePlatformAdmin(db, actorUserId);
  if (!authorized.ok) return authorized;

  try {
    const { data, error } = await db
      .from('tournaments')
      .select('id, name, start_date, end_date, status, tournament_teams(team_id)')
      .order('start_date', { ascending: false });
    if (error) throw error;
    const rows = (data ?? []) as Row[];
    const allowed = await tournamentTeamIds(db, rows.flatMap((row) => row.tournament_teams.map((entry) => entry.team_id)));
    return serviceOk({
      tournaments: rows
        .map((row) => ({
          id: row.id,
          name: row.name,
          startDate: row.start_date,
          endDate: row.end_date,
          status: row.status,
          teamIds: row.tournament_teams.map((entry) => entry.team_id),
        }))
        .filter((tournament) => tournament.teamIds.some((id) => allowed.has(id))),
    });
  } catch (error) {
    console.error(`[listTournamentsForAdmin] actor=${actorUserId} failed:`, error);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
}
