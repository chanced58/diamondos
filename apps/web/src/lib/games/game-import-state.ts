import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { gameImportRefusal, importedGameSummary } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';

/** What the game page needs to know about a game's GameChanger import. */
export interface GameImportState {
  /** Set when the game's log is a GameChanger import. */
  imported: { importedAt: string; importedByName: string | null } | null;
  /** The game can take an import now (for an imported game: Import again). */
  importable: boolean;
}

const UNKNOWN: GameImportState = { imported: null, importable: false };

/**
 * Reads, without loading the whole log, whether a game's log is an import
 * and whether it can take one: its resets and import summaries, its last
 * event, and for a league game whether it has a hand-entered result. The
 * same rule `listImportableGames` applies. A failed read is reported and
 * answers "not imported, not importable", so the page still renders.
 */
export async function loadGameImportState(
  db: SupabaseClient,
  game: { id: string; team_id: string; status: string; tournament_id: string | null; league_game_id: string | null },
): Promise<GameImportState> {
  try {
    const [markers, last, manual] = await Promise.all([
      db
        .from('game_events')
        .select('*')
        .eq('game_id', game.id)
        .in('event_type', ['game_reset', 'imported_game_summary'])
        .order('sequence_number'),
      db
        .from('game_events')
        .select('sequence_number')
        .eq('game_id', game.id)
        .order('sequence_number', { ascending: false })
        .limit(1)
        .maybeSingle(),
      game.league_game_id
        ? db
            .from('league_game_manual_results')
            .select('league_game_id')
            .eq('league_game_id', game.league_game_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    const failure = markers.error ?? last.error ?? manual.error;
    if (failure) throw failure;

    const events = (markers.data ?? []) as Record<string, unknown>[];
    const resets = events.filter((e) => e.event_type === 'game_reset');
    const lastReset = resets.length > 0 ? (resets[resets.length - 1].sequence_number as number) : -1;
    const lastSequence = (last.data as { sequence_number: number } | null)?.sequence_number ?? -1;
    const summary = importedGameSummary(events);

    const refusal = gameImportRefusal(
      { status: game.status, tournamentId: game.tournament_id },
      { hasPlays: lastSequence > lastReset, isImport: summary !== null },
      manual.data !== null,
    );

    let importedByName: string | null = null;
    if (summary?.importedBy) {
      const { data: profile, error } = await db
        .from('user_profiles')
        .select('first_name, last_name')
        .eq('id', summary.importedBy)
        .maybeSingle();
      if (error) {
        console.error(`[games.import] importer name read failed game=${game.id}:`, error);
      } else if (profile) {
        const p = profile as { first_name: string; last_name: string };
        importedByName = `${p.first_name} ${p.last_name}`.trim() || null;
      }
    }

    return {
      imported: summary ? { importedAt: summary.importedAt, importedByName } : null,
      importable: refusal === null,
    };
  } catch (err) {
    console.error(`[games.import] import state read failed game=${game.id}:`, err);
    reportError('games.import', err, { gameId: game.id, teamId: game.team_id, details: { step: 'game-page' } });
    return UNKNOWN;
  }
}
