import { fireEvent, render, screen } from '@testing-library/react-native';
import { Feature } from '@baseball/shared';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ __esModule: true, router: { push: (...args: unknown[]) => mockPush(...args) } }));
const mockRole = jest.fn();
const mockCan = jest.fn();
jest.mock('../../../../src/providers/RoleProvider', () => ({
  useRole: () => mockRole(),
  useCan: (capability: string) => mockCan(capability),
}));
jest.mock('../../../../src/providers/AuthProvider', () => ({ useAuth: () => ({ user: { email: 'sam@example.com' }, signOut: jest.fn() }) }));
jest.mock('../../../../src/features/player-development/development-api', () => ({ useDevelopmentPlayers: () => ({ data: undefined }) }));
jest.mock('../../../../src/theme/ThemeProvider', () => ({ useThemePreference: () => ({ themePreference: 'system' }) }));
jest.mock('../../../../src/lib/web-links', () => ({ webUrl: () => null, openOnWeb: jest.fn() }));

/* eslint-disable @typescript-eslint/no-var-requires */
const MoreScreen = require('../index').default;
/* eslint-enable @typescript-eslint/no-var-requires */

const STAFF_ROWS = ['League', 'Tournaments', 'Facilities'];

/** `free` is the teams on a plan with no features: the active one is `a`, the others `o0`, `o1`… */
function renderAs(activeRole: string | null, otherRoles: string[] = [], free: string[] = []) {
  const team = (teamId: string, role: string) => ({ teamId, role, features: free.includes(teamId) ? [] : [Feature.TOURNAMENTS] });
  const activeTeam = activeRole ? team('a', activeRole) : null;
  const memberships = [...(activeTeam ? [activeTeam] : []), ...otherRoles.map((role, i) => team(`o${i}`, role))];
  mockRole.mockReturnValue({ activeTeam, memberships, leagueRoles: [], organizationRoles: [] });
  render(<MoreScreen />);
}
const shown = (titles: string[]) => titles.filter((title) => screen.queryByText(title) !== null);

beforeEach(() => {
  jest.clearAllMocks();
  mockCan.mockReturnValue(true);
});

describe('MoreScreen', () => {
  it('should show a player My Profile and hide League, Tournaments and Facilities', () => {
    renderAs('player');
    expect(shown(STAFF_ROWS)).toEqual([]);
    expect(shown(['Roster', 'Practices'])).toEqual(['Roster', 'Practices']);
    fireEvent.press(screen.getByText('My Profile'));
    expect(mockPush).toHaveBeenCalledWith('/(tabs)/more/profile');
  });

  it('should hide the three rows from a parent, who has no profile of their own', () => {
    renderAs('parent');
    expect(shown([...STAFF_ROWS, 'My Profile'])).toEqual([]);
  });

  it.each(['head_coach', 'assistant_coach', 'athletic_director', 'scorekeeper', 'staff'])('should keep the three rows for a %s', (role) => {
    renderAs(role);
    expect(shown(STAFF_ROWS)).toEqual(STAFF_ROWS);
    expect(screen.queryByText('My Profile')).toBeNull();
  });

  it('should go by the active team for the three rows and by any team for My Profile', () => {
    renderAs('head_coach', ['player']);
    expect(shown([...STAFF_ROWS, 'My Profile'])).toEqual([...STAFF_ROWS, 'My Profile']);
    screen.unmount();
    renderAs('parent', ['head_coach']);
    expect(shown(STAFF_ROWS)).toEqual([]);
  });

  it('should hide the three rows with no active team', () => {
    renderAs(null);
    expect(shown(STAFF_ROWS)).toEqual([]);
  });

  it('should still leave League to plans that include it', () => {
    mockCan.mockReturnValue(false);
    renderAs('head_coach');
    expect(shown(STAFF_ROWS)).toEqual(['Tournaments']);
  });

  it("should hide Facilities from a coach whose active team's plan doesn't include them", () => {
    mockCan.mockImplementation((capability: string) => capability !== Feature.FACILITIES);
    renderAs('head_coach');
    expect(shown(STAFF_ROWS)).toEqual(['League', 'Tournaments']);
  });

  it('should show Tournaments when any team has them, and hide it when none does', () => {
    renderAs('head_coach', ['head_coach'], ['a']);
    expect(shown(['Tournaments'])).toEqual(['Tournaments']);
    screen.unmount();
    renderAs('head_coach', ['head_coach'], ['a', 'o0']);
    expect(shown(['Tournaments'])).toEqual([]);
  });

  it.each(['player', 'parent', 'head_coach', null])('should offer About to everyone (%s)', (role) => {
    renderAs(role);
    fireEvent.press(screen.getByText('About'));
    expect(mockPush).toHaveBeenCalledWith('/(tabs)/more/about');
  });
});
