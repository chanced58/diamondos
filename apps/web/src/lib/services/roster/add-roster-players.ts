import type { SupabaseClient } from '@supabase/supabase-js';
import { addRosterPlayersInputSchema } from '@baseball/shared';
import { getRosterAccess } from '@/lib/roster-access';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { bulkRosterError } from './bulk-roster-errors';

/**
 * Adds many players to a real team at once (the web add-players screen), all
 * or nothing, through `add_roster_players`. Roster managers only, as
 * `createRosterPlayer`. Player ids come from the browser, so saving again is
 * safe. No email, phone or invitation is handled here.
 */
export async function addRosterPlayers(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ added: number }>> {
  const parsed = addRosterPlayersInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, players } = parsed.data;

  const access = await getRosterAccess(db, teamId, actorUserId);
  if (!access.canManage) {
    return access.canView
      ? serviceError('forbidden', 'Only coaches can manage the roster.')
      : serviceError('not_found', 'Team not found.');
  }

  const { data, error } = await db.rpc('add_roster_players', {
    p_team_id: teamId,
    p_actor: actorUserId,
    p_players: players.map((player) => ({
      id: player.id,
      first_name: player.firstName,
      last_name: player.lastName,
      jersey_number: player.jerseyNumber,
      primary_position: player.primaryPosition,
      bats: player.bats,
      throws: player.throws,
      graduation_year: player.graduationYear,
    })),
  });
  if (error) {
    return bulkRosterError('addRosterPlayers', teamId, actorUserId, error, (id) => players.find((p) => p.id === id)?.jerseyNumber);
  }
  return serviceOk({ added: typeof data === 'number' ? data : players.length });
}
