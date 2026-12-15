import { getClockHeldEvents, reconcileGameLifecycle, syncWithSupabase } from '../sync-engine';

const SERVER_NOW = Date.parse('2026-11-11T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const mockStorage = new Map<string, string>();
const mockChanges: Record<string, unknown> = {};
const mockUpsert = jest.fn();
const mockDeleteIn = jest.fn(async (..._args: unknown[]) => ({ error: null }));
let mockPushResult: unknown;
// Local opponent lineup tombstones: id -> game.
const mockOppTombstones = new Map<string, string>();
jest.mock('../../db', () => ({ database: {
  get: () => ({ query: () => ({
    fetch: async () => [],
    unsafeFetchRaw: async () => [...mockOppTombstones].map(([id, game_remote_id]) => ({ id, game_remote_id })),
  }) }),
  localStorage: {
    get: async (key: string) => mockStorage.get(key),
    set: async (key: string, value: string) => { mockStorage.set(key, value); },
  },
} }));
const mockDirtyLineupGames = new Set<string>();
const mockPushLineupsForGame = jest.fn();
const mockGoneGames = new Set<string>();
jest.mock('../lineup-sync', () => ({
  getDirtyLineupState: async () => ({ dirtyGameIds: new Set(mockDirtyLineupGames), localEditedAtMsByGame: new Map() }),
  getDirtyLineupRowIds: async (_database: unknown, gameIds: string[]) =>
    gameIds.flatMap((gameId) => (mockDirtyLineupGames.has(gameId) ? [`wdb-lineup-${gameId}`] : [])),
  pushLineupsForGame: (...args: unknown[]) => mockPushLineupsForGame(...args),
  applyServerLineupSnapshot: jest.fn(),
  gamesWaitingOnGuests: async () => new Set(),
}));
jest.mock('@nozbe/watermelondb/sync', () => ({
  synchronize: async (options: { pushChanges: (args: unknown) => Promise<unknown> }) => {
    mockPushResult = await options.pushChanges({ changes: mockChanges });
  },
}));
jest.mock('../../lib/supabase', () => ({ getSupabaseClient: () => ({
  from: () => ({
    upsert: (...args: unknown[]) => mockUpsert(...args),
    delete: () => ({ in: (...args: unknown[]) => mockDeleteIn(...args) }),
    select: () => ({ in: async (_column: string, ids: string[]) => ({
      data: ids.filter((id) => !mockGoneGames.has(id)).map((id) => ({ id })), error: null,
    }) }),
  }),
  rpc: jest.fn(async () => ({ data: [], error: null })),
  auth: { getUser: async () => ({ data: { user: { id: 'coach' } } }) },
}) }));

function row(id: string, game: string, sequence: number, occurredAt: number) {
  return { id: `wdb-${id}`, remote_id: id, game_remote_id: game, sequence_number: sequence, event_type: 'pitch_thrown',
    inning: 1, is_top_of_inning: true, payload: '{}', occurred_at: occurredAt, created_by: 'coach', device_id: 'device' };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  mockPushResult = undefined;
  mockDirtyLineupGames.clear();
  mockGoneGames.clear();
  mockOppTombstones.clear();
  mockPushLineupsForGame.mockImplementation(async () => 'pushed');
  for (const key of Object.keys(mockChanges)) delete mockChanges[key];
  // The server: refuse any batch holding an event more than a day ahead, as the trigger does.
  mockUpsert.mockImplementation(async (rows: Array<{ occurred_at: string }>) => (
    rows.some((event) => Date.parse(event.occurred_at) > SERVER_NOW + DAY)
      ? { error: { code: 'P0001', hint: 'device_clock_ahead', details: String(SERVER_NOW), message: 'game_events.occurred_at (...) is more than 24h ahead' } }
      : { error: null }
  ));
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => { jest.restoreAllMocks(); });

it('should push the healthy events, hold the future-dated one on the device and record it for the scorer', async () => {
  mockChanges.game_events = { created: [
    row('pitch-1', 'g1', 1, SERVER_NOW), row('fast', 'g1', 2, SERVER_NOW + 3 * DAY), row('other-game', 'g2', 1, SERVER_NOW),
  ] };

  await syncWithSupabase();

  const pushed = mockUpsert.mock.calls.map(([rows]) => (rows as Array<{ id: string }>).map((event) => event.id));
  expect(pushed[pushed.length - 1]).toEqual(['pitch-1', 'other-game']);
  expect(mockPushResult).toEqual({ experimentalRejectedIds: { game_events: ['wdb-fast'] } });
  expect(await getClockHeldEvents()).toEqual([{ gameId: 'g1', eventId: 'fast' }]);
});

it('should clear the register once nothing is held', async () => {
  mockStorage.set('sync.clockHeldEvents', JSON.stringify([{ gameId: 'g1', eventId: 'fast' }]));
  mockChanges.game_events = { created: [row('fast', 'g1', 2, SERVER_NOW)] };

  await syncWithSupabase();

  expect(mockPushResult).toBeUndefined();
  expect(await getClockHeldEvents()).toEqual([]);
});

it('should not finalize a game while its events are held', async () => {
  mockStorage.set('sync.clockHeldEvents', JSON.stringify([{ gameId: 'g1', eventId: 'fast' }]));
  const fetchMock = jest.fn();
  const supabase = { from: jest.fn() };
  jest.spyOn(jest.requireMock('../../db').database, 'get').mockReturnValue({ query: () => ({ fetch: async () => [
    { eventType: 'game_end', remoteId: 'g1-end', gameRemoteId: 'g1', payload: {} },
  ] }) });
  const games = { select: () => games, in: async () => ({ data: [{ id: 'g1', status: 'in_progress', result_source: null }], error: null }) };
  supabase.from.mockReturnValue(games);
  const originalFetch = global.fetch;
  global.fetch = fetchMock as unknown as typeof fetch;
  try {
    await reconcileGameLifecycle(supabase as never, 'https://app.test');
  } finally {
    global.fetch = originalFetch;
  }
  expect(fetchMock).not.toHaveBeenCalled();
  expect(supabase.from).toHaveBeenCalledTimes(1);
});

it('should treat an unreadable register as empty', async () => {
  mockStorage.set('sync.clockHeldEvents', '[{"gameId":1}]');
  expect(await getClockHeldEvents()).toEqual([]);
});

it('should upload the other games and hold a game the server refuses under RLS, without failing the cycle', async () => {
  // A game this account can no longer score (deleted, or a team it left).
  mockUpsert.mockImplementation(async (rows: Array<{ game_id: string }>) => (
    rows.some((event) => event.game_id === 'gone')
      ? { error: { code: '42501', message: 'new row violates row-level security policy for table "game_events"' } }
      : { error: null }
  ));
  mockChanges.game_events = { created: [
    row('stuck', 'gone', 1, SERVER_NOW), row('pitch-1', 'g1', 1, SERVER_NOW), row('pitch-2', 'g1', 2, SERVER_NOW),
  ] };

  await syncWithSupabase();

  const pushed = mockUpsert.mock.calls.map(([rows]) => (rows as Array<{ id: string }>).map((event) => event.id));
  expect(pushed).toContainEqual(['pitch-1', 'pitch-2']);
  expect(mockPushResult).toEqual({ experimentalRejectedIds: { game_events: ['wdb-stuck'] } });
  expect(await getClockHeldEvents()).toEqual([]);
});

it('should hold a refused game\'s lineup edits with its events and still push the other game\'s lineup', async () => {
  mockUpsert.mockImplementation(async (rows: Array<{ game_id?: string }>) => (
    rows.some((event) => event.game_id === 'gone')
      ? { error: { code: '42501', message: 'new row violates row-level security policy for table "game_events"' } }
      : { error: null }
  ));
  // The server would refuse the refused game's lineup replace too.
  mockPushLineupsForGame.mockImplementation(async (_supabase: unknown, _database: unknown, gameId: string) => {
    if (gameId === 'gone') throw new Error('not authorized');
    return 'pushed';
  });
  mockDirtyLineupGames.add('gone');
  mockDirtyLineupGames.add('g1');
  mockChanges.game_events = { created: [row('stuck', 'gone', 1, SERVER_NOW), row('pitch-1', 'g1', 1, SERVER_NOW)] };

  await syncWithSupabase();

  expect(mockPushLineupsForGame.mock.calls.map((call) => call[2])).toEqual(['g1']);
  expect(mockPushResult).toEqual({ experimentalRejectedIds: {
    game_events: ['wdb-stuck'],
    game_lineups: ['wdb-lineup-gone'],
  } });
});

it('should not start or finalize a game while the server refuses some of its events', async () => {
  mockUpsert.mockImplementation(async (rows: Array<{ game_id: string }>) => (
    rows.some((event) => event.game_id === 'gone')
      ? { error: { code: '42501', message: 'new row violates row-level security policy for table "game_events"' } }
      : { error: null }
  ));
  mockChanges.game_events = { created: [row('stuck', 'gone', 5, SERVER_NOW)] };
  await syncWithSupabase();

  const fetchMock = jest.fn();
  const supabase = { from: jest.fn(), rpc: jest.fn() };
  jest.spyOn(jest.requireMock('../../db').database, 'get').mockReturnValue({ query: () => ({ fetch: async () => [
    { eventType: 'game_start', remoteId: 'gone-start', gameRemoteId: 'gone', sequenceNumber: 1, payload: {} },
    { eventType: 'game_end', remoteId: 'gone-end', gameRemoteId: 'gone', sequenceNumber: 4, payload: {} },
  ] }) });
  const games = { select: () => games, in: async () => ({ data: [{ id: 'gone', status: 'scheduled', result_source: null }], error: null }) };
  supabase.from.mockReturnValue(games);
  const originalFetch = global.fetch;
  global.fetch = fetchMock as unknown as typeof fetch;
  try {
    await reconcileGameLifecycle(supabase as never, 'https://app.test');
  } finally {
    global.fetch = originalFetch;
  }
  expect(supabase.rpc).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('should hold every write of a game the server no longer has, lineup-only edits included, without asking the server to take them', async () => {
  mockGoneGames.add('deleted-with-plays');
  mockGoneGames.add('deleted-lineup-only');
  mockDirtyLineupGames.add('deleted-lineup-only');
  mockDirtyLineupGames.add('live');
  mockChanges.game_events = { created: [row('stale', 'deleted-with-plays', 1, SERVER_NOW), row('pitch', 'live', 1, SERVER_NOW)] };

  await expect(syncWithSupabase()).resolves.toBeUndefined();

  const pushed = mockUpsert.mock.calls.flatMap(([rows]) => (rows as Array<{ id: string }>).map((event) => event.id));
  expect(pushed).toEqual(['pitch']);
  expect(mockPushLineupsForGame.mock.calls.map((call) => call[2])).toEqual(['live']);
  expect(mockPushResult).toEqual({ experimentalRejectedIds: {
    game_events: ['wdb-stale'],
    game_lineups: ['wdb-lineup-deleted-lineup-only'],
  } });
});

it('should hold an opponent lineup removal under a game the server no longer shows, and send the others', async () => {
  mockGoneGames.add('hidden');
  mockOppTombstones.set('opp-hidden', 'hidden');
  mockOppTombstones.set('opp-live', 'live');
  mockChanges.opponent_game_lineups = { created: [], updated: [], deleted: ['opp-hidden', 'opp-live'] };

  await expect(syncWithSupabase()).resolves.toBeUndefined();

  expect(mockDeleteIn).toHaveBeenCalledWith('id', ['opp-live']);
  expect(mockPushResult).toEqual({ experimentalRejectedIds: {
    game_events: [],
    opponent_game_lineups: ['opp-hidden'],
  } });
});
