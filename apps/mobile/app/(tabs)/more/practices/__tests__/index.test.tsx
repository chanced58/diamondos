import { fireEvent, screen } from '@testing-library/react-native';
import { ApiError } from '../../../../../src/lib/api-client';
import { renderWithQuery } from '../../../../../src/__tests__/render-with-query';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  __esModule: true,
  router: { push: (...args: unknown[]) => mockPush(...args) },
  // Render the header's right button so tests can press it.
  Stack: { Screen: ({ options }: { options?: { headerRight?: () => import('react').JSX.Element } }) => options?.headerRight?.() ?? null },
}));
const mockUseCan = jest.fn();
jest.mock('../../../../../src/providers/RoleProvider', () => ({
  useRole: () => ({ activeTeam: { teamId: 't1' }, loading: false }),
  useCan: (capability: string) => mockUseCan(capability),
}));
jest.mock('../../../../../src/features/teams/TeamSwitcher', () => ({ TeamSwitcher: () => null }));
const mockUsePractices = jest.fn();
jest.mock('../../../../../src/features/practices/practices-api', () => ({ usePractices: (id: string) => mockUsePractices(id) }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const PracticesIndex = require('../index').default;

const practice = (id: string, scheduledAt: string, extra = {}) => ({
  id, scheduledAt, durationMinutes: 90, location: 'Field 2', runStatus: 'not_started', isPrep: false, ...extra,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockUseCan.mockReturnValue(true);
});

describe('PracticesIndex', () => {
  it('should list upcoming and past practices and open one', () => {
    mockUsePractices.mockReturnValue({
      data: {
        teamId: 't1',
        isCoach: false,
        practices: [practice('next', '2099-01-01T16:00:00Z', { isPrep: true }), practice('old', '2020-01-01T16:00:00Z', { runStatus: 'completed' })],
      },
    });
    renderWithQuery(<PracticesIndex />);

    expect(screen.getByText('Upcoming')).toBeTruthy();
    expect(screen.getByText('Past')).toBeTruthy();
    expect(screen.getByText('Game prep')).toBeTruthy();
    expect(screen.getByText('Done')).toBeTruthy();
    expect(screen.queryByLabelText('New practice')).toBeNull();

    fireEvent.press(screen.getAllByText('Field 2')[0]);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(tabs)/more/practices/[practiceId]', params: { practiceId: 'next' } });
  });

  it('should give coaches a sheet to log, plan, generate or prep a practice, and everyone the drill library', () => {
    mockUsePractices.mockReturnValue({ data: { teamId: 't1', isCoach: true, practices: [] } });
    renderWithQuery(<PracticesIndex />);
    fireEvent.press(screen.getByLabelText('New practice'));
    fireEvent.press(screen.getByText('Generate with AI'));
    expect(mockPush).toHaveBeenCalledWith('/(tabs)/more/practices/ai');
    fireEvent.press(screen.getByLabelText('New practice'));
    fireEvent.press(screen.getByText('Log a practice'));
    expect(mockPush).toHaveBeenLastCalledWith('/(tabs)/more/practices/new');
    fireEvent.press(screen.getByLabelText('New practice'));
    fireEvent.press(screen.getByText('Plan from drills'));
    expect(mockPush).toHaveBeenLastCalledWith('/(tabs)/more/practices/plan');
    fireEvent.press(screen.getByText('Drill library'));
    expect(mockPush).toHaveBeenLastCalledWith('/(tabs)/more/practices/drills');
    expect(screen.getByText('Tap + to log a practice.')).toBeTruthy();
  });

  it('should leave AI and game prep out of the sheet on a plan without AI practice tools', () => {
    mockUseCan.mockReturnValue(false);
    mockUsePractices.mockReturnValue({ data: { teamId: 't1', isCoach: true, practices: [] } });
    renderWithQuery(<PracticesIndex />);
    fireEvent.press(screen.getByLabelText('New practice'));
    expect(screen.getByText('Plan from drills')).toBeTruthy();
    expect(screen.queryByText('Generate with AI')).toBeNull();
    expect(screen.queryByText('Prep for next game')).toBeNull();
    expect(mockUseCan).toHaveBeenCalledWith('ai_practice');
  });

  it('should explain a plan without practice planning', () => {
    mockUsePractices.mockReturnValue({ data: undefined, isPending: false, error: new ApiError('forbidden', 'no') });
    renderWithQuery(<PracticesIndex />);
    expect(screen.getByText("Practice planning isn't included in this team's plan.")).toBeTruthy();
  });
});
