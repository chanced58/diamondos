/** The team's other active members, for a coach picking a new channel's people. Responds `ChannelCandidatesResponse`. */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { serviceResponse } from '@/lib/api/service-response';
import { listChannelCandidates } from '@/lib/services/messaging/channel-members';

export async function GET(req: Request, { params }: { params: { teamId: string } }) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  return serviceResponse(await listChannelCandidates(auth.db, auth.user.id, { teamId: params.teamId }));
}
