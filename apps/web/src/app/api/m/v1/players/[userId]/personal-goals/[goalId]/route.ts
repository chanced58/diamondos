/**
 * PATCH: edit a personal goal. Body: `UpdatePersonalGoalInput` without the path ids.
 * DELETE: remove it. Both respond `{ goalId }`.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { deletePersonalGoal, updatePersonalGoal } from '@/lib/services/player-development/personal-goals';

type Params = { params: { userId: string; goalId: string } };

export async function PATCH(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const body = await readJsonBody(req);
  const fields = body && typeof body === 'object' ? body : {};
  return serviceResponse(
    await updatePersonalGoal(auth.db, auth.user.id, { ...fields, playerUserId: params.userId, goalId: params.goalId }),
  );
}

export async function DELETE(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  return serviceResponse(await deletePersonalGoal(auth.db, auth.user.id, { playerUserId: params.userId, goalId: params.goalId }));
}
