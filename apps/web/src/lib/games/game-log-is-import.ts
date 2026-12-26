import type { SupabaseClient } from '@supabase/supabase-js';
import { isImportedBook } from '@baseball/shared';

/**
 * Whether a game's effective log (after its last game_reset) is a GameChanger
 * import, read from its resets and import summaries only (a partial index
 * covers them), with `isImportedBook`: the rule the import services and the
 * database's `private.game_log_is_import` apply.
 */
export async function readGameLogIsImport(
  db: SupabaseClient,
  gameId: string,
): Promise<{ ok: true; isImport: boolean } | { ok: false; error: unknown }> {
  const { data, error } = await db
    .from('game_events')
    .select('*')
    .eq('game_id', gameId)
    .in('event_type', ['game_reset', 'imported_game_summary'])
    .order('sequence_number');
  if (error) return { ok: false, error };
  return { ok: true, isImport: isImportedBook((data ?? []) as Record<string, unknown>[]) };
}
