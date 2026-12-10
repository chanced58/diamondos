/**
 * PATCH: edit a note. Body: `UpdatePlayerNoteInput` without the path ids.
 * DELETE: remove it. Both respond `{ noteId }`.
 */
import { requireApiUser } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { deletePlayerNote, updatePlayerNote } from '@/lib/services/player-development/player-notes';

type Params = { params: { teamId: string; playerId: string; noteId: string } };

const pathIds = ({ params }: Params) => ({ teamId: params.teamId, playerId: params.playerId, noteId: params.noteId });

export async function PATCH(req: Request, ctx: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  const body = await readJsonBody(req);
  const fields = body && typeof body === 'object' ? body : {};
  return serviceResponse(await updatePlayerNote(auth.db, auth.user.id, { ...fields, ...pathIds(ctx) }));
}

export async function DELETE(req: Request, ctx: Params) {
  const auth = await requireApiUser(req);
  if (auth.response) return auth.response;

  return serviceResponse(await deletePlayerNote(auth.db, auth.user.id, pathIds(ctx)));
}
