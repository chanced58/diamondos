import type { SupabaseClient } from '@supabase/supabase-js';
import { loadLeagueOptOuts, recomputeLeagueSnapshot } from '../recompute';
import { recomputeScheduledLeagueSnapshot } from '../scheduled/recompute-scheduled';

jest.mock('../scheduled/recompute-scheduled', () => ({ recomputeScheduledLeagueSnapshot: jest.fn() }));
const scheduledRebuild = recomputeScheduledLeagueSnapshot as jest.MockedFunction<typeof recomputeScheduledLeagueSnapshot>;

describe('loadLeagueOptOuts', () => {
  it('should read opt-outs past the first page of a league with more than 1,000 players', async () => {
    const rows = Array.from({ length: 1500 }, (_, i) => ({ player_id: `p${i}`, public_opt_out: i === 1499 }));
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      range: (from: number, to: number) => Promise.resolve({ data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null }),
    };
    const db = { from: () => builder } as unknown as SupabaseClient;
    const optOut = await loadLeagueOptOuts(db, 'L1', 'Spring 2026');
    expect(optOut.size).toBe(1500);
    expect(optOut.get('p1499')).toBe(true);
  });

  it('should throw with the league and season on a read error', async () => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      range: () => Promise.resolve({ data: null, error: { message: 'boom' } }),
    };
    const db = { from: () => builder } as unknown as SupabaseClient;
    await expect(loadLeagueOptOuts(db, 'L1', 'Spring 2026')).rejects.toThrow(/L1/);
  });
});

describe('recomputeLeagueSnapshot with player combines', () => {
  type MergeRow = { id: string; source_player_id: string; target_player_id: string; seasons: null; undone_at: string | null };
  let merges: MergeRow[];
  let players: Array<{ id: string; updated_at: string }>;

  function leagueDb(): SupabaseClient {
    return {
      from: (table: string) => {
        if (table === 'leagues') {
          const leagues = {
            select: () => leagues,
            eq: () => leagues,
            maybeSingle: () => Promise.resolve({ data: { schedules_games: true, scoring_settings: {} }, error: null }),
          };
          return leagues;
        }
        if (table === 'players') {
          const playerReads = {
            select: () => playerReads,
            in: (_column: string, ids: string[]) =>
              Promise.resolve({ data: players.filter((p) => ids.includes(p.id)), error: null }),
          };
          return playerReads;
        }
        const reads = {
          select: () => reads,
          eq: () => reads,
          is: () => reads,
          order: () => reads,
          range: (from: number, to: number) =>
            Promise.resolve({ data: merges.filter((m) => m.undone_at === null).slice(from, to + 1), error: null }),
        };
        return reads;
      },
    } as unknown as SupabaseClient;
  }

  beforeEach(() => {
    merges = [{ id: 'm1', source_player_id: 'p1', target_player_id: 'k1', seasons: null, undone_at: null }];
    players = [{ id: 'k1', updated_at: '2026-12-01T00:00:00Z' }];
    scheduledRebuild.mockReset();
  });

  // The scheduled rebuild records the players rows it read names from, as the real one does.
  function readsNames(onRead?: () => void) {
    return async (...args: Parameters<typeof recomputeScheduledLeagueSnapshot>) => {
      const nameReads = args[4];
      for (const p of players) nameReads?.set(p.id, p.updated_at);
      onRead?.();
    };
  }

  it('should rebuild again when a player whose name it read is renamed while it runs', async () => {
    scheduledRebuild.mockImplementationOnce(readsNames(() => {
      players[0] = { id: 'k1', updated_at: '2026-12-09T00:00:00Z' };
    }));
    scheduledRebuild.mockImplementation(readsNames());
    await recomputeLeagueSnapshot(leagueDb() as never, 'L1', 'Spring 2026');
    expect(scheduledRebuild).toHaveBeenCalledTimes(2);
  });

  it('should rebuild once when the players it read are unchanged', async () => {
    scheduledRebuild.mockImplementation(readsNames());
    await recomputeLeagueSnapshot(leagueDb() as never, 'L1', 'Spring 2026');
    expect(scheduledRebuild).toHaveBeenCalledTimes(1);
  });

  it('should throw rather than keep rebuilding when a player keeps changing', async () => {
    let edits = 0;
    scheduledRebuild.mockImplementation(readsNames(() => {
      players[0] = { id: 'k1', updated_at: `t${++edits}` };
    }));
    await expect(recomputeLeagueSnapshot(leagueDb() as never, 'L1', 'Spring 2026')).rejects.toThrow(/names/);
    expect(scheduledRebuild).toHaveBeenCalledTimes(5);
  });

  it('should rebuild again when a combine is undone while the rebuild runs', async () => {
    scheduledRebuild.mockImplementationOnce(async () => {
      merges[0].undone_at = '2026-12-07T00:00:00Z';
    });
    await recomputeLeagueSnapshot(leagueDb() as never, 'L1', 'Spring 2026');
    expect(scheduledRebuild).toHaveBeenCalledTimes(2);
  });

  it('should rebuild once when the combines do not change', async () => {
    await recomputeLeagueSnapshot(leagueDb() as never, 'L1', 'Spring 2026');
    expect(scheduledRebuild).toHaveBeenCalledTimes(1);
  });

  it('should throw rather than keep rebuilding when the combines keep changing', async () => {
    let next = 2;
    scheduledRebuild.mockImplementation(async () => {
      merges.push({ id: `m${next++}`, source_player_id: 'p9', target_player_id: 'k9', seasons: null, undone_at: null });
    });
    await expect(recomputeLeagueSnapshot(leagueDb() as never, 'L1', 'Spring 2026')).rejects.toThrow(/L1/);
    expect(scheduledRebuild).toHaveBeenCalledTimes(5);
  });
});
