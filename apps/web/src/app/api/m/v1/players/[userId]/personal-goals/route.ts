/**
 * GET: a player login's personal goals, the teams they can be hidden from and whether the caller may
 * hide them. POST: add a goal. Body: `CreatePersonalGoalInput` without `playerUserId`. Responds `{ goalId }`.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { createPersonalGoal, listPersonalGoals } from '@/lib/services/player-development/personal-goals';

type Params = { params: { userId: string } };

export async function GET(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  return serviceResponse(await listPersonalGoals(auth.db, auth.user.id, { playerUserId: params.userId }));
}

export async function POST(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const body = await readJsonBody(req);
  const fields = body && typeof body === 'object' ? body : {};
  return serviceResponse(await createPersonalGoal(auth.db, auth.user.id, { ...fields, playerUserId: params.userId }), 201);
}
