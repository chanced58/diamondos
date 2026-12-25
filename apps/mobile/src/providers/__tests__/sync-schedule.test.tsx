import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { SyncProvider, useSyncContext } from '../SyncProvider';
import { syncWithSupabase } from '../../sync/sync-engine';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

type NetState = { isConnected: boolean; isInternetReachable: boolean };
const ONLINE: NetState = { isConnected: true, isInternetReachable: true };
const OFFLINE: NetState = { isConnected: false, isInternetReachable: false };

const mockEnv = {
  net: ONLINE as NetState,
  netFails: false,
  netListener: (_state: NetState) => {},
  /** What supabase.auth.getUser() resolves to. */
  user: { data: { user: { id: 'u1' } as { id: string } | null }, error: null as { name: string } | null },
  unsynced: 0,
  recentPlays: 0,
  pendingListener: (_count: number) => {},
};

jest.mock('../../sync/sync-engine', () => ({
  syncWithSupabase: jest.fn(),
  getTournamentSyncRejections: async () => [],
  getClockHeldEvents: async () => [],
  getImportHeldGames: async () => [],
}));
jest.mock('../../lib/error-report', () => ({ flushClientErrors: jest.fn(async () => {}), reportClientError: jest.fn() }));
jest.mock('@react-native-community/netinfo', () => ({
  fetch: async () => {
    if (mockEnv.netFails) throw new Error('NetInfo unavailable');
    return mockEnv.net;
  },
  addEventListener: (listener: (state: unknown) => void) => {
    mockEnv.netListener = listener;
    return () => {};
  },
}));
jest.mock('../../lib/supabase', () => ({
  getSupabaseClient: () => ({
    auth: {
      getUser: async () => mockEnv.user,
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  }),
}));
jest.mock('../../db', () => ({
  database: {
    get: () => ({
      query: (clause: unknown) => ({
        // The unsynced query is raw SQL on _status; the recent-play one filters occurred_at.
        fetchCount: async () => (JSON.stringify(clause).includes('occurred_at') ? mockEnv.recentPlays : mockEnv.unsynced),
        observeCount: () => ({
          subscribe: (listener: (count: number) => void) => {
            mockEnv.pendingListener = listener;
            listener(mockEnv.unsynced);
            return { unsubscribe: () => {} };
          },
        }),
      }),
    }),
  },
}));

const sync = syncWithSupabase as jest.Mock;
let appState: AppStateStatus;
let appStateListeners: Array<(state: AppStateStatus) => void>;

/** Advances the clock, letting the promises between timers settle. */
const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
async function setAppState(next: AppStateStatus) {
  appState = next;
  await act(async () => { appStateListeners.forEach((listener) => listener(next)); });
  await advance(0);
}
async function setNet(next: NetState) {
  mockEnv.net = next;
  await act(async () => { mockEnv.netListener(next); });
  await advance(0);
}

/** Mounts the provider and clears the bootstrap sync from the count. */
async function mount() {
  const wrapper = ({ children }: { children: React.ReactNode }) => <SyncProvider>{children}</SyncProvider>;
  const view = renderHook(() => useSyncContext(), { wrapper });
  await advance(0);
  expect(sync).toHaveBeenCalledTimes(1);
  sync.mockClear();
  return view;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  sync.mockReset().mockResolvedValue(undefined);
  Object.assign(mockEnv, { net: ONLINE, netFails: false, user: { data: { user: { id: 'u1' } }, error: null }, unsynced: 0, recentPlays: 0 });
  appState = 'active';
  appStateListeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, listener: (state: AppStateStatus) => void) => {
    appStateListeners.push(listener);
    return { remove: () => { appStateListeners = appStateListeners.filter((l) => l !== listener); } };
  }) as unknown as typeof AppState.addEventListener);
  Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => appState });
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('periodic sync and the app state', () => {
  it.each(['inactive', 'background'] as const)('should not sync while the app is %s, unsynced plays included', async (state) => {
    mockEnv.unsynced = 1;
    await mount();
    await setAppState(state);
    await advance(60 * MINUTE);
    expect(sync).not.toHaveBeenCalled();
  });

  it('should sync exactly once on return, then keep the normal pace', async () => {
    await mount();
    await setAppState('background');
    await advance(10 * MINUTE);
    await setAppState('active');
    await advance(5 * MINUTE - SECOND);
    expect(sync).toHaveBeenCalledTimes(1);
    await advance(SECOND);
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it('should not restart the timer when a sync finishes after the app left the foreground', async () => {
    mockEnv.unsynced = 1;
    await mount();
    let finish = () => {};
    sync.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    await advance(30 * SECOND);
    expect(sync).toHaveBeenCalledTimes(1);
    await setAppState('background');
    await act(async () => finish());
    await advance(60 * MINUTE);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('should stop the timer on unmount', async () => {
    const { unmount } = await mount();
    unmount();
    await advance(60 * MINUTE);
    expect(sync).not.toHaveBeenCalled();
  });
});

describe('unmounting mid-sync', () => {
  it('should not restart the timer when a sync finishes after unmount', async () => {
    mockEnv.unsynced = 1;
    const { unmount } = await mount();
    let finish = () => {};
    sync.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    await advance(30 * SECOND);
    unmount();
    await act(async () => finish());
    await advance(60 * MINUTE);
    expect(sync).toHaveBeenCalledTimes(1);
  });
});

describe('periodic sync pace', () => {
  it('should sync every 30 seconds after a recent play', async () => {
    mockEnv.recentPlays = 3;
    await mount();
    await advance(2 * MINUTE);
    expect(sync).toHaveBeenCalledTimes(4);
  });

  it('should sync every 30 seconds while events are unsynced', async () => {
    mockEnv.unsynced = 1;
    await mount();
    await advance(2 * MINUTE);
    expect(sync).toHaveBeenCalledTimes(4);
  });

  it('should sync every 5 minutes when idle', async () => {
    await mount();
    await advance(5 * MINUTE - SECOND);
    expect(sync).not.toHaveBeenCalled();
    await advance(10 * MINUTE + SECOND);
    expect(sync).toHaveBeenCalledTimes(3);
  });

  it('should slow down once the last play is no longer recent', async () => {
    mockEnv.recentPlays = 1;
    await mount();
    await advance(30 * SECOND);
    mockEnv.recentPlays = 0;
    await advance(30 * SECOND);
    expect(sync).toHaveBeenCalledTimes(2);
    await advance(5 * MINUTE - SECOND);
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it('should speed up at once when an event is recorded during the idle wait', async () => {
    await mount();
    await advance(MINUTE);
    mockEnv.unsynced = 1;
    await act(async () => mockEnv.pendingListener(1));
    await advance(30 * SECOND);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('should keep the timer going while offline without syncing', async () => {
    mockEnv.unsynced = 1;
    await mount();
    mockEnv.net = OFFLINE;
    await advance(2 * MINUTE);
    expect(sync).not.toHaveBeenCalled();
    mockEnv.net = ONLINE;
    await advance(30 * SECOND);
    expect(sync).toHaveBeenCalledTimes(1);
  });
});

describe('a request during a running sync', () => {
  /** Mounts, then leaves a sync running until the returned function is called. */
  async function mountMidSync() {
    const view = await mount();
    let finish = () => {};
    sync.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    await act(async () => { void view.result.current.triggerSync(); });
    await advance(0);
    expect(sync).toHaveBeenCalledTimes(1);
    return { ...view, finish: () => act(async () => finish()) };
  }

  it('should run one follow-up sync for every request made meanwhile, and wait for it', async () => {
    const { result, finish } = await mountMidSync();
    const settled = jest.fn();
    await act(async () => {
      void result.current.triggerSync().then(settled);
      void result.current.triggerSync().then(settled);
    });
    expect(sync).toHaveBeenCalledTimes(1);
    let finishFollowUp = () => {};
    sync.mockReturnValueOnce(new Promise<void>((resolve) => { finishFollowUp = resolve; }));
    await finish();
    await advance(0);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(settled).not.toHaveBeenCalled();
    await act(async () => finishFollowUp());
    await advance(0);
    expect(settled).toHaveBeenCalledTimes(2);
    // Back to the idle pace, with nothing left queued.
    await advance(5 * MINUTE - SECOND);
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it('should not run the follow-up after unmount', async () => {
    const { result, unmount, finish } = await mountMidSync();
    await act(async () => { void result.current.triggerSync(); });
    unmount();
    await finish();
    await advance(MINUTE);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('should not add a second sync when the app returns and the network reconnects together', async () => {
    await mount();
    await setNet(OFFLINE);
    await setAppState('background');
    let finish = () => {};
    sync.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
    mockEnv.net = ONLINE;
    await setAppState('active');
    await setNet(ONLINE);
    await act(async () => finish());
    await advance(MINUTE);
    expect(sync).toHaveBeenCalledTimes(1);
  });
});

describe('a failed connectivity check', () => {
  it('should not end the periodic sync', async () => {
    mockEnv.unsynced = 1;
    await mount();
    mockEnv.netFails = true;
    await advance(MINUTE);
    expect(sync).not.toHaveBeenCalled();
    mockEnv.netFails = false;
    await advance(30 * SECOND);
    expect(sync).toHaveBeenCalledTimes(1);
  });
});

describe('backoff after failed syncs', () => {
  /** The gaps, in seconds, between the next syncs. */
  async function gaps(count: number): Promise<number[]> {
    const found: number[] = [];
    let waited = 0;
    let seen = sync.mock.calls.length;
    while (found.length < count && waited < 1_000) {
      await advance(SECOND);
      waited += 1;
      if (sync.mock.calls.length > seen) {
        found.push(waited);
        seen = sync.mock.calls.length;
        waited = 0;
      }
    }
    return found;
  }

  it('should wait 30 s, 1, 2, then at most 5 minutes, unsynced plays included', async () => {
    mockEnv.unsynced = 1;
    sync.mockRejectedValue(new Error('statement timeout'));
    await mount();
    expect(await gaps(5)).toEqual([30, 60, 120, 300, 300]);
  });

  it('should return to the normal pace after a success', async () => {
    mockEnv.unsynced = 1;
    sync.mockRejectedValueOnce(new Error('x')).mockRejectedValueOnce(new Error('x'));
    await mount();
    expect(await gaps(3)).toEqual([30, 60, 30]);
  });

  it('should start over on a manual sync, which runs at once', async () => {
    mockEnv.unsynced = 1;
    sync.mockRejectedValue(new Error('x'));
    const { result } = await mount();
    await gaps(3);
    sync.mockClear();
    await act(async () => { await result.current.triggerSync(); });
    expect(sync).toHaveBeenCalledTimes(1);
    expect(await gaps(2)).toEqual([30, 60]);
  });

  it('should start over on reconnect, which syncs at once', async () => {
    mockEnv.unsynced = 1;
    sync.mockRejectedValue(new Error('x'));
    await mount();
    await gaps(3);
    await setNet(OFFLINE);
    sync.mockClear();
    await setNet(ONLINE);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(await gaps(2)).toEqual([30, 60]);
  });

  it('should back off when the auth server fails, which getUser returns instead of throwing', async () => {
    mockEnv.unsynced = 1;
    await mount();
    mockEnv.user = { data: { user: null }, error: { name: 'AuthRetryableFetchError' } };
    // Failures at 30 s, 1 min and 2 min; the next try is at 4 min.
    await advance(2 * MINUTE + SECOND);
    mockEnv.user = { data: { user: { id: 'u1' } }, error: null };
    await advance(118 * SECOND);
    expect(sync).not.toHaveBeenCalled();
    await advance(SECOND);
    expect(sync).toHaveBeenCalledTimes(1);
  });
});
