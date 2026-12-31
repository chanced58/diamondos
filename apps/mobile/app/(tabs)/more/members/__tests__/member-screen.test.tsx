import { screen } from '@testing-library/react-native';
import { renderWithQuery } from '../../../../../src/__tests__/render-with-query';

jest.mock('expo-router', () => ({
  router: { back: jest.fn() },
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ memberId: 'm1' }),
}));
const mockCan = jest.fn();
jest.mock('../../../../../src/providers/RoleProvider', () => ({
  useRole: () => ({ activeTeam: { teamId: 't1' } }),
  useCan: () => mockCan(),
}));
const mockMembers = jest.fn();
jest.mock('../../../../../src/features/members/members-api', () => ({
  displayName: () => 'Pat Lee',
  teamMembersQueryKey: (id: string) => ['members', id],
  useTeamMembers: () => ({ data: mockMembers() }),
}));

/* eslint-disable-next-line @typescript-eslint/no-var-requires */
const MemberScreen = require('../[memberId]').default;

const member = (role: string) => ({ memberId: 'm1', userId: 'u1', role, firstName: 'Pat', lastName: 'Lee', email: null, phone: null });
const team = (role: string) => ({
  staff: role === 'parent' ? [] : [member(role)],
  parents: role === 'parent' ? [{ ...member(role), children: [] }] : [],
  players: [],
  canManageLeadership: true,
});

/** Whether Parent is among the role choices (a parent's title says Parent too). */
const parentLabels = () => screen.queryAllByText('Parent').length;

it('should offer Parent for a staff member only when the plan has parent access', () => {
  mockMembers.mockReturnValue(team('staff'));
  mockCan.mockReturnValue(false);
  renderWithQuery(<MemberScreen />);
  expect(screen.getByText('Scorekeeper')).toBeTruthy();
  expect(parentLabels()).toBe(0);
  screen.unmount();

  mockCan.mockReturnValue(true);
  renderWithQuery(<MemberScreen />);
  expect(parentLabels()).toBe(1);
});

it('should keep showing a parent their own role without parent access', () => {
  mockMembers.mockReturnValue(team('parent'));
  mockCan.mockReturnValue(false);
  renderWithQuery(<MemberScreen />);
  expect(parentLabels()).toBe(2);
});
