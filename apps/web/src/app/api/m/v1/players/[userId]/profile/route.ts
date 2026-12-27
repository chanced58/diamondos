/**
 * A player login's recruiting profile, for the player or a linked parent.
 * GET: `PlayerProfileResponse`. POST: create it (`{ handle }`, Player Pro only). PATCH: save details
 * (`PlayerProfileFields` plus `expectedUpdatedAt`). Writes respond `{ userId }`.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { createPlayerProfile, loadPlayerProfile, updatePlayerProfile } from '@/lib/services/player-profile/player-profile';

type Params = { params: { userId: string } };

async function readFields(req: Request): Promise<object> {
  const body = await readJsonBody(req);
  return body && typeof body === 'object' ? body : {};
}

export async function GET(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;
  return serviceResponse(await loadPlayerProfile(auth.db, auth.user.id, { playerUserId: params.userId }));
}

export async function POST(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;
  const input = { ...(await readFields(req)), playerUserId: params.userId };
  return serviceResponse(await createPlayerProfile(auth.db, auth.user.id, input), 201);
}

export async function PATCH(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;
  const input = { ...(await readFields(req)), playerUserId: params.userId };
  return serviceResponse(await updatePlayerProfile(auth.db, auth.user.id, input));
}
