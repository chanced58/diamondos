import { fireEvent, render, screen } from '@testing-library/react-native';

const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  __esModule: true,
  router: { push: (...args: unknown[]) => mockPush(...args), replace: (...args: unknown[]) => mockReplace(...args) },
}));
jest.mock('../../../../../src/lib/supabase', () => ({ getSupabaseClient: jest.fn() }));
const mockUseDevelopmentPlayers = jest.fn();
jest.mock('../../../../../src/features/player-development/development-api', () => ({
  useDevelopmentPlayers: () => mockUseDevelopmentPlayers(),
}));

/* eslint-disable @typescript-eslint/no-var-requires */
const GoalsIndexScreen = require('../index').default;
/* eslint-enable @typescript-eslint/no-var-requires */

const TEAM = '11111111-1111-4111-8111-111111111111';
const PLAYER = '22222222-2222-4222-8222-222222222222';
const CHILD_LOGIN = '33333333-3333-4333-8333-333333333333';
const teamRow = { teamId: TEAM, teamName: 'Varsity', playerId: PLAYER, firstName: 'Sam', lastName: 'Lee', relation: 'self' as const };
const personalRow = { userId: CHILD_LOGIN, firstName: 'Amy', lastName: 'Kid', relation: 'child' as const };
const loaded = (players: unknown[], personalGoalsOnly: unknown[]) =>
  mockUseDevelopmentPlayers.mockReturnValue({ data: { players, personalGoalsOnly }, isPending: false, error: null, refetch: jest.fn() });

beforeEach(() => jest.clearAllMocks());

describe('GoalsIndexScreen', () => {
  it('should open a child reached only for personal goals on the personal goals screen', () => {
    loaded([], [personalRow]);
    render(<GoalsIndexScreen />);

    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/(tabs)/more/goals/personal/[userId]',
      params: { userId: CHILD_LOGIN, firstName: 'Amy' },
    });
  });

  it('should list team rows and personal-goals-only rows together, each opening its own screen', () => {
    loaded([teamRow], [personalRow]);
    render(<GoalsIndexScreen />);

    expect(screen.getByText('Varsity')).toBeTruthy();
    expect(screen.getByText('Personal goals')).toBeTruthy();
    expect(screen.getByText('Your child · personal goals')).toBeTruthy();

    fireEvent.press(screen.getByText('Amy Kid'));
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/(tabs)/more/goals/personal/[userId]',
      params: { userId: CHILD_LOGIN, firstName: 'Amy' },
    });
    fireEvent.press(screen.getByText('Sam Lee'));
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/(tabs)/more/goals/[teamId]/[playerId]',
      params: { teamId: TEAM, playerId: PLAYER },
    });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('should say there are no goals when neither list has anyone', () => {
    loaded([], []);
    render(<GoalsIndexScreen />);

    expect(screen.getByText('No goals yet')).toBeTruthy();
  });
});
