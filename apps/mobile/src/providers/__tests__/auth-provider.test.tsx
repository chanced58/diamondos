import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AuthProvider, useAuth } from '../AuthProvider';
import { unregisterPushToken } from '../../lib/notifications';
import { clearCachedMe } from '../../features/teams/me';

const mockStartAutoRefresh = jest.fn(async () => {});
const mockStopAutoRefresh = jest.fn(async () => {});
const mockSignOut = jest.fn(async () => ({ error: null }));

jest.mock('../../lib/supabase', () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: jest.fn() } } }),
      signOut: () => mockSignOut(),
      startAutoRefresh: () => mockStartAutoRefresh(),
      stopAutoRefresh: () => mockStopAutoRefresh(),
    },
  }),
}));
jest.mock('../../lib/notifications', () => ({ unregisterPushToken: jest.fn() }));
jest.mock('../../features/teams/me', () => ({ clearCachedMe: jest.fn() }));

const wrapper = ({ children }: { children: React.ReactNode }) => <AuthProvider>{children}</AuthProvider>;

describe('AuthProvider signOut', () => {
  beforeEach(() => jest.clearAllMocks());

  it('cleans up the device before ending the session', async () => {
    const order: string[] = [];
    (unregisterPushToken as jest.Mock).mockImplementation(async () => { order.push('push'); });
    (clearCachedMe as jest.Mock).mockImplementation(async () => { order.push('me'); });
    mockSignOut.mockImplementation(async () => { order.push('signOut'); return { error: null }; });

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await result.current.signOut(); });

    expect(order).toEqual(['push', 'me', 'signOut']);
  });

  it('still signs out when the cleanup hangs on a bad network', async () => {
    (unregisterPushToken as jest.Mock).mockReturnValue(new Promise(() => {}));
    (clearCachedMe as jest.Mock).mockResolvedValue(undefined);

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    jest.useFakeTimers();
    try {
      let done = false;
      act(() => { void result.current.signOut().then(() => { done = true; }); });
      await act(async () => { jest.advanceTimersByTime(5_000); });
      await waitFor(() => expect(done).toBe(true));
      expect(mockSignOut).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('AuthProvider token refresh', () => {
  it('should refresh tokens only while the app is active', async () => {
    jest.clearAllMocks();
    let onChange: (state: AppStateStatus) => void = () => {};
    const remove = jest.fn();
    const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, listener: typeof onChange) => {
      onChange = listener;
      return { remove };
    }) as unknown as typeof AppState.addEventListener);

    const { result, unmount } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    // Only the changes count here; auth-refresh-race.test.tsx covers startup.
    mockStopAutoRefresh.mockClear();
    onChange('inactive');
    onChange('background');
    expect(mockStopAutoRefresh).toHaveBeenCalledTimes(2);
    expect(mockStartAutoRefresh).not.toHaveBeenCalled();
    onChange('active');
    expect(mockStartAutoRefresh).toHaveBeenCalledTimes(1);

    unmount();
    expect(remove).toHaveBeenCalled();
    spy.mockRestore();
  });
});
