/**
 * Add the other team's starting pitcher, typed in at the mobile start, for
 * anyone who may start the game; creates and links the game's opponent team
 * when it has none. Body: `{ firstName?, lastName?, jerseyNumber? }`.
 * Responds 201 `{ opponentTeamId, opponentPlayerId }`.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { addOpponentStartingPitcher } from '@/lib/services/opponent-lineup/opponent-starting-pitcher';

export async function POST(req: Request, { params }: { params: { gameId: string } }) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const body = await readJsonBody(req);
  const fields = body && typeof body === 'object' ? body : {};
  return serviceResponse(
    await addOpponentStartingPitcher(auth.db, auth.user.id, { ...fields, gameId: params.gameId }),
    201,
  );
}
