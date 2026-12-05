import type { SupabaseClient } from '@supabase/supabase-js';
import { clearLeagueSeasonSnapshots, replaceLeagueSeasonSnapshot } from '../write';

interface Recorded {
  deletes: Array<{ table: string; filters: Array<[string, unknown]> }>;
  inserts: Array<{ table: string; rows: Array<Record<string, unknown>> }>;
}

/** A client that records every delete's filters and every insert's rows. */
function recordingClient(): { db: SupabaseClient; recorded: Recorded } {
  const recorded: Recorded = { deletes: [], inserts: [] };
  const db = {
    from: (table: string) => ({
      delete: () => {
        const entry = { table, filters: [] as Array<[string, unknown]> };
        recorded.deletes.push(entry);
        const chain = {
          eq: (column: string, value: unknown) => {
            entry.filters.push([column, value]);
            return chain;
          },
          then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
        };
        return chain;
      },
      insert: async (rows: Array<Record<string, unknown>>) => {
        recorded.inserts.push({ table, rows });
        return { error: null };
      },
    }),
  } as unknown as SupabaseClient;
  return { db, recorded };
}

const snapshot = {
  players: [],
  standings: [{ league_id: 'L', season: 'S', team_id: 't1', opponent_team_id: null, division_id: null, team_name: 'A', wins: 0, losses: 0, ties: 0, runs_for: 0, runs_against: 0, win_pct: 0, streak: '' }],
  teamStats: [],
  spotlights: [],
};

describe('clearLeagueSeasonSnapshots', () => {
  it('should delete only live rows by default', async () => {
    const { db, recorded } = recordingClient();
    await clearLeagueSeasonSnapshots(db, 'L', 'S');
    expect(recorded.deletes).toHaveLength(4);
    for (const entry of recorded.deletes) expect(entry.filters).toContainEqual(['source', 'live']);
  });
});

describe('replaceLeagueSeasonSnapshot', () => {
  it('should stamp inserted rows with the source', async () => {
    const { db, recorded } = recordingClient();
    await replaceLeagueSeasonSnapshot(db, 'L', 'S', snapshot, 'import');
    for (const entry of recorded.deletes) expect(entry.filters).toContainEqual(['source', 'import']);
    expect(recorded.inserts[0].rows[0]).toMatchObject({ team_id: 't1', source: 'import' });
  });
});
