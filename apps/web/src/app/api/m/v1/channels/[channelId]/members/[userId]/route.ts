/** A coach takes someone out of a channel. Responds `{ channelId }`; 409 for someone always included. */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { serviceResponse } from '@/lib/api/service-response';
import { removeChannelMember } from '@/lib/services/messaging/channel-members';

export async function DELETE(req: Request, { params }: { params: { channelId: string; userId: string } }) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  return serviceResponse(await removeChannelMember(auth.db, auth.user.id, { channelId: params.channelId, userId: params.userId }));
}
