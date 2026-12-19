import 'server-only';
import { revalidatePath } from 'next/cache';

/**
 * The pages a GameChanger import or its removal changes: the game page and
 * its stats and history, the team's schedule, the team Stats page and the
 * dashboard.
 */
export function revalidateImportedGame(gameId: string): void {
  revalidatePath(`/games/${gameId}`);
  revalidatePath(`/games/${gameId}/stats`);
  revalidatePath(`/games/${gameId}/history`);
  revalidatePath('/games');
  revalidatePath('/schedule');
  revalidatePath('/compliance');
  revalidatePath('/dashboard');
}
