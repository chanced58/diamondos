import type { ReactNode } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { getOpenChannel, setOpenChannel } from '../open-channel';

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return { __esModule: true, useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
});
let mockUser: { id: string } | null = { id: 'u1' };
jest.mock('../../../providers/AuthProvider', () => ({ useAuth: () => ({ user: mockUser }) }));
const mockMemberships = [{ teamId: 't1', features: ['announcement_channels', 'direct_messages', 'topic_channels'] }];
jest.mock('../../../providers/RoleProvider', () => ({ useRole: () => ({ memberships: mockMemberships }) }));

const mockTriggerSync = jest.fn(async () => {});
jest.mock('../../../providers/SyncProvider', () => ({ useSyncContext: () => ({ triggerSync: mockTriggerSync }) }));
let mockLocalChannels: string[] = [];
jest.mock('../../../db', () => ({
  database: { get: () => ({ query: () => ({ fetch: async () => mockLocalChannels.map((remoteId) => ({ remoteId })) }) }) },
}));

const mockRpc = jest.fn();
const mockListeners: Record<string, () => void> = {};
let mockOnStatus: (status: string) => void = () => {};
const mockRemoveChannel = jest.fn();
jest.mock('../../../lib/supabase', () => ({
  getSupabaseClient: () => ({
    rpc: (...args: unknown[]) => mockRpc(...args),
    channel: () => {
      const channel = {
        on: (_type: string, filter: { table: string }, callback: () => void) => {
          mockListeners[filter.table] = callback;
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
const { useChannelOpen, useUnread, useUnreadRealtime } = require('../use-unread');

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const calls = (name: string) => mockRpc.mock.calls.filter(([fn]) => fn === name).length;

let answer: { data: unknown; error: unknown };
let onAppState: (status: AppStateStatus) => void;
beforeEach(() => {
  jest.clearAllMocks();
  mockUser = { id: 'u1' };
  setOpenChannel(null);
  mockLocalChannels = ['a'];
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  answer = { data: [{ channel_id: 'a', team_id: 't1', channel_type: 'announcement', unread: 2 }], error: null };
  mockRpc.mockImplementation(async (name: string) => (name === 'unread_channel_counts' ? answer : { data: null, error: null }));
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    onAppState = listener as typeof onAppState;
    return { remove: jest.fn() } as never;
  });
});

const live = () => renderHook(() => { useUnreadRealtime(); return useUnread(); }, { wrapper });

it('should count unread messages', async () => {
  const { result } = renderHook(() => useUnread(), { wrapper });
  await waitFor(() => expect(result.current.badge).toBe(2));
  expect(result.current.channelIds.has('a')).toBe(true);
});

it('should show nothing when the counts fail to load', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  answer = { data: null, error: { message: 'down' } };
  const { result } = renderHook(() => useUnread(), { wrapper });
  await waitFor(() => expect(calls('unread_channel_counts')).toBe(1));
  expect(result.current.badge).toBe(0);
  warn.mockRestore();
});

it('should ask for nothing when signed out', () => {
  mockUser = null;
  live();
  expect(mockRpc).not.toHaveBeenCalled();
  expect(mockListeners.messages).toBeUndefined();
});

it('should count again once for a burst of messages', async () => {
  const { result } = live();
  await waitFor(() => expect(result.current.badge).toBe(2));
  answer = { data: [{ channel_id: 'a', team_id: 't1', channel_type: 'announcement', unread: 5 }], error: null };

  act(() => { mockListeners.messages(); mockListeners.messages(); mockListeners.messages(); });

  await waitFor(() => expect(result.current.badge).toBe(5), { timeout: 3000 });
  expect(calls('unread_channel_counts')).toBe(2);
  expect(calls('mark_channel_read')).toBe(0);
});

it('should mark the open conversation read before counting again', async () => {
  const { result } = live();
  await waitFor(() => expect(result.current.badge).toBe(2));
  setOpenChannel('a');
  mockRpc.mockClear();

  act(() => mockListeners.messages());

  await waitFor(() => expect(calls('unread_channel_counts')).toBe(1), { timeout: 3000 });
  expect(mockRpc.mock.calls).toEqual([['mark_channel_read', { p_channel_id: 'a' }], ['unread_channel_counts']]);
});

it('should count again, without marking anything, when a channel is read elsewhere', async () => {
  const { result } = live();
  await waitFor(() => expect(result.current.badge).toBe(2));
  setOpenChannel('a');
  answer = { data: [], error: null };

  act(() => mockListeners.channel_members());

  await waitFor(() => expect(result.current.badge).toBe(0), { timeout: 3000 });
  // Marking here would change the row again, and loop.
  expect(calls('mark_channel_read')).toBe(0);
});

it('should catch up on reconnecting and on returning to the app', async () => {
  const { result } = live();
  await waitFor(() => expect(result.current.badge).toBe(2));

  act(() => mockOnStatus('SUBSCRIBED'));
  await waitFor(() => expect(calls('unread_channel_counts')).toBe(2), { timeout: 3000 });
  act(() => onAppState('active'));
  await waitFor(() => expect(calls('unread_channel_counts')).toBe(3), { timeout: 3000 });
});

it('should mark a channel read on opening it, and forget it on leaving', async () => {
  const { unmount } = renderHook(() => useChannelOpen('a'), { wrapper });

  await waitFor(() => expect(mockRpc).toHaveBeenCalledWith('mark_channel_read', { p_channel_id: 'a' }));
  expect(getOpenChannel()).toBe('a');
  unmount();
  expect(getOpenChannel()).toBeNull();
});

it('should keep the newly opened channel when the one before it is left afterwards', () => {
  const first = renderHook(() => useChannelOpen('a'), { wrapper });
  renderHook(() => useChannelOpen('b'), { wrapper });
  first.unmount();
  expect(getOpenChannel()).toBe('b');
});

it('should mark a message read when the conversation is left right after it arrives', async () => {
  const { result } = live();
  await waitFor(() => expect(result.current.badge).toBe(2));
  setOpenChannel('a');

  act(() => mockListeners.messages());
  setOpenChannel(null);

  await waitFor(() => expect(mockRpc).toHaveBeenCalledWith('mark_channel_read', { p_channel_id: 'a' }), { timeout: 3000 });
});

it('should bring in a conversation the phone does not have yet, once', async () => {
  const { result } = live();
  await waitFor(() => expect(result.current.badge).toBe(2));
  expect(mockTriggerSync).not.toHaveBeenCalled();

  answer = { data: [{ channel_id: 'new-dm', team_id: 't1', channel_type: 'direct', unread: 1 }], error: null };
  act(() => mockListeners.messages());
  await waitFor(() => expect(mockTriggerSync).toHaveBeenCalledTimes(1), { timeout: 3000 });

  // Another message in it, before the sync has brought it in.
  answer = { data: [{ channel_id: 'new-dm', team_id: 't1', channel_type: 'direct', unread: 2 }], error: null };
  act(() => mockListeners.messages());
  await waitFor(() => expect(result.current.badge).toBe(2), { timeout: 3000 });
  expect(mockTriggerSync).toHaveBeenCalledTimes(1);
});
