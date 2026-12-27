/** GET: a player login's career stats across every team (`CareerStatsResponse`). Slow: it replays every scored game. */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { serviceResponse } from '@/lib/api/service-response';
import { loadPlayerCareerStats } from '@/lib/services/player-profile/player-profile';

export async function GET(req: Request, { params }: { params: { userId: string } }) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;
  return serviceResponse(await loadPlayerCareerStats(auth.db, auth.user.id, { playerUserId: params.userId }));
}
