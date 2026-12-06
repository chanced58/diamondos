import type { SupabaseClient } from '@supabase/supabase-js';
import { setLeaguePlayersMayBeMinors } from '../league-minors';

const LEAGUE_ID = '11111111-1111-4111-8111-111111111111';

function fakeDb({ role, platformAdmin = false, updateError = null }: {
  role: 'league_admin' | 'league_manager' | null;
  platformAdmin?: boolean;
  updateError?: { message: string } | null;
}) {
  const updates: Array<[string, unknown, unknown]> = [];
  const db = {
    from(table: string) {
      let pending: unknown = null;
      const builder: Record<string, unknown> = {
        select: () => builder,
        update: (row: unknown) => { pending = row; return builder; },
        eq: (_column: string, value: unknown) => {
          if (pending) updates.push([table, pending, value]);
          return builder;
        },
        maybeSingle: () => {
          if (table === 'league_staff') {
            return Promise.resolve({ data: role ? { role, leagues: { id: LEAGUE_ID, name: 'L' } } : null, error: null });
          }
          if (table === 'user_profiles') return Promise.resolve({ data: { is_platform_admin: platformAdmin }, error: null });
          if (table === 'leagues') return Promise.resolve({ data: { id: LEAGUE_ID, name: 'L' }, error: null });
          return Promise.resolve({ data: null, error: null });
        },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: updateError }).then(resolve),
      };
      return builder;
    },
  };
  return { db: db as unknown as SupabaseClient, updates };
}

describe('setLeaguePlayersMayBeMinors', () => {
  it('should save for a league admin', async () => {
    const { db, updates } = fakeDb({ role: 'league_admin' });
    const result = await setLeaguePlayersMayBeMinors(db, 'admin-1', { leagueId: LEAGUE_ID, playersMayBeMinors: false });
    expect(result).toEqual({ ok: true, data: { playersMayBeMinors: false } });
    expect(updates).toEqual([['leagues', { players_may_be_minors: false }, LEAGUE_ID]]);
  });

  it('should refuse a league manager', async () => {
    const { db, updates } = fakeDb({ role: 'league_manager' });
    const result = await setLeaguePlayersMayBeMinors(db, 'mgr-1', { leagueId: LEAGUE_ID, playersMayBeMinors: false });
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(updates).toEqual([]);
  });

  it('should save for a platform admin', async () => {
    const { db, updates } = fakeDb({ role: null, platformAdmin: true });
    const result = await setLeaguePlayersMayBeMinors(db, 'pa-1', { leagueId: LEAGUE_ID, playersMayBeMinors: true });
    expect(result).toEqual({ ok: true, data: { playersMayBeMinors: true } });
    expect(updates).toHaveLength(1);
  });

  it('should reject a non-boolean answer', async () => {
    const { db } = fakeDb({ role: 'league_admin' });
    const result = await setLeaguePlayersMayBeMinors(db, 'admin-1', { leagueId: LEAGUE_ID, playersMayBeMinors: 'no' });
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('should report a failed save', async () => {
    const { db } = fakeDb({ role: 'league_admin', updateError: { message: 'boom' } });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await setLeaguePlayersMayBeMinors(db, 'admin-1', { leagueId: LEAGUE_ID, playersMayBeMinors: false });
    expect(result).toMatchObject({ ok: false, code: 'failed' });
  });
});
