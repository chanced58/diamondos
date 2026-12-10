import type { SupabaseClient } from '@supabase/supabase-js';
import { playerNamesChangedSince, recordPlayerNameReads, type PlayerNameReads } from '../player-name-reads';

function playersDb(rows: Array<{ id: string; updated_at: string | null }>, error: { message: string } | null = null) {
  const inCalls: string[][] = [];
  const db = {
    from: () => ({
      select: () => ({
        in: (_column: string, ids: string[]) => {
          inCalls.push(ids);
          return Promise.resolve({ data: error ? null : rows.filter((r) => ids.includes(r.id)), error });
        },
      }),
    }),
  } as unknown as SupabaseClient;
  return { db, inCalls };
}

describe('player name reads', () => {
  it('should record each row read, keeping nothing without a recorder', () => {
    const reads: PlayerNameReads = new Map();
    recordPlayerNameReads(reads, [{ id: 'p1', updated_at: 't1' }, { id: 'p2', updated_at: null }]);
    expect([...reads]).toEqual([['p1', 't1'], ['p2', '']]);
    expect(() => recordPlayerNameReads(undefined, [{ id: 'p1', updated_at: 't1' }])).not.toThrow();
  });

  it('should report a player updated since the read', async () => {
    const { db } = playersDb([{ id: 'p1', updated_at: 't2' }]);
    await expect(playerNamesChangedSince(db, new Map([['p1', 't1']]), 'L1', 'S')).resolves.toBe(true);
  });

  it('should report nothing when every player is as read, or was deleted', async () => {
    const { db } = playersDb([{ id: 'p1', updated_at: 't1' }]);
    await expect(playerNamesChangedSince(db, new Map([['p1', 't1'], ['gone', 't1']]), 'L1', 'S')).resolves.toBe(false);
  });

  it('should not query when nothing was read', async () => {
    const { db, inCalls } = playersDb([]);
    await expect(playerNamesChangedSince(db, new Map(), 'L1', 'S')).resolves.toBe(false);
    expect(inCalls).toEqual([]);
  });

  it('should read in chunks past the request size', async () => {
    const reads: PlayerNameReads = new Map(Array.from({ length: 450 }, (_, i) => [`p${i}`, 't']));
    const { db, inCalls } = playersDb([]);
    await playerNamesChangedSince(db, reads, 'L1', 'S');
    expect(inCalls.map((ids) => ids.length)).toEqual([200, 200, 50]);
  });

  it('should throw with the league and season on a read error', async () => {
    const { db } = playersDb([], { message: 'boom' });
    await expect(playerNamesChangedSince(db, new Map([['p1', 't1']]), 'L1', 'Spring')).rejects.toThrow(
      /league=L1 season=Spring.*boom/,
    );
  });
});
