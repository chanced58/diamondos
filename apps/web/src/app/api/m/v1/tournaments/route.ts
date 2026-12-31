/**
 * GET: every tournament whose team has them on its plan, for a platform admin.
 * Responds `TournamentListResponse` (`@baseball/shared`); 403 for anyone else,
 * whose phone reads its own list from Supabase.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { serviceResponse } from '@/lib/api/service-response';
import { listTournamentsForAdmin } from '@/lib/services/tournaments/list-tournaments';

/** See `listTournamentsForAdmin`. */
export async function GET(req: Request) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  return serviceResponse(await listTournamentsForAdmin(auth.db, auth.user.id));
}
