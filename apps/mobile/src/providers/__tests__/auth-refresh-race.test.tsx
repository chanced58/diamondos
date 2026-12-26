import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { createClient } from '@supabase/supabase-js';
import { AuthProvider, useAuth } from '../AuthProvider';

/**
 * Runs the real Supabase auth client: it starts its refresh timer when it
 * finishes initializing, which can be after the app has left the foreground.
 */
let mockClient: ReturnType<typeof createClient>;
jest.mock('../../lib/supabase', () => ({ getSupabaseClient: () => mockClient }));
jest.mock('../../lib/notifications', () => ({ unregisterPushToken: jest.fn() }));
jest.mock('../../features/teams/me', () => ({ clearCachedMe: jest.fn() }));

const wrapper = ({ children }: { children: React.ReactNode }) => <AuthProvider>{children}</AuthProvider>;
const refreshTimerRuns = () => (mockClient.auth as unknown as { autoRefreshTicker: unknown }).autoRefreshTicker !== null;

let appState: AppStateStatus;
let changeAppState: (state: AppStateStatus) => void;
let releaseStorage: () => void;

beforeEach(() => {
  appState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, listener: (state: AppStateStatus) => void) => {
    changeAppState = (state) => {
      appState = state;
      listener(state);
    };
    return { remove: () => {} };
  }) as unknown as typeof AppState.addEventListener);
  Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => appState });

  const storageReady = new Promise<void>((resolve) => { releaseStorage = resolve; });
  mockClient = createClient('http://localhost:9', 'anon', {
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storage: {
        getItem: async () => { await storageReady; return null; },
        setItem: async () => {},
        removeItem: async () => {},
      },
    },
  });
});
afterEach(async () => {
  await mockClient.auth.stopAutoRefresh();
  jest.restoreAllMocks();
});

/** Lets the client finish initializing, with time for a late timer to start. */
async function finishInitializing() {
  const { result } = view;
  await act(async () => releaseStorage());
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
}
let view: { result: { current: ReturnType<typeof useAuth> } };

describe('token refresh while the auth client initializes', () => {
  it('should stay off when the app leaves the foreground first', async () => {
    view = renderHook(() => useAuth(), { wrapper });
    changeAppState('background');
    await finishInitializing();
    expect(refreshTimerRuns()).toBe(false);
  });

  it('should stay off when the app starts in the background, then start on the first return', async () => {
    appState = 'background';
    view = renderHook(() => useAuth(), { wrapper });
    await finishInitializing();
    expect(refreshTimerRuns()).toBe(false);
    changeAppState('active');
    await waitFor(() => expect(refreshTimerRuns()).toBe(true));
  });

  it('should run when the app stays in the foreground', async () => {
    view = renderHook(() => useAuth(), { wrapper });
    await finishInitializing();
    expect(refreshTimerRuns()).toBe(true);
  });
});
