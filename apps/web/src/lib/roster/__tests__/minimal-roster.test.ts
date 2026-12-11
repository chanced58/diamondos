import type { SupabaseClient } from '@supabase/supabase-js';
import { loadMinimalRoster } from '../minimal-roster';

type Rows = Record<string, unknown[]>;

/** A client whose reads answer each table's rows and record every select string. */
function fakeDb(rows: Rows): { db: SupabaseClient; selects: string[] } {
  const selects: string[] = [];
  const db = {
    from(table: string) {
      const chain = {
        select(columns: string) {
          selects.push(columns);
          return chain;
        },
        eq: () => chain,
        in: () => chain,
        order: () => chain,
        then(resolve: (value: { data: unknown[]; error: null }) => unknown) {
          return Promise.resolve({ data: rows[table] ?? [], error: null }).then(resolve);
        },
      };
      return chain;
    },
  };
  return { db: db as unknown as SupabaseClient, selects };
}

const ROWS: Rows = {
  players: [
    { id: 'p1', first_name: 'Jake', last_name: 'Morales', jersey_number: 12, primary_position: 'shortstop', user_id: 'viewer' },
    { id: 'p2', first_name: 'Tyler', last_name: 'Brooks', jersey_number: 7, primary_position: 'pitcher', user_id: 'u2' },
    { id: 'p3', first_name: 'Sam', last_name: 'Whitaker', jersey_number: null, primary_position: null, user_id: null },
  ],
  team_members: [
    { user_id: 'c2', role: 'assistant_coach' },
    { user_id: 'c1', role: 'head_coach' },
    { user_id: 'c3', role: 'assistant_coach' },
  ],
  user_profiles: [
    { id: 'c1', first_name: 'Ana', last_name: 'Ramirez' },
    { id: 'c2', first_name: 'Ben', last_name: 'Zeller' },
    { id: 'c3', first_name: 'Cal', last_name: 'Adams' },
  ],
  parent_player_links: [{ player_id: 'p3' }],
};

describe('loadMinimalRoster', () => {
  it('should never read email or phone columns', async () => {
    const { db, selects } = fakeDb(ROWS);
    await loadMinimalRoster(db, 'team-1', 'viewer');
    expect(selects.length).toBeGreaterThan(0);
    for (const columns of selects) {
      expect(columns).not.toMatch(/email|phone/);
    }
  });

  it('should let the viewer open only their own row and their linked children', async () => {
    const { db } = fakeDb(ROWS);
    const roster = await loadMinimalRoster(db, 'team-1', 'viewer');
    expect(roster.players.map((p) => [p.id, p.canOpen])).toEqual([
      ['p1', true],
      ['p2', false],
      ['p3', true],
    ]);
    expect(roster.players[0]).toEqual({
      id: 'p1',
      firstName: 'Jake',
      lastName: 'Morales',
      jerseyNumber: '12',
      position: 'shortstop',
      canOpen: true,
    });
  });

  it('should list the head coach first, then staff by last name', async () => {
    const { db } = fakeDb(ROWS);
    const roster = await loadMinimalRoster(db, 'team-1', 'viewer');
    expect(roster.staff.map((s) => [s.name, s.role])).toEqual([
      ['Ana Ramirez', 'head_coach'],
      ['Cal Adams', 'assistant_coach'],
      ['Ben Zeller', 'assistant_coach'],
    ]);
  });
});
