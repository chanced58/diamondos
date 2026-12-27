/**
 * GET: a team channel the caller belongs to — its display name, whether they
 * can post, whether they coach (delete any message, delete the channel) and
 * the members' roles for name badges. Marks the channel read unless
 * `?markRead=false`, which an app that marks the messages it shows sends. Responds `ChannelDetailResponse` (`@baseball/shared`).
 *
 * PATCH: a coach in the channel changes its name, description or who joins it;
 * a field left out keeps its value. Responds `{ channelId }`; 409 for a DM.
 *
 * DELETE: a coach deletes an announcement or topic channel. Responds
 * `{ channelId }`; 409 for a DM.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { updateChannel } from '@/lib/services/messaging/channel-members';
import { deleteChannel, loadChannel } from '@/lib/services/messaging/team-messaging';

type Params = { params: { channelId: string } };

export async function GET(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const markRead = new URL(req.url).searchParams.get('markRead') !== 'false';
  return serviceResponse(await loadChannel(auth.db, auth.user.id, { channelId: params.channelId, markRead }));
}

export async function PATCH(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const body = await readJsonBody(req);
  const fields = body && typeof body === 'object' ? body : {};
  return serviceResponse(await updateChannel(auth.db, auth.user.id, { ...fields, channelId: params.channelId }));
}

export async function DELETE(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  return serviceResponse(await deleteChannel(auth.db, auth.user.id, { channelId: params.channelId }));
}
