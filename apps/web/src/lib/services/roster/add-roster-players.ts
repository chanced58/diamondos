import type { SupabaseClient } from '@supabase/supabase-js';
import { addRosterPlayersInputSchema } from '@baseball/shared';
import { getRosterAccess } from '@/lib/roster-access';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { bulkRosterError } from './bulk-roster-errors';

/** A player as `add_roster_players` takes it. */
export interface RosterPlayerRow {
  id: string;
  first_name: string;
  last_name: string;
  jersey_number: number | null;
  primary_position: string | null;
  bats: string | null;
  throws: string | null;
  graduation_year: number | null;
}

/**
 * Validates a save of new players, holds it to roster managers and answers
 * the rows `add_roster_players` takes; writes nothing. For callers that add
 * the players inside a larger transaction (the GameChanger import).
 */
export async function prepareRosterPlayers(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ teamId: string; rows: RosterPlayerRow[] }>> {
  const parsed = addRosterPlayersInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { teamId, players } = parsed.data;

  const access = await getRosterAccess(db, teamId, actorUserId);
  if (!access.canManage) {
    return access.canView
      ? serviceError('forbidden', 'Only coaches can manage the roster.')
      : serviceError('not_found', 'Team not found.');
  }

  return serviceOk({
    teamId,
    rows: players.map((player) => ({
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
}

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
  const prepared = await prepareRosterPlayers(db, actorUserId, rawInput);
  if (!prepared.ok) return prepared;
  const { teamId, rows } = prepared.data;

  const { data, error } = await db.rpc('add_roster_players', {
    p_team_id: teamId,
    p_actor: actorUserId,
    p_players: rows,
  });
  if (error) {
    return bulkRosterError('addRosterPlayers', teamId, actorUserId, error, (id) => rows.find((row) => row.id === id)?.jersey_number);
  }
  return serviceOk({ added: typeof data === 'number' ? data : rows.length });
}
