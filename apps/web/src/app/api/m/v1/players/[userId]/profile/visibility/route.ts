/** PUT `{ isPublic }`: publish a recruiting profile (Player Pro only) or make it private. Responds `{ userId }`. */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { setPlayerProfileVisibility } from '@/lib/services/player-profile/player-profile';

export async function PUT(req: Request, { params }: { params: { userId: string } }) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;
  const body = await readJsonBody(req);
  const fields = body && typeof body === 'object' ? body : {};
  return serviceResponse(await setPlayerProfileVisibility(auth.db, auth.user.id, { ...fields, playerUserId: params.userId }));
}
