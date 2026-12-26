import { act, renderHook, waitFor } from '@testing-library/react-native';

const mockTriggerSync = jest.fn(async () => {});
jest.mock('../../../providers/SyncProvider', () => ({ useSyncContext: () => ({ triggerSync: mockTriggerSync }) }));

// Focus runs the effect; unmounting stands in for leaving the tab.
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return { __esModule: true, useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
});

// The phone's copy of the team's games, by server id.
let mockLocalGames: Record<string, Record<string, unknown>> = {};
jest.mock('../../../db', () => ({
  database: {
    get: () => ({
      query: (...clauses: { left: string; comparison: { right: { value: unknown } } }[]) => ({
        fetch: async () => {
          const wanted = Object.fromEntries(clauses.map((c) => [c.left, c.comparison.right.value]));
          return Object.values(mockLocalGames)
            .filter((g) => g.remote_id === wanted.remote_id && g.team_id === wanted.team_id)
            .map((_raw) => ({ _raw }));
        },
      }),
    }),
  },
}));
const mockRequestDeletionCheck = jest.fn();
jest.mock('../../../sync/sync-engine', () => ({
  requestDeletionCheck: () => mockRequestDeletionCheck(),
  mapGame: (row: Record<string, unknown>) => ({
    ...row, remote_id: row.id, scheduled_at: Date.parse(row.scheduled_at as string),
  }),
}));

let mockOnStatus: (status: string) => void = () => {};
type Change = { eventType: string; new: Record<string, unknown>; old: Record<string, unknown> };
const mockOnChange: Record<string, (change: Change) => void> = {};
const mockOn = jest.fn();
const mockRemoveChannel = jest.fn();
jest.mock('../../../lib/supabase', () => ({
  getSupabaseClient: () => ({
    channel: () => {
      const channel = {
        on: (event: string, filter: { event: string }, callback: (change: Change) => void) => {
          mockOn(event, filter);
          mockOnChange[filter.event] = callback;
          return channel;
        },
        subscribe: (callback: (status: string) => void) => {
          mockOnStatus = callback;
          return channel;
        },
      };
      return channel;
    },
    removeChannel: mockRemoveChannel,
  }),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { useScheduleSync } = require('../use-schedule-sync');

const serverRow = {
  id: 'g1', team_id: 't1', opponent_name: 'Eagles', scheduled_at: '2026-12-27T00:00:00+00:00', time_zone: 'America/Boise',
  status: 'scheduled', tournament_id: null, location_type: 'home', neutral_home_team: null, venue_name: 'Field 2',
  home_score: 0, away_score: 0, current_inning: 1, updated_at: '1',
};
const localRow = { ...serverRow, remote_id: 'g1', scheduled_at: Date.parse(serverRow.scheduled_at) };
const update = (changes: Record<string, unknown> = {}) =>
  act(async () => mockOnChange.UPDATE({ eventType: 'UPDATE', new: { ...serverRow, ...changes }, old: {} }));
const insert = () => act(async () => mockOnChange.INSERT({ eventType: 'INSERT', new: serverRow, old: {} }));
const remove = (id: string) => act(async () => mockOnChange.DELETE({ eventType: 'DELETE', new: {}, old: { id } }));

beforeEach(() => {
  jest.clearAllMocks();
  mockLocalGames = {};
});

it('should sync once the tab is open and listening for game changes', () => {
  renderHook(() => useScheduleSync('t1'));
  expect(mockOn).toHaveBeenCalledWith('postgres_changes', expect.objectContaining({ table: 'games', filter: 'team_id=eq.t1' }));

  act(() => mockOnStatus('SUBSCRIBED'));

  expect(mockTriggerSync).toHaveBeenCalledTimes(1);
});

it('should sync when a game of the team is added or changed', async () => {
  renderHook(() => useScheduleSync('t1'));

  await insert();
  expect(mockTriggerSync).toHaveBeenCalledTimes(1);

  mockLocalGames = { g1: localRow };
  await update({ scheduled_at: '2026-12-27T02:00:00+00:00' });
  expect(mockTriggerSync).toHaveBeenCalledTimes(2);
});

it("should ignore an update that changes nothing shown, such as the sync's own lineup push", async () => {
  mockLocalGames = { g1: localRow };
  renderHook(() => useScheduleSync('t1'));

  await update({ updated_at: '2' });
  await update({ updated_at: '3' });

  expect(mockTriggerSync).not.toHaveBeenCalled();
});

it('should not loop when every sync updates a game and then fails', async () => {
  // The phone's copy stays different (it holds its own play), so only the row last seen can tell an echo.
  mockLocalGames = { g1: { ...localRow, status: 'in_progress' } };
  let echoes = 0;
  mockTriggerSync.mockImplementation(async () => {
    if (++echoes < 10) mockOnChange.UPDATE({ eventType: 'UPDATE', new: { ...serverRow, updated_at: String(echoes) }, old: {} });
  });
  renderHook(() => useScheduleSync('t1'));

  act(() => mockOnStatus('SUBSCRIBED'));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });

  // Opening the tab, then the one version of the row it had not seen.
  expect(mockTriggerSync).toHaveBeenCalledTimes(2);
  mockTriggerSync.mockImplementation(async () => {});
});

it("should check for deleted games at once when one of the team's is deleted", async () => {
  mockLocalGames = { g1: localRow, other: { ...localRow, remote_id: 'other', team_id: 't2' } };
  renderHook(() => useScheduleSync('t1'));
  // Deletes carry only the id, so they can't be filtered by team.
  expect(mockOn).toHaveBeenCalledWith('postgres_changes', { event: 'DELETE', schema: 'public', table: 'games' });

  await remove('other');
  await remove('unknown');
  expect(mockTriggerSync).not.toHaveBeenCalled();

  await remove('g1');
  await waitFor(() => expect(mockTriggerSync).toHaveBeenCalledTimes(1));
  expect(mockRequestDeletionCheck).toHaveBeenCalledTimes(1);
  expect(mockRequestDeletionCheck.mock.invocationCallOrder[0]).toBeLessThan(mockTriggerSync.mock.invocationCallOrder[0]);
});

it('should still sync, but only once, when live updates cannot connect', () => {
  renderHook(() => useScheduleSync('t1'));

  act(() => mockOnStatus('CHANNEL_ERROR'));
  act(() => mockOnStatus('TIMED_OUT'));

  expect(mockTriggerSync).toHaveBeenCalledTimes(1);
});

it('should stop listening on leaving the tab', () => {
  const { unmount } = renderHook(() => useScheduleSync('t1'));

  unmount();
  mockOnStatus('CLOSED');

  expect(mockRemoveChannel).toHaveBeenCalledTimes(1);
  expect(mockTriggerSync).not.toHaveBeenCalled();
});

it('should do nothing without a team', () => {
  renderHook(() => useScheduleSync(null));
  expect(mockOn).not.toHaveBeenCalled();
});
