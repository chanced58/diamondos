/**
 * GET: a player's goals, notes and season for the app's Development screen.
 * Query: `seasonId` (optional). Responds `PlayerDevelopment` (`@baseball/shared`).
 * Same service as the web player page.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { serviceResponse } from '@/lib/api/service-response';
import { loadPlayerDevelopment } from '@/lib/services/player-development/load-development';

type Params = { params: { teamId: string; playerId: string } };

export async function GET(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const seasonId = new URL(req.url).searchParams.get('seasonId');
  return serviceResponse(
    await loadPlayerDevelopment(auth.db, auth.user.id, {
      ...(seasonId ? { seasonId } : {}),
      teamId: params.teamId,
      playerId: params.playerId,
    }),
  );
}
