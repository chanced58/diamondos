/** PUT: hide or show the player's personal goals for one team. Body: `{ hidden: boolean }`. */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { setPersonalGoalsHidden } from '@/lib/services/player-development/personal-goals';

type Params = { params: { userId: string; teamId: string } };

export async function PUT(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const body = await readJsonBody(req);
  const fields = body && typeof body === 'object' ? body : {};
  return serviceResponse(
    await setPersonalGoalsHidden(auth.db, auth.user.id, { ...fields, playerUserId: params.userId, teamId: params.teamId }),
  );
}
