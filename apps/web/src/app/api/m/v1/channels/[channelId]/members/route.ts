/**
 * GET: who is in an announcement or topic channel, who could be added, and the
 * channel's settings, for the coaches in it. Responds `ChannelMembersResponse`
 * (`@baseball/shared`).
 *
 * POST: adds active team members. Body `{ userIds }`. Responds 201 `{ channelId }`.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { addChannelMembers, loadChannelMembers } from '@/lib/services/messaging/channel-members';

type Params = { params: { channelId: string } };

export async function GET(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  return serviceResponse(await loadChannelMembers(auth.db, auth.user.id, { channelId: params.channelId }));
}

export async function POST(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const body = await readJsonBody(req);
  const fields = body && typeof body === 'object' ? body : {};
  return serviceResponse(await addChannelMembers(auth.db, auth.user.id, { ...fields, channelId: params.channelId }), 201);
}
