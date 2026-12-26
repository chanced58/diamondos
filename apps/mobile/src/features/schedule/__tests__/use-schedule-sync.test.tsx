import { act, renderHook } from '@testing-library/react-native';

const mockTriggerSync = jest.fn(async () => {});
jest.mock('../../../providers/SyncProvider', () => ({ useSyncContext: () => ({ triggerSync: mockTriggerSync }) }));

// Focus runs the effect; unmounting stands in for leaving the tab.
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return { __esModule: true, useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
});

let mockOnStatus: (status: string) => void = () => {};
let mockOnChange: () => void = () => {};
const mockOn = jest.fn();
const mockRemoveChannel = jest.fn();
jest.mock('../../../lib/supabase', () => ({
  getSupabaseClient: () => ({
    channel: () => {
      const channel = {
        on: (event: string, filter: unknown, callback: () => void) => {
          mockOn(event, filter);
          mockOnChange = callback;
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

beforeEach(() => jest.clearAllMocks());

it('should sync once the tab is open and listening for game changes', () => {
  renderHook(() => useScheduleSync('t1'));
  expect(mockOn).toHaveBeenCalledWith('postgres_changes', expect.objectContaining({ table: 'games', filter: 'team_id=eq.t1' }));

  act(() => mockOnStatus('SUBSCRIBED'));

  expect(mockTriggerSync).toHaveBeenCalledTimes(1);
});

it('should sync when a game of the team is added or changed', () => {
  renderHook(() => useScheduleSync('t1'));
  act(() => mockOnStatus('SUBSCRIBED'));

  act(() => mockOnChange());

  expect(mockTriggerSync).toHaveBeenCalledTimes(2);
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
