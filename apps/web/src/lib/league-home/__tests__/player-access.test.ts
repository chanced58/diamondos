import type { SupabaseClient } from '@supabase/supabase-js';
import { leaguesUserBelongsTo } from '../player-access';

type Row = Record<string, unknown>;

/** A read-only fake that applies `eq` / `in` filters to in-memory tables. */
function fakeDb(tables: Record<string, Row[]>): SupabaseClient {
  return {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = [];
      const rows = () => (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          filters.push((row) => row[column] === value);
          return builder;
        },
        in: (column: string, values: unknown[]) => {
          filters.push((row) => values.includes(row[column]));
          return builder;
        },
        maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve),
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

const base = {
  user_profiles: [{ id: 'u1', is_platform_admin: false }],
  league_staff: [] as Row[],
  team_members: [] as Row[],
  league_members: [] as Row[],
};

describe('leaguesUserBelongsTo', () => {
  it('should include a league the user holds a staff seat in', async () => {
    const db = fakeDb({ ...base, league_staff: [{ user_id: 'u1', league_id: 'L1', is_active: true }] });
    expect(await leaguesUserBelongsTo(db, 'u1', ['L1', 'L2'])).toEqual(new Set(['L1']));
  });

  it('should include a league through an organization-granted seat', async () => {
    const db = fakeDb({
      ...base,
      league_staff: [{ user_id: 'u1', league_id: 'L2', is_active: true, org_granted: true }],
    });
    expect(await leaguesUserBelongsTo(db, 'u1', ['L2'])).toEqual(new Set(['L2']));
  });

  it('should include a league one of their teams is an active member of', async () => {
    const db = fakeDb({
      ...base,
      team_members: [{ user_id: 'u1', team_id: 'T1', is_active: true }],
      league_members: [{ team_id: 'T1', league_id: 'L1', is_active: true }],
    });
    expect(await leaguesUserBelongsTo(db, 'u1', ['L1'])).toEqual(new Set(['L1']));
  });

  it('should leave out a team membership that is no longer active', async () => {
    const db = fakeDb({
      ...base,
      team_members: [{ user_id: 'u1', team_id: 'T1', is_active: false }],
      league_members: [{ team_id: 'T1', league_id: 'L1', is_active: true }],
    });
    expect(await leaguesUserBelongsTo(db, 'u1', ['L1'])).toEqual(new Set());
  });

  it('should leave out a team that has left the league', async () => {
    const db = fakeDb({
      ...base,
      team_members: [{ user_id: 'u1', team_id: 'T1', is_active: true }],
      league_members: [{ team_id: 'T1', league_id: 'L1', is_active: false }],
    });
    expect(await leaguesUserBelongsTo(db, 'u1', ['L1'])).toEqual(new Set());
  });

  it('should leave out an inactive staff seat', async () => {
    const db = fakeDb({ ...base, league_staff: [{ user_id: 'u1', league_id: 'L1', is_active: false }] });
    expect(await leaguesUserBelongsTo(db, 'u1', ['L1'])).toEqual(new Set());
  });

  it('should give an outsider no leagues', async () => {
    expect(await leaguesUserBelongsTo(fakeDb(base), 'u1', ['L1'])).toEqual(new Set());
  });

  it('should give a platform admin every league asked about', async () => {
    const db = fakeDb({ ...base, user_profiles: [{ id: 'u1', is_platform_admin: true }] });
    expect(await leaguesUserBelongsTo(db, 'u1', ['L1', 'L2'])).toEqual(new Set(['L1', 'L2']));
  });

  it('should ask about no leagues when given none', async () => {
    expect(await leaguesUserBelongsTo(fakeDb(base), 'u1', [])).toEqual(new Set());
  });
});
