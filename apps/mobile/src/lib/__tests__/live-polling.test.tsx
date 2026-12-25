import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import { useDashboard } from '../../features/home/dashboard-api';
import { useLiveGame } from '../../features/live/live-api';
import { useGameHistory } from '../../features/history/history-api';
import { usePracticeRun } from '../../features/practices/practices-api';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

const mockGet = jest.fn();
jest.mock('../api-client', () => ({ apiClient: { get: (...args: unknown[]) => mockGet(...args) } }));
jest.mock('../supabase', () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return { getSupabaseClient: () => ({ channel: () => channel, removeChannel: async () => {} }) };
});

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const advance = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

/** Requests made while `ms` passes. */
async function requestsDuring(ms: number): Promise<number> {
  mockGet.mockClear();
  await advance(ms);
  return mockGet.mock.calls.length;
}

const liveGame = (over: object = {}) => ({ id: 'g1', ourScore: 0, theirScore: 0, inning: 1, isTopOfInning: true, outs: 0, ...over });
const dashboard = (...liveGames: object[]) => ({ teamId: 't1', view: 'team', liveGames });

beforeEach(() => {
  jest.useFakeTimers();
  mockGet.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});
afterEach(() => {
  client.clear();
  jest.useRealTimers();
});

describe('dashboard polling', () => {
  it('should not poll with no live game', async () => {
    mockGet.mockImplementation(async () => dashboard());
    renderHook(() => useDashboard('t1', 'team'), { wrapper });
    await advance(0);
    expect(await requestsDuring(60 * MINUTE)).toBe(0);
  });

  it('should poll every 30 s, then every 5 minutes once nothing has changed for 30 minutes', async () => {
    mockGet.mockImplementation(async () => dashboard(liveGame()));
    renderHook(() => useDashboard('t1', 'team'), { wrapper });
    await advance(0);
    expect(await requestsDuring(5 * MINUTE)).toBe(10);
    await advance(25 * MINUTE);
    expect(await requestsDuring(60 * MINUTE)).toBe(12);
  });

  it.each([
    ['score', { theirScore: 1 }],
    ['inning', { inning: 2 }],
    ['outs', { outs: 1 }],
  ])('should poll fast again when a stale game changes its %s', async (_what, change) => {
    let game = liveGame();
    mockGet.mockImplementation(async () => dashboard(game));
    renderHook(() => useDashboard('t1', 'team'), { wrapper });
    await advance(40 * MINUTE);
    game = liveGame(change);
    await advance(5 * MINUTE);
    expect(await requestsDuring(5 * MINUTE)).toBe(10);
  });

  it('should keep polling fast for one moving game beside an abandoned one', async () => {
    let runs = 0;
    mockGet.mockImplementation(async () => dashboard(liveGame(), liveGame({ id: 'g2', ourScore: Math.floor(runs++ / 10) })));
    renderHook(() => useDashboard('t1', 'team'), { wrapper });
    await advance(60 * MINUTE);
    expect(await requestsDuring(5 * MINUTE)).toBe(10);
  });
});

describe('other live polling', () => {
  it('should slow the live viewer down when no event arrives for 30 minutes', async () => {
    mockGet.mockImplementation(async () => ({ game: { status: 'in_progress' }, events: [{ id: 'e1' }] }));
    renderHook(() => useLiveGame('g1'), { wrapper });
    await advance(0);
    expect(await requestsDuring(5 * MINUTE)).toBe(10);
    await advance(25 * MINUTE);
    expect(await requestsDuring(60 * MINUTE)).toBe(12);
  });

  it('should slow game history down when no event arrives for 30 minutes', async () => {
    mockGet.mockImplementation(async () => ({ status: 'in_progress', events: [{ id: 'e1' }] }));
    renderHook(() => useGameHistory('g1'), { wrapper });
    await advance(0);
    expect(await requestsDuring(5 * MINUTE)).toBe(20);
    await advance(25 * MINUTE);
    expect(await requestsDuring(60 * MINUTE)).toBe(12);
  });

  it('should retry a practice that failed to load at the normal pace', async () => {
    mockGet.mockRejectedValue(new Error('server'));
    renderHook(() => usePracticeRun('p1'), { wrapper });
    await advance(0);
    expect(await requestsDuring(MINUTE)).toBe(4);
  });

  it('should keep the practice runner in step through a long block, then slow down after 2 hours', async () => {
    mockGet.mockImplementation(async () => ({ practice: { runStatus: 'running' }, blocks: [{ id: 'b1', status: 'active' }] }));
    renderHook(() => usePracticeRun('p1'), { wrapper });
    await advance(100 * MINUTE);
    expect(await requestsDuring(5 * MINUTE)).toBe(20);
    await advance(15 * MINUTE);
    expect(await requestsDuring(60 * MINUTE)).toBe(12);
  });
});
