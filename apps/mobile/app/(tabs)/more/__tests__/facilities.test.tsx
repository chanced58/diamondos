import { render, screen } from '@testing-library/react-native';
import { Feature } from '@baseball/shared';

jest.mock('expo-router', () => ({ __esModule: true, router: { push: jest.fn() }, Stack: { Screen: () => null } }));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
  useMutation: () => ({ mutate: jest.fn() }),
}));
const mockCan = jest.fn();
jest.mock('../../../../src/providers/RoleProvider', () => ({
  useRole: () => ({ activeTeam: { teamId: 'team-1' } }),
  useCan: (capability: string) => mockCan(capability),
}));
jest.mock('../../../../src/features/teams/TeamSwitcher', () => ({ TeamSwitcher: () => null }));
const mockSchedule = jest.fn();
jest.mock('../../../../src/features/facilities/facilities-api', () => ({
  useFacilitySchedule: (...args: unknown[]) => mockSchedule(...args),
  deleteBooking: jest.fn(),
  facilitiesQueryKey: () => [],
}));

/* eslint-disable @typescript-eslint/no-var-requires */
const FacilitiesScreen = require('../facilities/index').default;
/* eslint-enable @typescript-eslint/no-var-requires */

const REFUSAL = "This team's plan doesn't include Facilities.";

beforeEach(() => {
  jest.clearAllMocks();
  mockSchedule.mockReturnValue({ isPending: true });
});

describe('FacilitiesScreen', () => {
  it("should say the plan doesn't include facilities, and ask the server for nothing", () => {
    mockCan.mockReturnValue(false);
    render(<FacilitiesScreen />);
    expect(screen.getByText(REFUSAL)).toBeTruthy();
    expect(mockCan).toHaveBeenCalledWith(Feature.FACILITIES);
    expect(mockSchedule).toHaveBeenCalledWith(undefined, expect.anything());
  });

  it('should load the schedule on a plan with facilities', () => {
    mockCan.mockReturnValue(true);
    render(<FacilitiesScreen />);
    expect(screen.queryByText(REFUSAL)).toBeNull();
    expect(mockSchedule).toHaveBeenCalledWith('team-1', expect.anything());
  });
});
