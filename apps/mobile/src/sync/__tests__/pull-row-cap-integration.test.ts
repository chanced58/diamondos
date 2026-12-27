import { syncWithSupabase } from '../sync-engine';

/**
 * The pull against a server that, like PostgREST, never answers more than
 * 1,000 rows per request. A device that keeps only the first page opens a live
 * game several pitches behind, and no later pull goes back for the rest.
 */
const SERVER_ROW_CAP = 1000;
const TEAM = 'team-1';
const GAME = 'game-1';
const CHECKPOINT = Date.parse('2026-12-20T00:00:00Z');

type Row = Record<string, unknown>;
const mockTables: Record<string, Row[]> = {};
const mockStorage = new Map<string, string>();
let mockLastPulledAt: number | null = null;
let mockLocalChannels: Row[] = [];
let mockLocalMessages: Row[] = [];
let mockFailTable: string | null = null;
let mockPulled: { changes: Record<string, { updated: Row[]; deleted: string[] }> } | undefined;

jest.mock('../../db', () => ({ database: {
  get: (table: string) => ({ query: () => ({ fetch: async () => (table === 'channels' ? mockLocalChannels : table === 'messages' ? mockLocalMessages : []), unsafeFetchRaw: async () => [] }) }),
  localStorage: {
    get: async (key: string) => mockStorage.get(key),
    set: async (key: string, value: string) => { mockStorage.set(key, value); },
  },
} }));
jest.mock('../lineup-sync', () => ({
  getDirtyLineupState: async () => ({ dirtyGameIds: new Set(), localEditedAtMsByGame: new Map() }),
  getDirtyLineupRowIds: async () => [],
  pushLineupsForGame: jest.fn(),
  applyServerLineupSnapshot: jest.fn(),
  gamesWaitingOnGuests: async () => new Set(),
}));
jest.mock('@nozbe/watermelondb/sync', () => ({
  synchronize: async (options: {
    pullChanges: (args: unknown) => Promise<typeof mockPulled>;
    onDidPullChanges: () => Promise<void>;
  }) => {
    mockPulled = await options.pullChanges({ lastPulledAt: mockLastPulledAt, migration: null });
    await options.onDidPullChanges();
  },
}));

// The one mirrored table with no `id`: its key is (league_id, player_id).
// Naming a column it lacks is refused, as Postgres does, rows or no rows.
const mockColumns: Record<string, string[]> = { league_players: ['league_id', 'player_id', 'registered_at'] };

function mockQuery(source: Row[], table: string) {
  let rows = [...source];
  let limit = SERVER_ROW_CAP;
  let missing: string | null = null;
  let byParent = false;
  const orderBy: string[] = [];
  const check = (column: string) => { if (mockColumns[table] && !mockColumns[table].includes(column)) missing = column; };
  const keep = (test: (row: Row) => boolean) => { rows = rows.filter(test); return builder; };
  const builder = {
    select: () => builder,
    in: (column: string, values: unknown[]) => { byParent = true; return keep((r) => values.includes(r[column])); },
    eq: (column: string, value: unknown) => (column.includes('.') ? builder : keep((r) => r[column] === value)),
    gt: (column: string, value: string) => { check(column); return keep((r) => String(r[column]) > value); },
    // Only the two-column keyset form: a.gt.X,and(a.eq.X,b.gt.Y)
    or: (filter: string) => {
      const [, a, x, b, y] = /^(\w+)\.gt\.([^,]+),and\(\1\.eq\.\2,(\w+)\.gt\.([^)]+)\)$/.exec(filter)!;
      check(a); check(b);
      return keep((r) => String(r[a]) > x || (r[a] === x && String(r[b]) > y));
    },
    gte: (column: string, value: string) => keep((r) => r[column] != null && String(r[column]) >= value),
    order: (column: string) => { check(column); orderBy.push(column); return builder; },
    limit: (n: number) => { limit = Math.min(n, SERVER_ROW_CAP); return builder; },
    then: (resolve: (value: unknown) => unknown) => {
      if (table === mockFailTable && byParent) return Promise.resolve(resolve({ data: null, error: { message: 'offline' } }));
      if (missing) return Promise.resolve(resolve({ data: null, error: { code: '42703', message: `column ${table}.${missing} does not exist` } }));
      const key = (r: Row) => orderBy.map((column) => String(r[column])).join(' ');
      if (orderBy.length > 0) rows.sort((x, y) => (key(x) < key(y) ? -1 : 1));
      return Promise.resolve(resolve({ data: rows.slice(0, limit), error: null }));
    },
  };
  return builder;
}
jest.mock('../../lib/supabase', () => ({ getSupabaseClient: () => ({
  from: (table: string) => mockQuery(mockTables[table] ?? [], table),
  // league_player_identities returns players updated since p_since.
  rpc: (name: string, args?: { p_since: string }) => (name === 'readable_channel_ids'
    ? Promise.resolve({ data: (mockTables.channels ?? []).map((r) => r.id), error: null })
    : name === 'server_time'
    ? Promise.resolve({ data: '2026-12-24T18:00:00Z', error: null })
    : mockQuery((mockTables[name] ?? []).filter((r) => String(r.updated_at) >= args!.p_since), name)),
  auth: { getUser: async () => ({ data: { user: { id: 'coach' } } }) },
}) }));

const events = (count: number): Row[] => Array.from({ length: count }, (_, i) => ({
  id: `event-${String(i).padStart(5, '0')}`, game_id: GAME, sequence_number: i + 1, event_type: 'pitch_thrown', inning: 1,
  is_top_of_inning: true, payload: {}, occurred_at: '2026-12-10T00:00:00Z', synced_at: '2026-12-10T00:00:00Z',
}));

beforeEach(() => {
  mockStorage.clear();
  mockPulled = undefined;
  mockLastPulledAt = null;
  mockLocalChannels = [];
  mockLocalMessages = [];
  mockFailTable = null;
  for (const key of Object.keys(mockTables)) delete mockTables[key];
  mockTables.team_members = [{ team_id: TEAM, user_id: 'coach', is_active: true }];
  mockTables.games = [{ id: GAME, team_id: TEAM, scheduled_at: '2026-12-10T00:00:00Z', updated_at: '2026-12-10T00:00:00Z' }];
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); });

it('should deliver every play on a new device\'s first sync, past the server\'s row limit', async () => {
  mockTables.game_events = events(2142);

  await syncWithSupabase();

  expect(mockPulled?.changes.game_events.updated).toHaveLength(2142);
});

it('should deliver every league player identity past the row limit', async () => {
  mockTables.league_player_identities = Array.from({ length: 1200 }, (_, i) => ({ id: `player-${String(i).padStart(5, '0')}`, updated_at: '2026-12-10T00:00:00Z' }));

  await syncWithSupabase();

  expect(mockPulled?.changes.players.updated).toHaveLength(1200);
});

it('should deliver every league registration, whose table has no id column, past the row limit', async () => {
  mockTables.league_players = Array.from({ length: 2400 }, (_, i) => ({
    league_id: i % 2 === 0 ? 'league-a' : 'league-b', player_id: `player-${String(i).padStart(5, '0')}`, registered_at: '2026-12-10T00:00:00Z',
  }));

  await syncWithSupabase();

  const ids = (mockPulled?.changes.league_players.updated ?? []).map((row) => row.id);
  expect(new Set(ids).size).toBe(2400);
  expect(ids).toHaveLength(2400);
});

it('should re-read a team once on a device whose first sync was cut short by an earlier version', async () => {
  // What the earlier version recorded: the team counts as fully synced, and
  // the checkpoint is past every play it never received.
  mockStorage.set('sync.knownTeamIds', JSON.stringify([TEAM]));
  mockLastPulledAt = CHECKPOINT;
  mockTables.game_events = events(2142);

  await syncWithSupabase();
  expect(mockPulled?.changes.game_events.updated).toHaveLength(2142);

  await syncWithSupabase();
  expect(mockPulled?.changes.game_events.updated).toHaveLength(0);
});

it('should re-read league registrations and identities once on such a device too', async () => {
  mockStorage.set('sync.knownTeamIds', JSON.stringify([TEAM]));
  mockLastPulledAt = CHECKPOINT;
  mockTables.league_players = [{ league_id: 'league-a', player_id: 'p1', registered_at: '2026-12-10T00:00:00Z' }];
  mockTables.league_player_identities = [{ id: 'p1', updated_at: '2026-12-10T00:00:00Z' }];

  await syncWithSupabase();
  expect(mockPulled?.changes.league_players.updated).toHaveLength(1);
  expect(mockPulled?.changes.players.updated).toHaveLength(1);

  await syncWithSupabase();
  expect(mockPulled?.changes.league_players.updated).toHaveLength(0);
  expect(mockPulled?.changes.players.updated).toHaveLength(0);
});

it('should re-read the players of league-owned opponent teams once on such a device too', async () => {
  // No team_id on the opponent team, so the team backfill never reaches it.
  mockStorage.set('sync.knownTeamIds', JSON.stringify([TEAM]));
  mockLastPulledAt = CHECKPOINT;
  mockTables.opponent_teams = [{ id: 'league-opponent', team_id: null, league_id: 'league-a' }];
  mockTables.opponent_players = [{ id: 'op1', opponent_team_id: 'league-opponent', updated_at: '2026-12-10T00:00:00Z' }];

  await syncWithSupabase();
  expect(mockPulled?.changes.opponent_players.updated.map((row) => row.id)).toEqual(['op1']);

  await syncWithSupabase();
  expect(mockPulled?.changes.opponent_players.updated).toHaveLength(0);
});

describe('a channel the user was added to after the checkpoint', () => {
  // An older channel, touched when the person was added, so the pull returns
  // it, but none of its earlier messages.
  beforeEach(() => {
    mockStorage.set('sync.knownTeamIds.v3', JSON.stringify([TEAM]));
    mockLastPulledAt = CHECKPOINT;
    mockLocalChannels = [{ id: 'old', syncedAt: 1 }];
    mockTables.channels = [
      { id: 'new', team_id: TEAM, channel_type: 'topic', name: 'Pitchers', updated_at: '2026-12-21T00:00:00Z', channel_members: [{ can_post: true }] },
      { id: 'old', team_id: TEAM, channel_type: 'topic', name: 'General', updated_at: '2026-12-01T00:00:00Z', channel_members: [{ can_post: true }] },
    ];
    mockTables.messages = ['new', 'old'].map((channel) => ({
      id: `m-${channel}`, channel_id: channel, sender_id: 'coach', body: 'hi', created_at: '2026-12-10T00:00:00Z', deleted_at: null,
    }));
  });
  const pulled = (table: string) => (mockPulled?.changes[table].updated ?? []).map((row) => row.id);

  it('should arrive with its earlier messages', async () => {
    await syncWithSupabase();
    expect(pulled('channels')).toEqual(['new']);
    expect(pulled('messages')).toEqual(['m-new']);
  });

  it('should wait for the next sync when its messages could not be read', async () => {
    mockFailTable = 'messages';
    await syncWithSupabase();
    expect(pulled('channels')).toEqual([]);

    mockFailTable = null;
    mockLastPulledAt = Date.parse('2026-12-24T18:00:00Z');
    await syncWithSupabase();
    expect(pulled('channels')).toEqual(['new']);
    expect(pulled('messages')).toEqual(['m-new']);
  });

  it('should take a channel the user was removed from off the phone, messages included', async () => {
    mockTables.channels = mockTables.channels.filter((r) => r.id === 'old');
    mockLocalChannels = ['old', 'x', 'y', 'z'].map((id) => ({ id, syncedAt: 1 }));
    mockLocalMessages = [{ id: 'm-x', channelRemoteId: 'x' }];
    await syncWithSupabase();
    expect(mockPulled?.changes.channels.deleted).toEqual(['x', 'y', 'z']);
    expect(mockPulled?.changes.messages.deleted).toEqual(['m-x']);
  });
});
