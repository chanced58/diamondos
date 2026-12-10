/**
 * GET: the players whose goals and notes the caller may open: their own active rows and their
 * linked children's. Responds `{ players: DevelopmentPlayer[] }` (`@baseball/shared`).
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { serviceResponse } from '@/lib/api/service-response';
import { listDevelopmentPlayers } from '@/lib/services/player-development/development-players';

export async function GET(req: Request) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  return serviceResponse(await listDevelopmentPlayers(auth.db, auth.user.id));
}
