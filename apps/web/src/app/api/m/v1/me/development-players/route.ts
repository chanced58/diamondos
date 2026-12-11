/**
 * GET: the players whose goals and notes the caller may open: their own active rows and their
 * linked children's. Responds `{ players: DevelopmentPlayer[], personalGoalsOnly: PersonalGoalsPlayer[] }`
 * (`@baseball/shared`); `personalGoalsOnly` lists the logins whose personal goals the caller may open with
 * no shared team on a plan with goals and notes (optional in the schema, for apps older than it).
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { serviceResponse } from '@/lib/api/service-response';
import { listDevelopmentPlayers } from '@/lib/services/player-development/development-players';

export async function GET(req: Request) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  return serviceResponse(await listDevelopmentPlayers(auth.db, auth.user.id));
}
