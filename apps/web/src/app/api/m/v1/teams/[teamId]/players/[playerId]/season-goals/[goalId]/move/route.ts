/** POST: move a season goal up or down. Body: `{ direction: 'up' | 'down' }`. Responds `{ goalId }`. */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { moveSeasonGoal } from '@/lib/services/player-development/season-goals';

type Params = { params: { teamId: string; playerId: string; goalId: string } };

export async function POST(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const body = await readJsonBody(req);
  const fields = body && typeof body === 'object' ? body : {};
  return serviceResponse(
    await moveSeasonGoal(auth.db, auth.user.id, {
      ...fields,
      teamId: params.teamId,
      playerId: params.playerId,
      goalId: params.goalId,
    }),
  );
}
