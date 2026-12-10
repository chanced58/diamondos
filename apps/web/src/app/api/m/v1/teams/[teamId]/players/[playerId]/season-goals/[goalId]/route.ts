/**
 * PATCH: edit a season goal. Body: `UpdateSeasonGoalInput` without the path ids.
 * DELETE: remove it. Both respond `{ goalId }`.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { deleteSeasonGoal, updateSeasonGoal } from '@/lib/services/player-development/season-goals';

type Params = { params: { teamId: string; playerId: string; goalId: string } };

const pathIds = ({ params }: Params) => ({ teamId: params.teamId, playerId: params.playerId, goalId: params.goalId });

export async function PATCH(req: Request, ctx: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const body = await readJsonBody(req);
  const fields = body && typeof body === 'object' ? body : {};
  return serviceResponse(await updateSeasonGoal(auth.db, auth.user.id, { ...fields, ...pathIds(ctx) }));
}

export async function DELETE(req: Request, ctx: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  return serviceResponse(await deleteSeasonGoal(auth.db, auth.user.id, pathIds(ctx)));
}
