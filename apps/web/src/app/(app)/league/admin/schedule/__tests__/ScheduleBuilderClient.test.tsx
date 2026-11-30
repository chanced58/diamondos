/** @jest-environment jsdom */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ScheduleSettings } from '@baseball/shared';
import type { ScheduleDraftView } from '@/lib/services/league-schedule/schedule-drafts';
import type { PlayingField } from '@/lib/services/playing-fields/playing-fields';
import { ScheduleBuilderClient } from '../ScheduleBuilderClient';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mockRefresh, push: jest.fn() }),
}));

const mockActions = {
  discardScheduleDraftAction: jest.fn(),
  generateScheduleDraftAction: jest.fn(),
  publishScheduleDraftAction: jest.fn(),
  removeDraftGameAction: jest.fn(),
  saveDraftGameAction: jest.fn(),
};
/** Defers to `mockActions` at call time (a hoisted declaration, so the mock factory can use it). */
function mockForward(name: keyof typeof mockActions) {
  return (...args: unknown[]) => mockActions[name](...args);
}
jest.mock('../actions', () => ({
  discardScheduleDraftAction: mockForward('discardScheduleDraftAction'),
  generateScheduleDraftAction: mockForward('generateScheduleDraftAction'),
  publishScheduleDraftAction: mockForward('publishScheduleDraftAction'),
  removeDraftGameAction: mockForward('removeDraftGameAction'),
  saveDraftGameAction: mockForward('saveDraftGameAction'),
}));

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const FIELD = '99999999-9999-4999-8999-999999999999';
const TEAM_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TEAM_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const GAME = '00000000-0000-4000-8000-000000000001';

const field: PlayingField = {
  id: FIELD,
  name: 'Field 1',
  parkName: 'Riverside Park',
  displayName: 'Riverside Park – Field 1',
  address: null,
  latitude: null,
  longitude: null,
  placeId: null,
  timeZone: 'America/Chicago',
  notes: null,
  isActive: true,
  sharedWithOrganization: false,
};

const settings: ScheduleSettings = {
  season: 'Spring 2027',
  startDate: '2027-04-03',
  endDate: '2027-05-29',
  daysPlayed: [6],
  fields: [{ fieldId: FIELD, windows: [{ day: 6, opens: '09:00', closes: '18:00' }] }],
  gameLengthMinutes: 120,
  datesOff: [],
  matchups: { mode: 'balanced', gamesPerOpponent: 1 },
  allowDoubleheaders: false,
  maxGamesPerWeek: null,
};

const view: ScheduleDraftView = {
  draftId: '13131313-1313-4313-8313-131313131313',
  settings,
  lastSettings: null,
  games: [
    {
      id: GAME,
      homeTeamId: TEAM_A,
      awayTeamId: TEAM_B,
      fieldId: FIELD,
      startsAt: '2027-04-03T14:00:00.000Z',
      durationMinutes: 120,
      check: { blocking: null, flags: [] },
    },
  ],
  unplaced: [],
  summary: [],
  warnings: [],
  teams: [
    { id: TEAM_A, name: 'Aces', divisionId: null },
    { id: TEAM_B, name: 'Bandits', divisionId: null },
  ],
  divisions: [],
  fields: [field],
};

function renderBuilder() {
  return render(
    <ScheduleBuilderClient
      leagueId={LEAGUE}
      leagueName="Valley League"
      isLeagueAdmin
      currentSeason="Spring 2027"
      view={view}
    />,
  );
}

const button = (name: RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('ScheduleBuilderClient', () => {
  it('should say to reload and refresh when publishing throws', async () => {
    mockActions.publishScheduleDraftAction.mockRejectedValue(new Error('network'));
    renderBuilder();
    fireEvent.click(button(/^Publish 1 game$/));
    expect(
      await screen.findByText('Reload to see whether the schedule was published.'),
    ).toBeTruthy();
    expect(mockRefresh).toHaveBeenCalled();
    expect((button(/^Publish 1 game$/) as HTMLButtonElement).disabled).toBe(false);
  });

  it('should show an error and unlock the screen when discard or remove throws', async () => {
    mockActions.discardScheduleDraftAction.mockRejectedValue(new Error('network'));
    mockActions.removeDraftGameAction.mockRejectedValue(new Error('network'));
    renderBuilder();
    fireEvent.click(button(/^Discard$/));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    expect((button(/^Discard$/) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(button(/^Remove$/));
    await waitFor(() => expect(mockActions.removeDraftGameAction).toHaveBeenCalled());
    await waitFor(() => expect((button(/^Remove$/) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText('Something went wrong. Please try again.')).toBeTruthy();
  });

  it('should lock every control while one action runs', async () => {
    let finish: (value: { ok: true; data: { gamesCreated: number } }) => void = () => undefined;
    mockActions.publishScheduleDraftAction.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderBuilder();
    fireEvent.click(button(/^Publish 1 game$/));
    const controls = [/^Re-run$/, /^Discard$/, /^Publishing…$/, /^Add game$/, /^Edit$/, /^Remove$/];
    for (const name of controls) {
      expect((button(name) as HTMLButtonElement).disabled).toBe(true);
    }
    await act(async () => finish({ ok: true, data: { gamesCreated: 1 } }));
    expect((button(/^Discard$/) as HTMLButtonElement).disabled).toBe(false);
  });

  it('should lock the builder while a re-run builds, and unlock it when the build throws', async () => {
    let fail: (error: Error) => void = () => undefined;
    mockActions.generateScheduleDraftAction.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    renderBuilder();
    fireEvent.click(button(/^Re-run$/));
    fireEvent.click(button(/^Build draft$/));
    await waitFor(() => expect((button(/^Discard$/) as HTMLButtonElement).disabled).toBe(true));
    expect((button(/^Publish 1 game$/) as HTMLButtonElement).disabled).toBe(true);
    expect((button(/^Remove$/) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => fail(new Error('network')));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    expect((button(/^Discard$/) as HTMLButtonElement).disabled).toBe(false);
    expect((button(/^Build draft$/) as HTMLButtonElement).disabled).toBe(false);
  });

  it('should keep the dialog open with an error when saving a game throws', async () => {
    mockActions.saveDraftGameAction.mockRejectedValue(new Error('network'));
    renderBuilder();
    fireEvent.click(button(/^Edit$/));
    fireEvent.click(button(/^Save game$/));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    expect((button(/^Save game$/) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
