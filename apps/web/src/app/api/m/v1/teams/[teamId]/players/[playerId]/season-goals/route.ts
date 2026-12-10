/**
 * POST: add a season goal for the player. Body: `CreateSeasonGoalInput` without
 * `teamId` / `playerId`. Responds `{ goalId }`.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { createSeasonGoal } from '@/lib/services/player-development/season-goals';

type Params = { params: { teamId: string; playerId: string } };

export async function POST(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const body = await readJsonBody(req);
  const fields = body && typeof body === 'object' ? body : {};
  return serviceResponse(
    await createSeasonGoal(auth.db, auth.user.id, { ...fields, teamId: params.teamId, playerId: params.playerId }),
    201,
  );
}
