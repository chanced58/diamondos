import type { SupabaseClient } from '@supabase/supabase-js';
import { addOpponentRosterPlayersInputSchema } from '@baseball/shared';
import { authorizeLeagueStaff } from './authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { bulkRosterError } from '../roster/bulk-roster-errors';

/**
 * Adds many players to a league-owned opponent team at once, all or nothing,
 * through `add_opponent_roster_players`. League admins of the team's league
 * only. A missing team and a team with no league both read as not found.
 */
export async function addOpponentRosterPlayers(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ added: number }>> {
  const parsed = addOpponentRosterPlayersInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { opponentTeamId, players } = parsed.data;

  const { data: team, error: teamError } = await db
    .from('opponent_teams')
    .select('id, league_id')
    .eq('id', opponentTeamId)
    .maybeSingle();
  if (teamError) {
    console.error(`[roster] addOpponentRosterPlayers team read failed team=${opponentTeamId} actor=${actorUserId}:`, teamError);
    return serviceError('failed', 'Something went wrong. Please try again.');
  }
  const leagueId = (team as { league_id: string | null } | null)?.league_id;
  if (!leagueId) return serviceError('not_found', 'Team not found.');

  const access = await authorizeLeagueStaff(db, actorUserId, leagueId, {
    requireAdmin: true,
    forbiddenMessage: 'Only league admins can manage this roster.',
  });
  if (!access.ok) return access;

  const { data, error } = await db.rpc('add_opponent_roster_players', {
    p_opponent_team_id: opponentTeamId,
    p_actor: actorUserId,
    p_players: players.map((player) => ({
      id: player.id,
      first_name: player.firstName,
      last_name: player.lastName,
      jersey_number: player.jerseyNumber,
      primary_position: player.primaryPosition,
      bats: player.bats,
      throws: player.throws,
    })),
  });
  if (error) {
    return bulkRosterError('addOpponentRosterPlayers', opponentTeamId, actorUserId, error, (id) => players.find((p) => p.id === id)?.jerseyNumber);
  }
  return serviceOk({ added: typeof data === 'number' ? data : players.length });
}
