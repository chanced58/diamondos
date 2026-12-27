import type { SupabaseClient } from '@supabase/supabase-js';
import { cancelGameInputSchema, formatDate, leagueGameControlRefusal, teamAlertResult, type TeamAlertProblem, type TeamAlertResult } from '@baseball/shared';
import { postEventAlert } from '@/app/(app)/messages/notify';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { authorizeGameCoach } from './authorize';

/**
 * Marks a game cancelled (the record is kept). With `notifyTeam`, posts the
 * cancellation to the team's announcement channel — skipped for a TBD
 * opponent, where "Game vs. null" helps no one. A league game's row is
 * cancelled by league admins from League Games, never here.
 */
export async function cancelGame(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ gameId: string } & TeamAlertResult>> {
  const parsed = cancelGameInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { gameId, notifyTeam } = parsed.data;

  const auth = await authorizeGameCoach(db, actorUserId, gameId);
  if (!auth.ok) return auth;
  const game = auth.data;
  const refusal = leagueGameControlRefusal('cancel', game);
  if (refusal) return serviceError('conflict', refusal);

  const { error } = await db
    .from('games')
    .update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('id', gameId);
  if (error) {
    console.error(`[cancelGame] game=${gameId} actor=${actorUserId} update failed:`, error);
    return serviceError('failed', `Failed to cancel game: ${error.message}`);
  }

  const opponent = game.opponent_name?.trim();
  let alertProblem: TeamAlertProblem | null = null;
  if (notifyTeam && opponent) {
    const msg = `⚠️ Game vs. ${opponent} on ${formatDate(game.scheduled_at, game.time_zone)} has been cancelled.`;
    alertProblem = await postEventAlert(db, game.team_id, actorUserId, msg);
  }

  return serviceOk({ gameId, ...teamAlertResult(alertProblem) });
}
