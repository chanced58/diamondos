import { getImportHeldGames, syncWithSupabase } from '../sync-engine';

/**
 * A play the phone held while its game was imported from GameChanger, then
 * the import removed: the server's game_import guard and the unique
 * (game_id, sequence_number) key, modeled in memory, against the real push.
 */

const GAME = 'g1';

const mockStorage = new Map<string, string>();
const mockChanges: Record<string, unknown> = {};
let mockPushResult: unknown;
// Sequence numbers the device renumbered, by WatermelonDB id.
const mockRenumbered = new Map<string, number>();

// The server's log of the game: sequence number -> event id.
const mockServerLog = new Map<number, string>();
let mockImported = true;
const mockUpsert = jest.fn();

jest.mock('../../db', () => ({ database: {
  get: () => ({
    query: () => ({ fetch: async () => [], unsafeFetchRaw: async () => [] }),
    find: async (wdbId: string) => ({
      update: async (change: (record: { sequenceNumber: number }) => void) => {
        const record = { sequenceNumber: 0 };
        change(record);
        mockRenumbered.set(wdbId, record.sequenceNumber);
      },
    }),
  }),
  write: async (work: () => Promise<void>) => work(),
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
  synchronize: async (options: { pushChanges: (args: unknown) => Promise<unknown> }) => {
    mockPushResult = await options.pushChanges({ changes: mockChanges });
  },
}));

/** A chainable read: `games` answers which ids exist, `game_events` the log's max or the ids it holds. */
function mockRead(table: string, columns: string) {
  const filters: Record<string, unknown> = {};
  const answer = () => {
    if (table === 'games') return { data: (filters.id as string[]).map((id) => ({ id })), error: null };
    if (columns === 'sequence_number') {
      const max = Math.max(0, ...mockServerLog.keys());
      return { data: max > 0 ? [{ sequence_number: max }] : [], error: null };
    }
    const ids = new Set(filters.id as string[]);
    return {
      data: [...mockServerLog].filter(([, id]) => ids.has(id)).map(([sequence_number, id]) => ({ id, sequence_number })),
      error: null,
    };
  };
  const builder: Record<string, unknown> = {
    eq: () => builder,
    order: () => builder,
    limit: async () => answer(),
    in: async (column: string, values: unknown) => { filters[column] = values; return answer(); },
  };
  return builder;
}

jest.mock('../../lib/supabase', () => ({ getSupabaseClient: () => ({
  from: (table: string) => ({
    upsert: (...args: unknown[]) => mockUpsert(...args),
    select: (columns: string) => mockRead(table, columns),
  }),
  rpc: jest.fn(async () => ({ data: [], error: null })),
  auth: { getUser: async () => ({ data: { user: { id: 'coach' } } }) },
}) }));

/** The server: the guard refuses plays into an imported game, then the unique key applies. */
function serverUpsert(rows: Array<{ id: string; sequence_number: number; event_type: string }>) {
  const fresh = rows.filter((event) => ![...mockServerLog.values()].includes(event.id));
  if (mockImported && fresh.some((event) => event.event_type !== 'game_reset')) {
    return { error: { code: 'P0001', hint: 'game_imported', message: 'This game was imported from GameChanger.' } };
  }
  if (fresh.some((event) => mockServerLog.has(event.sequence_number))) {
    return { error: { code: '23505', message: 'duplicate key value violates unique constraint "game_events_game_id_sequence_number_key"' } };
  }
  for (const event of fresh) mockServerLog.set(event.sequence_number, event.id);
  return { error: null };
}

function heldPlay(sequence: number) {
  return { id: 'wdb-held', remote_id: 'held', game_remote_id: GAME, sequence_number: sequence, event_type: 'pitch_thrown',
    inning: 1, is_top_of_inning: true, payload: '{}', occurred_at: Date.parse('2026-12-01T10:00:00Z'),
    created_by: 'coach', device_id: 'device' };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  mockRenumbered.clear();
  mockServerLog.clear();
  mockPushResult = undefined;
  for (const key of Object.keys(mockChanges)) delete mockChanges[key];
  mockUpsert.mockImplementation(async (rows) => serverUpsert(rows));
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => { jest.restoreAllMocks(); });

it('should hold a play while the game is imported, then renumber it past the removal reset and upload it', async () => {
  // The import: game start, summary, player lines, game end at 1..9.
  for (let sequence = 1; sequence <= 9; sequence++) mockServerLog.set(sequence, `import-${sequence}`);
  mockImported = true;
  mockChanges.game_events = { created: [heldPlay(5)] };

  await syncWithSupabase();

  expect(mockPushResult).toEqual({ experimentalRejectedIds: { game_events: ['wdb-held'] } });
  expect(await getImportHeldGames()).toEqual([{ gameId: GAME, eventCount: 1 }]);

  // A coach removes the import: a game_reset at 10 ends it.
  mockServerLog.set(10, 'removal-reset');
  mockImported = false;

  // The play's old sequence number is taken: one failed cycle renumbers it.
  await expect(syncWithSupabase()).rejects.toMatchObject({ code: '23505' });
  expect(mockRenumbered.get('wdb-held')).toBe(11);
  expect(mockServerLog.get(5)).toBe('import-5');

  mockChanges.game_events = { created: [heldPlay(mockRenumbered.get('wdb-held')!)] };
  await syncWithSupabase();

  expect(mockServerLog.get(11)).toBe('held');
  expect(mockPushResult).toBeUndefined();
  expect(await getImportHeldGames()).toEqual([]);
});
