import { fireEvent, render, screen } from '@testing-library/react-native';
import type { PlayerDevelopment } from '@baseball/shared';
import { GoalsScreen, PersonalGoalsScreen } from '../GoalsScreen';
import { ApiError } from '../../../lib/api-client';

jest.mock('../../../lib/supabase', () => ({ getSupabaseClient: jest.fn() }));
jest.mock('expo-router', () => ({ useNavigation: () => ({ addListener: () => () => {} }) }));

const mockUseDevelopment = jest.fn();
const mutation = () => ({ mutate: jest.fn(), isPending: false });
const mockCreateNote = jest.fn();
jest.mock('../development-api', () => ({
  ...jest.requireActual('../development-api'),
  useDevelopment: (...args: unknown[]) => mockUseDevelopment(...args),
  useNotes: () => ({ data: undefined, hasNextPage: false, fetchNextPage: jest.fn(), isFetchingNextPage: false }),
  useDevelopmentMutations: () =>
    new Proxy({}, { get: (_target, name) => (name === 'createNote' ? { mutate: mockCreateNote, isPending: false } : mutation()) }),
  usePersonalGoals: (...args: unknown[]) => mockUsePersonalGoals(...args),
  usePersonalGoalsMutations: () => mockPersonalMutations,
}));
const mockUsePersonalGoals = jest.fn();
const mockPersonalMutations = {
  createPersonalGoal: { mutate: jest.fn(), isPending: false },
  updatePersonalGoal: { mutate: jest.fn(), isPending: false },
  deletePersonalGoal: { mutate: jest.fn(), isPending: false },
  setPersonalGoalsHidden: { mutate: jest.fn(), isPending: false },
};

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const emptyPage = { notes: [], nextCursor: null };

function development(overrides: Partial<PlayerDevelopment> = {}): PlayerDevelopment {
  return {
    player: { id: id(1), firstName: 'Sam', lastName: 'Lee', userId: id(2) },
    seasons: [{ id: id(3), name: 'Spring 2027', isActive: true }],
    seasonId: id(3),
    seasonGoals: [],
    personalGoals: { state: 'shown', goals: [], canAdd: true, canHide: false, hidden: false },
    sharedNotes: emptyPage,
    can: { addSeasonGoal: true, addSharedNote: true, isCoach: false },
    ...overrides,
  };
}

const show = (data: PlayerDevelopment) => {
  mockUseDevelopment.mockReturnValue({ data, isPending: false, error: null, refetch: jest.fn() });
  return render(<GoalsScreen teamId="t1" playerId={id(1)} />);
};

describe('GoalsScreen segments', () => {
  it('should hide the Coach notes segment when the response carries no coach notes', () => {
    show(development({ can: { addSeasonGoal: false, addSharedNote: true, isCoach: true } }));

    expect(screen.getByRole('tab', { name: 'Goals' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Player section' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Coach notes' })).toBeNull();
  });

  it('should show the Coach notes segment when the response carries coach notes', () => {
    show(development({ coachNotes: emptyPage }));

    expect(screen.getByRole('tab', { name: 'Coach notes' })).toBeTruthy();
  });
});

describe('GoalsScreen empty states', () => {
  it('should say season goals need a season, and point a coach to Seasons', () => {
    show(development({ seasons: [], seasonId: null, can: { addSeasonGoal: false, addSharedNote: true, isCoach: true } }));

    expect(screen.getByText('Season goals need a season.')).toBeTruthy();
    expect(screen.getByText(/Seasons screen in More/)).toBeTruthy();
  });

  it('should not hint at Seasons for someone who is not a coach', () => {
    show(development({ seasons: [], seasonId: null }));

    expect(screen.getByText('Season goals need a season.')).toBeTruthy();
    expect(screen.queryByText(/Seasons screen in More/)).toBeNull();
  });

  it('should explain personal goals wait for the invitation when the player has no login', () => {
    show(
      development({
        player: { id: id(1), firstName: 'Sam', lastName: 'Lee', userId: null },
        personalGoals: { state: 'no_login', goals: [], canAdd: false, canHide: false, hidden: false },
      }),
    );

    expect(screen.getByText('Personal goals appear once Sam accepts their invitation.')).toBeTruthy();
  });
});

describe('GoalsScreen notes', () => {
  it('should render a note with its line breaks', () => {
    const note = {
      id: id(9),
      section: 'shared' as const,
      body: 'Good swing today.\nWork on the load.',
      authorName: 'Coach Kim',
      authorRole: 'head_coach',
      seasonGoalId: null,
      personalGoalId: null,
      createdAt: '2027-03-01T15:00:00.000Z',
      updatedAt: '2027-03-01T15:00:00.000Z',
      canEdit: true,
      canDelete: true,
    };
    show(development({ sharedNotes: { notes: [note], nextCursor: null } }));
    fireEvent.press(screen.getByRole('tab', { name: 'Player section' }));

    expect(screen.getByText('Good swing today.\nWork on the load.')).toBeTruthy();
    expect(screen.getByText(/Coach Kim/)).toBeTruthy();
  });
});

describe('GoalsScreen season goal form', () => {
  it('should ask for a percent stat target in percent', () => {
    show(development());
    fireEvent.press(screen.getByText('Add a season goal'));
    fireEvent.press(screen.getByText('Strikeout rate'));

    expect(screen.getByText(/Target \(%\)/)).toBeTruthy();
  });

  it('should ask for any other stat target without a percent sign', () => {
    show(development());
    fireEvent.press(screen.getByText('Add a season goal'));
    fireEvent.press(screen.getByText('On-base percentage'));

    expect(screen.getByText(/^Target/)).toBeTruthy();
    expect(screen.queryByText(/Target \(%\)/)).toBeNull();
  });
});

describe('GoalsScreen hidden personal goals', () => {
  const personalGoal = {
    id: id(7), title: 'Run a 6.8 sixty', details: null, targetDate: null, status: 'active' as const,
    updatedAt: '2027-03-01T15:00:00.000Z', canEdit: true,
  };

  it('should show nothing of personal goals to a team the player hid them from', () => {
    show(development({ personalGoals: { state: 'hidden', goals: [], canAdd: false, canHide: false, hidden: true } }));

    expect(screen.queryByText('Personal goals')).toBeNull();
    expect(screen.queryByText(/hidden/i)).toBeNull();
  });

  it('should still list the player their hidden goals, with the switch to show them', () => {
    show(development({ personalGoals: { state: 'hidden', goals: [personalGoal], canAdd: true, canHide: true, hidden: true } }));

    expect(screen.getByText('Personal goals')).toBeTruthy();
    expect(screen.getByText('Run a 6.8 sixty')).toBeTruthy();
    expect(screen.getByText('Show personal goals to coaches')).toBeTruthy();
  });
});

describe('GoalsScreen note drafts', () => {
  it('should not carry a coach-note draft into the Player section', () => {
    show(development({ coachNotes: emptyPage, can: { addSeasonGoal: true, addSharedNote: true, isCoach: true } }));
    fireEvent.press(screen.getByRole('tab', { name: 'Coach notes' }));
    fireEvent.changeText(screen.getByLabelText('New note'), 'Private: benching him Friday.');
    fireEvent.press(screen.getByRole('tab', { name: 'Player section' }));

    expect(screen.getByLabelText('New note').props.value).toBe('');
    mockCreateNote.mockClear();
    fireEvent.press(screen.getByText('Add note'));
    for (const [input] of mockCreateNote.mock.calls) expect(input.body).not.toContain('benching');
  });

  it('should keep each section its own draft', () => {
    show(development({ coachNotes: emptyPage, can: { addSeasonGoal: true, addSharedNote: true, isCoach: true } }));
    fireEvent.press(screen.getByRole('tab', { name: 'Player section' }));
    fireEvent.changeText(screen.getByLabelText('New note'), 'Great hustle.');
    fireEvent.press(screen.getByRole('tab', { name: 'Coach notes' }));

    expect(screen.getByLabelText('New note').props.value).toBe('');
  });
});

describe('GoalsScreen plan refusal', () => {
  it('should say goals and notes are not on the plan when the server refuses for the plan', () => {
    mockUseDevelopment.mockReturnValue({
      data: undefined,
      isPending: false,
      error: new ApiError('forbidden', "This team's plan doesn't include Goals & notes.", { status: 403 }),
      refetch: jest.fn(),
    });
    render(<GoalsScreen teamId="t1" playerId={id(1)} />);

    expect(screen.getByText('Not on your plan')).toBeTruthy();
    expect(screen.getByText("This team's plan doesn't include Goals & notes.")).toBeTruthy();
  });
});

describe('PersonalGoalsScreen', () => {
  const goal = {
    id: id(7), title: 'Run a 6.8 sixty', details: null, targetDate: '2027-05-01', status: 'active' as const,
    updatedAt: '2027-03-01T15:00:00.000Z', canEdit: true,
  };
  const showPersonal = (data: { goals: typeof goal[]; teams: Array<{ teamId: string; teamName: string; hidden: boolean }>; canHide: boolean }) => {
    mockUsePersonalGoals.mockReturnValue({ data, isPending: false, error: null, refetch: jest.fn() });
    return render(<PersonalGoalsScreen userId={id(2)} firstName="Amy" />);
  };

  beforeEach(() => jest.clearAllMocks());

  it('should show only personal goals, with no season goals or note segments', () => {
    showPersonal({ goals: [goal], teams: [], canHide: false });

    expect(mockUsePersonalGoals).toHaveBeenCalledWith(id(2));
    expect(screen.getByText('Run a 6.8 sixty')).toBeTruthy();
    expect(screen.getByText(/Amy’s, apart from any one team’s season/)).toBeTruthy();
    expect(screen.queryByText('Season goals')).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Player section' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Coach notes' })).toBeNull();
    expect(mockUseDevelopment).not.toHaveBeenCalled();
  });

  it('should add a personal goal for the login', () => {
    showPersonal({ goals: [], teams: [], canHide: false });
    fireEvent.press(screen.getByText('Add a personal goal'));
    fireEvent.changeText(screen.getByLabelText('Goal title'), 'Read a book a month');
    fireEvent.press(screen.getByText('Save'));

    expect(mockPersonalMutations.createPersonalGoal.mutate).toHaveBeenCalledWith(
      { title: 'Read a book a month', details: null, targetDate: null },
      expect.anything(),
    );
  });

  it('should let the player hide their goals from one team, and not show the switches to a parent', () => {
    const teams = [{ teamId: id(4), teamName: 'Varsity', hidden: false }];
    const { unmount } = showPersonal({ goals: [goal], teams, canHide: true });
    fireEvent.press(screen.getByLabelText('Hide personal goals from Varsity'));
    expect(mockPersonalMutations.setPersonalGoalsHidden.mutate).toHaveBeenCalledWith({ teamId: id(4), hidden: true }, expect.anything());
    unmount();

    showPersonal({ goals: [goal], teams, canHide: false });
    expect(screen.queryByText('Teams that see them')).toBeNull();
  });

  it('should say goals are not on the plan when the server refuses for the plan', () => {
    mockUsePersonalGoals.mockReturnValue({
      data: undefined,
      isPending: false,
      error: new ApiError('forbidden', "Goals & notes aren't on any of this player's team plans.", { status: 403 }),
      refetch: jest.fn(),
    });
    render(<PersonalGoalsScreen userId={id(2)} />);

    expect(screen.getByText('Not on your plan')).toBeTruthy();
  });
});
