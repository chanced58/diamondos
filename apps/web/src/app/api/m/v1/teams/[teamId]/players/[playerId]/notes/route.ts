/**
 * GET: a page of the player's notes. Query: `section` (`shared` | `coach`), `cursor` (optional).
 * Responds `NotesPage` (`@baseball/shared`).
 * POST: add a note. Body: `CreatePlayerNoteInput` without `teamId` / `playerId`. Responds `{ noteId }`.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { createPlayerNote, listPlayerNotes } from '@/lib/services/player-development/player-notes';

type Params = { params: { teamId: string; playerId: string } };

export async function GET(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const query = new URL(req.url).searchParams;
  const section = query.get('section');
  const cursor = query.get('cursor');
  return serviceResponse(
    await listPlayerNotes(auth.db, auth.user.id, {
      ...(section ? { section } : {}),
      ...(cursor ? { cursor } : {}),
      teamId: params.teamId,
      playerId: params.playerId,
    }),
  );
}

export async function POST(req: Request, { params }: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const body = await readJsonBody(req);
  const fields = body && typeof body === 'object' ? body : {};
  return serviceResponse(
    await createPlayerNote(auth.db, auth.user.id, { ...fields, teamId: params.teamId, playerId: params.playerId }),
    201,
  );
}
