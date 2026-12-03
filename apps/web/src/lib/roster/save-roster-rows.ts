import 'server-only';
import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { MAX_ROSTER_ENTRY_ROWS, type RosterEntryRow } from '@baseball/shared';
import type { RosterSaveResult } from '@/components/roster/RosterEntryTable';
import { createServerClient } from '@/lib/supabase/server';
import type { ServiceResult } from '@/lib/services/result';
import { rosterServiceClient } from './roster-entry-pages';

// Shape only: these arrive from the browser. The services check the values.
const argsSchema = z.object({
  teamId: z.string().uuid(),
  rows: z
    .array(
      z.object({
        id: z.string(),
        firstName: z.string(),
        lastName: z.string(),
        jersey: z.string(),
        position: z.string(),
        bats: z.string(),
        throws: z.string(),
        graduationYear: z.string(),
      }),
    )
    .max(MAX_ROSTER_ENTRY_ROWS),
});

/** The shared body of the three bulk roster save actions. The service authorizes the user. */
export async function saveRosterRows(
  rawTeamId: unknown,
  rawRows: unknown,
  rosterPath: (teamId: string) => string,
  save: (db: SupabaseClient, userId: string, teamId: string, rows: RosterEntryRow[]) => Promise<ServiceResult<unknown>>,
): Promise<RosterSaveResult> {
  const args = argsSchema.safeParse({ teamId: rawTeamId, rows: rawRows });
  if (!args.success) return { ok: false, error: 'These players could not be read. Reload the page and try again.' };

  const { data: { user } } = await createServerClient().auth.getUser();
  if (!user) return { ok: false, error: 'Not authenticated — please log in again.' };

  const { teamId, rows } = args.data;
  const result = await save(rosterServiceClient(), user.id, teamId, rows);
  if (!result.ok) {
    // A failed call may still have saved (a timeout, say), so the table must not treat it as a refusal.
    if (result.code === 'failed') return { ok: false, error: result.error, uncertain: true };
    return result.playerId === undefined
      ? { ok: false, error: result.error }
      : { ok: false, error: result.error, playerId: result.playerId };
  }

  revalidatePath(rosterPath(teamId));
  return { ok: true };
}
