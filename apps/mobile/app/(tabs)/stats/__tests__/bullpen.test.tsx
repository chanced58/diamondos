import { fireEvent, render, screen } from '@testing-library/react-native';
import { Feature, PitcherAvailabilityStatus, PitcherEligibilitySource, type BullpenResponse } from '@baseball/shared';

jest.mock('expo-router', () => ({ __esModule: true, Stack: { Screen: () => null } }));

const mockUseCan = jest.fn();
jest.mock('../../../../src/providers/RoleProvider', () => ({
  useRole: () => ({ activeTeam: { teamId: 'team-1' } }),
  useCan: (capability: string) => mockUseCan(capability),
}));
jest.mock('../../../../src/features/teams/TeamSwitcher', () => ({ TeamSwitcher: () => null }));

const mockUseBullpenPlan = jest.fn();
jest.mock('../../../../src/features/stats/season-stats-api', () => ({
  useBullpenPlan: (teamId: string | undefined, date?: string) => mockUseBullpenPlan(teamId, date),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const BullpenScreen = require('../bullpen').default;

const plan: BullpenResponse = {
  teamId: 'team-1',
  date: '2026-10-24',
  dateSource: 'next_game',
  rule: { ruleName: 'NFHS (High School)', maxPitchesPerDay: 110 },
  pitchers: [
    {
      playerId: 'p1', firstName: 'Luke', lastName: 'Fox', jerseyNumber: 17, throws: 'right', eligibility: PitcherEligibilitySource.PRIMARY,
      status: PitcherAvailabilityStatus.UNAVAILABLE, pitchesLast7d: 70, nextAvailableDate: '2026-10-23', remainingPitches: null,
      reason: 'Threw 70 on 2026-10-20 — needs 2 rest days.',
    },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUseCan.mockReturnValue(true);
  mockUseBullpenPlan.mockImplementation((_teamId, date) => ({
    data: plan,
    isPending: false,
    isPlaceholderData: date !== undefined && date !== plan.date,
    isRefetching: false,
    refetch: jest.fn(),
  }));
});

it("should open on the next game's day and list each pitcher's status", () => {
  render(<BullpenScreen />);

  expect(mockUseBullpenPlan).toHaveBeenLastCalledWith('team-1', undefined);
  expect(screen.getByText('Sat, Oct 24')).toBeTruthy();
  expect(screen.getByText('Next game')).toBeTruthy();
  expect(screen.getByText(/check official counts across teams/)).toBeTruthy();
  expect(screen.getByText('Unavailable')).toBeTruthy();
});

it('should let coaches step through days without showing the previous availability while loading', () => {
  render(<BullpenScreen />);

  fireEvent.press(screen.getByLabelText('Previous day'));
  fireEvent.press(screen.getByLabelText('Previous day'));
  expect(mockUseBullpenPlan).toHaveBeenLastCalledWith('team-1', '2026-10-22');
  expect(screen.getByText('Thu, Oct 22')).toBeTruthy();
  expect(screen.getByLabelText('Loading pitcher availability')).toBeTruthy();
  expect(screen.queryByText('Unavailable')).toBeNull();
  expect(screen.queryByText(/70 pitches last 7d/)).toBeNull();
  expect(screen.queryByText(/max\/day/)).toBeNull();

  fireEvent.press(screen.getByLabelText('Back to the next game'));
  expect(mockUseBullpenPlan).toHaveBeenLastCalledWith('team-1', undefined);
  expect(screen.getByText('Unavailable')).toBeTruthy();
});

it('should hide the last selected day while the next game is loading', () => {
  mockUseBullpenPlan.mockReturnValue({ data: plan, isPending: false, isPlaceholderData: true });
  render(<BullpenScreen />);
  expect(screen.getByLabelText('Loading pitcher availability')).toBeTruthy();
  expect(screen.queryByText('Sat, Oct 24')).toBeNull();
  expect(screen.queryByText('Unavailable')).toBeNull();
});

it('should keep the planner from anyone but coaches', () => {
  mockUseCan.mockReturnValue(false);
  render(<BullpenScreen />);

  expect(screen.getByText('Only coaches can use the bullpen planner.')).toBeTruthy();
  expect(mockUseBullpenPlan).toHaveBeenLastCalledWith(undefined, undefined);
});

it("should tell a coach the planner isn't on their plan without pitch count compliance, and load nothing", () => {
  mockUseCan.mockImplementation((capability: string) => capability !== Feature.PITCH_COUNT_COMPLIANCE);
  render(<BullpenScreen />);

  expect(screen.getByText('Not on your plan')).toBeTruthy();
  expect(mockUseBullpenPlan).toHaveBeenLastCalledWith(undefined, undefined);
});
