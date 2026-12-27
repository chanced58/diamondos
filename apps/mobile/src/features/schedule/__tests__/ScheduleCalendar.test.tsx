import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

/**
 * The month calendar. WatermelonDB can't run under Jest (its SQLite adapter is
 * native), so the games query and Supabase are both mocked; the merge, day
 * filing and failure states are covered in schedule-data's own tests.
 */

const mockPush = jest.fn();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    __esModule: true,
    router: { push: (...args: unknown[]) => mockPush(...args) },
    // Run the focus callback once, as on first focus.
    useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
  };
});
const mockUseRole = jest.fn();
jest.mock('../../../providers/RoleProvider', () => ({ useRole: () => mockUseRole() }));

const mockGameRows: unknown[] = [];
let mockGamesFail = false;
// The mirror's change feed: emits once on subscribing, then on every change.
let mockEmitGames: () => void = () => {};
jest.mock('../../../db', () => {
  const { BehaviorSubject } = jest.requireActual('rxjs');
  return {
    Game: class {},
    database: {
      get: () => ({
        query: () => ({
          fetch: async () => {
            if (mockGamesFail) throw new Error('database locked');
            return [...mockGameRows];
          },
          observeWithColumns: () => {
            const changes = new BehaviorSubject([]);
            mockEmitGames = () => changes.next([]);
            return changes;
          },
        }),
      }),
    },
  };
});

type TableResult = { data: unknown[] | null; error: unknown };
const mockTables: Record<string, TableResult | Promise<TableResult>> = {};
const mockReads: string[] = [];
jest.mock('../../../lib/supabase', () => ({
  getSupabaseClient: () => ({
    from: (table: string) => {
      const builder: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'gte', 'lte']) builder[method] = () => builder;
      builder.order = async () => {
        mockReads.push(table);
        return mockTables[table] ?? { data: [], error: null };
      };
      return builder;
    },
  }),
}));

// Pin "today" and the device zone so the month and day keys are stable.
jest.mock('../../games/game-form-model', () => ({ deviceTimeZone: () => 'America/Boise' }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ScheduleCalendar } = require('../ScheduleCalendar');

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: new Date('2026-10-21T18:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  mockUseRole.mockReturnValue({ activeTeam: { teamId: 't1', isCoach: true }, loading: false });
  mockGameRows.length = 0;
  mockReads.length = 0;
  mockGamesFail = false;
  mockGameRows.push({
    remoteId: 'g1', teamId: 't1', opponentName: 'Eagles', scheduledAt: Date.UTC(2026, 9, 23, 0, 0),
    timeZone: 'America/Boise', status: 'scheduled', tournamentId: null, locationType: 'away', neutralHomeTeam: null,
  });
  mockTables.practices = { data: [{ id: 'p1', scheduled_at: '2026-10-21T23:00:00Z', location: 'Main field', run_status: 'planned' }], error: null };
  mockTables.team_events = { data: [], error: null };
});
afterEach(() => jest.useRealTimers());

it("should open on this month with today's agenda", async () => {
  render(<ScheduleCalendar />);

  expect(screen.getByText('October 2026')).toBeTruthy();
  expect(screen.getByText('Wednesday, October 21')).toBeTruthy();
  // The practice at 5 PM Boise time is today's only item.
  await waitFor(() => expect(screen.getByText('Practice')).toBeTruthy());
  expect(screen.queryByText('Game @ Eagles')).toBeNull();
});

it("should show another day's items, filed by the game's own zone", async () => {
  render(<ScheduleCalendar />);
  await waitFor(() => expect(screen.getByText('Practice')).toBeTruthy());

  // 00:00 UTC Oct 23 is 6 PM Oct 22 in Boise.
  fireEvent.press(screen.getByLabelText('2026-10-22, game'));

  expect(screen.getByText('Thursday, October 22')).toBeTruthy();
  expect(screen.getByText('Game @ Eagles')).toBeTruthy();
});

it('should send a coach to practice attendance', async () => {
  render(<ScheduleCalendar />);
  await waitFor(() => expect(screen.getByText('Practice')).toBeTruthy());

  fireEvent.press(screen.getByText('Practice'));

  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/(tabs)/more/practices/[practiceId]/attendance',
    params: { practiceId: 'p1' },
  });
});

it('should move between months, keeping the agenda on a day in view', async () => {
  render(<ScheduleCalendar />);

  // Leaving today's month selects the new month's first day.
  fireEvent.press(screen.getByLabelText('Next month'));
  expect(screen.getByText('November 2026')).toBeTruthy();
  expect(screen.getByText('Sunday, November 1')).toBeTruthy();
  expect(screen.queryByText('Wednesday, October 21')).toBeNull();

  // Coming back to today's month selects today again.
  fireEvent.press(screen.getByLabelText('Previous month'));
  expect(screen.getByText('October 2026')).toBeTruthy();
  expect(screen.getByText('Wednesday, October 21')).toBeTruthy();

  fireEvent.press(screen.getByLabelText('Previous month'));
  expect(screen.getByText('Tuesday, September 1')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Go to today'));
  expect(screen.getByText('October 2026')).toBeTruthy();
  await waitFor(() => expect(screen.getByText('Practice')).toBeTruthy());
});

it('should say which source failed instead of showing an empty day', async () => {
  mockTables.team_events = { data: [], error: { message: 'offline' } };
  render(<ScheduleCalendar />);
  await waitFor(() => expect(screen.getByText("Events couldn't be loaded.")).toBeTruthy());
});

const hawksToday = {
  remoteId: 'g2', teamId: 't1', opponentName: 'Hawks', scheduledAt: Date.UTC(2026, 9, 21, 20, 0),
  timeZone: 'America/Boise', status: 'scheduled', tournamentId: null, locationType: 'home', neutralHomeTeam: null,
};
const syncIn = (game: unknown) => act(async () => { mockGameRows.push(game); mockEmitGames(); });

it('should show a game that syncs in while the calendar is open, without reading the server again', async () => {
  render(<ScheduleCalendar />);
  await waitFor(() => expect(screen.getByText('Practice')).toBeTruthy());
  mockTables.practices = { data: null, error: { message: 'offline' } };
  mockReads.length = 0;

  await syncIn(hawksToday);

  expect(screen.getByText('Game vs Hawks')).toBeTruthy();
  expect(screen.getByText('Practice')).toBeTruthy();
  expect(screen.queryByText("Practices couldn't be loaded.")).toBeNull();
  expect(mockReads).toEqual([]);
});

it('should show games while practices and events are still loading', async () => {
  mockTables.practices = new Promise(() => {});
  render(<ScheduleCalendar />);

  await syncIn(hawksToday);

  expect(screen.getByText('Game vs Hawks')).toBeTruthy();
});

it('should keep the practices already shown when reloading them fails', async () => {
  mockTables.team_events = { data: null, error: { message: 'offline' } };
  render(<ScheduleCalendar />);
  await waitFor(() => expect(screen.getByText('Try again')).toBeTruthy());
  mockTables.practices = { data: null, error: { message: 'offline' } };

  fireEvent.press(screen.getByText('Try again'));

  await waitFor(() => expect(screen.getByText("Practices and Events couldn't be loaded.")).toBeTruthy());
  expect(screen.getByText('Practice')).toBeTruthy();
});

it("should not show one team's practices under another", async () => {
  const { rerender } = render(<ScheduleCalendar />);
  await waitFor(() => expect(screen.getByText('Practice')).toBeTruthy());

  mockTables.practices = new Promise(() => {});
  mockUseRole.mockReturnValue({ activeTeam: { teamId: 't2', isCoach: true }, loading: false });
  rerender(<ScheduleCalendar />);

  await waitFor(() => expect(screen.queryByText('Practice')).toBeNull());
});

it('should keep the games already shown when reading them again fails', async () => {
  render(<ScheduleCalendar />);
  await syncIn(hawksToday);
  expect(screen.getByText('Game vs Hawks')).toBeTruthy();

  mockGamesFail = true;
  await act(async () => mockEmitGames());

  expect(screen.getByText("Games couldn't be loaded.")).toBeTruthy();
  expect(screen.getByText('Game vs Hawks')).toBeTruthy();
});

it('should stay loading until the newest load ends, not an older one', async () => {
  mockTables.practices = { data: [], error: null };
  let answerFirst: (result: TableResult) => void = () => {};
  mockTables.team_events = new Promise((resolve) => { answerFirst = resolve; });
  render(<ScheduleCalendar />);
  await act(async () => {});
  const pending = mockTables.team_events;

  // Away to another month and back, so a second load has the first one's month.
  mockTables.team_events = new Promise(() => {});
  fireEvent.press(screen.getByLabelText('Next month'));
  fireEvent.press(screen.getByLabelText('Previous month'));
  await act(async () => { answerFirst({ data: [], error: null }); await pending; });

  expect(screen.queryByText('Nothing scheduled.')).toBeNull();
});
