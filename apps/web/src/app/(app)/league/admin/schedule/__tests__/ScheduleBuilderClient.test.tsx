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

const DRAFT = '13131313-1313-4313-8313-131313131313';
// The first revision a draft gets, so a falsy check would drop it.
const REVISION = 0;

const view: ScheduleDraftView = {
  draftId: DRAFT,
  revision: REVISION,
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

function builder(shown: ScheduleDraftView = view) {
  return (
    <ScheduleBuilderClient
      leagueId={LEAGUE}
      leagueName="Valley League"
      isLeagueAdmin
      currentSeason="Spring 2027"
      view={shown}
    />
  );
}

function renderBuilder() {
  return render(builder());
}

const noDraft: ScheduleDraftView = {
  ...view,
  draftId: null,
  revision: null,
  settings: null,
  games: [],
};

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

  it('should publish and discard the draft and revision on screen', async () => {
    mockActions.publishScheduleDraftAction.mockResolvedValue({
      ok: true,
      data: { gamesCreated: 1 },
    });
    mockActions.discardScheduleDraftAction.mockResolvedValue({ ok: true, data: null });
    renderBuilder();
    fireEvent.click(button(/^Publish 1 game$/));
    await waitFor(() =>
      expect(mockActions.publishScheduleDraftAction).toHaveBeenCalledWith({
        leagueId: LEAGUE,
        draftId: DRAFT,
        revision: REVISION,
      }),
    );
    await waitFor(() => expect((button(/^Discard$/) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button(/^Discard$/));
    await waitFor(() =>
      expect(mockActions.discardScheduleDraftAction).toHaveBeenCalledWith({
        leagueId: LEAGUE,
        draftId: DRAFT,
        revision: REVISION,
      }),
    );
  });

  it('should save and remove games in the draft on screen', async () => {
    mockActions.saveDraftGameAction.mockResolvedValue({ ok: true, data: { draftGameId: 'g' } });
    mockActions.removeDraftGameAction.mockResolvedValue({ ok: true, data: null });
    renderBuilder();
    fireEvent.click(button(/^Edit$/));
    fireEvent.click(button(/^Save game$/));
    await waitFor(() =>
      expect(mockActions.saveDraftGameAction).toHaveBeenCalledWith(
        expect.objectContaining({ leagueId: LEAGUE, draftId: DRAFT }),
      ),
    );
    await waitFor(() => expect((button(/^Remove$/) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button(/^Remove$/));
    await waitFor(() =>
      expect(mockActions.removeDraftGameAction).toHaveBeenCalledWith(
        expect.objectContaining({ leagueId: LEAGUE, draftId: DRAFT }),
      ),
    );
  });

  it('should not say discarding deletes the games', async () => {
    mockActions.discardScheduleDraftAction.mockResolvedValue({ ok: true, data: null });
    renderBuilder();
    fireEvent.click(button(/^Discard$/));
    await waitFor(() => expect(window.confirm).toHaveBeenCalled());
    const question = (window.confirm as jest.Mock).mock.calls[0][0] as string;
    expect(question).not.toMatch(/deleted/);
    expect(question).toMatch(/without publishing any games/);
  });

  it('should reload the draft when discard finds it changed', async () => {
    mockActions.discardScheduleDraftAction.mockResolvedValue({
      ok: false,
      code: 'conflict',
      error: 'This draft changed. Reload and review it again.',
    });
    renderBuilder();
    fireEvent.click(button(/^Discard$/));
    expect(await screen.findByText('This draft changed. Reload and review it again.')).toBeTruthy();
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('should keep the unknown publish warning, with a link to the games, once no draft is open', async () => {
    const unknown =
      'The publish could not be confirmed. Check League Games for this season before publishing again.';
    mockActions.publishScheduleDraftAction.mockResolvedValue({
      ok: false,
      code: 'unavailable',
      error: unknown,
      outcomeUnknown: true,
    });
    const { rerender } = renderBuilder();
    fireEvent.click(button(/^Publish 1 game$/));
    expect(await screen.findByText(unknown)).toBeTruthy();
    expect(mockRefresh).toHaveBeenCalled();

    rerender(builder(noDraft));
    expect(screen.getByText(unknown)).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Check league games' });
    expect(link.getAttribute('href')).toBe(
      `/league/admin/games?leagueId=${LEAGUE}&season=Spring%202027`,
    );
  });

  it('should keep the reload warning once no draft is open when publishing throws', async () => {
    mockActions.publishScheduleDraftAction.mockRejectedValue(new Error('network'));
    const { rerender } = renderBuilder();
    fireEvent.click(button(/^Publish 1 game$/));
    expect(
      await screen.findByText('Reload to see whether the schedule was published.'),
    ).toBeTruthy();
    rerender(builder(noDraft));
    expect(screen.getByText('Reload to see whether the schedule was published.')).toBeTruthy();
  });

  it('should name the team schedule table', () => {
    renderBuilder();
    expect(screen.getByRole('table', { name: 'Team schedule summary' })).toBeTruthy();
  });

  it('should move focus into the game dialog, keep Tab inside it and give it back on close', () => {
    renderBuilder();
    const edit = button(/^Edit$/);
    edit.focus();
    fireEvent.click(edit);
    const dialog = screen.getByRole('dialog');
    expect(dialog.contains(document.activeElement)).toBe(true);

    const cancel = button(/^Cancel$/);
    cancel.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Home team' }));
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancel);

    fireEvent.click(cancel);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(edit);
  });

  it('should lock the game form while it saves and unlock it when the save fails', async () => {
    let finish: (value: { ok: false; error: string }) => void = () => undefined;
    mockActions.saveDraftGameAction.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderBuilder();
    fireEvent.click(button(/^Edit$/));
    fireEvent.click(button(/^Save game$/));
    const time = screen.getByLabelText('Time') as HTMLInputElement;
    await waitFor(() => expect(time.matches(':disabled')).toBe(true));
    expect(button(/^Swap home and away$/).matches(':disabled')).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();

    await act(async () => finish({ ok: false, error: 'Riverside Park – Field 1 is booked.' }));
    expect(time.matches(':disabled')).toBe(false);
    expect(screen.getByText('Riverside Park – Field 1 is booked.')).toBeTruthy();
  });

  it('should lock the settings while a re-run builds and unlock them when it fails', async () => {
    let finish: (value: { ok: false; error: string }) => void = () => undefined;
    mockActions.generateScheduleDraftAction.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderBuilder();
    fireEvent.click(button(/^Re-run$/));
    const length = screen.getByLabelText('Game length (minutes)');
    fireEvent.click(button(/^Build draft$/));
    await waitFor(() => expect(length.matches(':disabled')).toBe(true));
    await act(async () => finish({ ok: false, error: 'Pick at least one day.' }));
    expect(length.matches(':disabled')).toBe(false);
  });

  it('should give each matchup control its own label', () => {
    renderBuilder();
    fireEvent.click(button(/^Re-run$/));
    expect(screen.getByRole('radio', { name: 'Balanced' })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: 'games against each opponent' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Division weighted' })).toBeTruthy();
    expect(
      screen.getByRole('spinbutton', { name: 'games against each team in the same division' }),
    ).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: 'in other divisions' })).toBeTruthy();
  });
});
