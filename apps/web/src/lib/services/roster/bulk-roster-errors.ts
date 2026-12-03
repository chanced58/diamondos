import { serviceError, type ServiceResult } from '../result';
import { concurrentWriteRefusal } from '../write-conflict';

type RpcError = { code?: string; hint?: string; details?: string; message?: string };

const SAVE_ID_CONFLICT = 'Some of these players were already saved. Reload and check the roster.';

/**
 * Turns an error from `add_roster_players` / `add_opponent_roster_players`
 * into a result. `jerseyOf` gives the jersey text of the input row the
 * database named (DETAIL of `jersey_taken`), when it is one of the rows sent.
 */
export function bulkRosterError<T>(
  action: string,
  teamId: string,
  actorUserId: string,
  error: unknown,
  jerseyOf: (playerId: string) => string | number | null | undefined,
): ServiceResult<T> {
  const { hint, details } = (error ?? {}) as RpcError;
  if (hint === 'team_not_found') return serviceError('not_found', 'Team not found.');
  if (hint === 'team_not_editable') return serviceError('conflict', "This team's players can't be added here.");
  if (hint === 'save_id_conflict') return serviceError('conflict', SAVE_ID_CONFLICT);
  if (hint === 'jersey_taken') {
    const jersey = details ? jerseyOf(details) : undefined;
    const message = jersey === null || jersey === undefined
      ? 'That jersey number is already taken on this team.'
      : `Jersey #${jersey} is already taken on this team.`;
    return serviceError('conflict', message, details || undefined);
  }
  const concurrent = concurrentWriteRefusal<T>(error);
  if (concurrent) return concurrent;
  console.error(`[roster] ${action} failed team=${teamId} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}
