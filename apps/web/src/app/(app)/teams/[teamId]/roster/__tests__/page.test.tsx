/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { fakeDb } from '@/lib/services/__tests__/fake-db';
import RosterPage from '../page';

const TEAM = '11111111-1111-4111-8111-111111111111';

jest.mock('next/navigation', () => ({ notFound: () => { throw new Error('not found'); } }));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'Jake_M@example.com' } } }) },
  }),
}));
const mockFake = { current: fakeDb() };
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockFake.current.db }));
const mockAccess = jest.fn();
const mockSeesEveryPlayer = jest.fn();
jest.mock('@/lib/roster-access', () => ({
  getRosterAccess: (...args: unknown[]) => mockAccess(...args),
  seesEveryPlayer: (...args: unknown[]) => mockSeesEveryPlayer(...args),
}));
const mockLoadMinimalRoster = jest.fn();
jest.mock('@/lib/roster/minimal-roster', () => ({
  loadMinimalRoster: (...args: unknown[]) => mockLoadMinimalRoster(...args),
}));
jest.mock('../MinimalRoster', () => ({ MinimalRoster: () => <p>minimal roster</p> }));
jest.mock('@/lib/user-access', () => ({ getUserAccess: async () => ({ isCoach: false, isPlatformAdmin: false }) }));
jest.mock('@/lib/features/effective-features', () => ({ getTeamFeatures: async () => new Set() }));
jest.mock('@/lib/team-channels', () => ({ addToTeamChannels: async () => undefined }));
jest.mock('../RosterRowActions', () => ({ RosterRowActions: () => null }));
jest.mock('../StaffSection', () => ({ StaffSection: () => null }));
jest.mock('../ParentSection', () => ({ ParentSection: () => null }));
jest.mock('../DisabledPlayersSection', () => ({ DisabledPlayersSection: () => null }));

const MINIMAL_ROSTER = { players: [], staff: [] };

beforeEach(() => {
  jest.clearAllMocks();
  mockSeesEveryPlayer.mockReturnValue(true);
  mockLoadMinimalRoster.mockResolvedValue(MINIMAL_ROSTER);
});

it.each([[true], [false]])('should show "Add several players" when the viewer manages the roster: %s', async (canManage) => {
  mockFake.current = fakeDb();
  mockAccess.mockResolvedValue({ canView: true, canManage, role: null });
  render((await RosterPage({ params: { teamId: TEAM } }))!);
  const link = screen.queryByRole('link', { name: /Add several players/ });
  expect(link?.getAttribute('href') ?? null).toBe(canManage ? `/teams/${TEAM}/roster/add` : null);
});

it('should not read the team invitations or any profile contact details for a minimal roster viewer', async () => {
  mockFake.current = fakeDb();
  mockAccess.mockResolvedValue({ canView: true, canManage: false, role: 'player' });
  mockSeesEveryPlayer.mockReturnValue(false);

  render((await RosterPage({ params: { teamId: TEAM } }))!);

  expect(screen.getByText('minimal roster')).toBeTruthy();
  const tables = mockFake.current.calls.map((call) => call.table);
  expect(tables).not.toContain('team_invitations');
  expect(tables).not.toContain('user_profiles');
  expect(tables).not.toContain('team_members');
});

it('should read only the viewer\'s own pending invitation when their membership is missing', async () => {
  mockFake.current = fakeDb({ 'team_invitations.select': { data: [] } });
  mockAccess.mockResolvedValue({ canView: false, canManage: false, role: null });

  await expect(RosterPage({ params: { teamId: TEAM } })).rejects.toThrow('not found');

  const invitationReads = mockFake.current.calls.filter((call) => call.table === 'team_invitations');
  expect(invitationReads).toHaveLength(1);
  expect(invitationReads[0].filters).toEqual({
    team_id: TEAM,
    status: 'pending',
    'email ilike': 'Jake\\_M@example.com',
  });
});

it('should heal the viewer\'s own invitation and then show the minimal roster without a team-wide read', async () => {
  const ownInvite = {
    id: 'inv1', email: 'jake_m@example.com', first_name: 'Jake', last_name: 'Morales',
    phone: null, role: 'player', status: 'pending',
  };
  mockFake.current = fakeDb({
    'team_invitations.select': { data: [ownInvite] },
    'user_profiles.select': { data: [{ id: 'u1', email: 'jake_m@example.com', first_name: 'Jake', last_name: 'Morales', phone: null }] },
    'team_members.select': { data: [] },
  });
  mockAccess
    .mockResolvedValueOnce({ canView: false, canManage: false, role: null })
    .mockResolvedValueOnce({ canView: true, canManage: false, role: 'player' });
  mockSeesEveryPlayer.mockReturnValue(false);

  render((await RosterPage({ params: { teamId: TEAM } }))!);

  expect(screen.getByText('minimal roster')).toBeTruthy();
  const invitationReads = mockFake.current.calls.filter(
    (call) => call.table === 'team_invitations' && call.op === 'select',
  );
  expect(invitationReads).toHaveLength(1);
  expect(invitationReads[0].filters.status).toBe('pending');
  const profileReads = mockFake.current.calls.filter((call) => call.table === 'user_profiles' && call.op === 'select');
  expect(profileReads.map((call) => call.filters.email)).toEqual([['jake_m@example.com']]);
});

it('should let the players table scroll sideways so the row actions stay reachable', async () => {
  mockFake.current = fakeDb({
    'players.select': {
      data: [{
        id: 'p1', first_name: 'Ada', last_name: 'Lovelace', jersey_number: 2, primary_position: null,
        bats: null, throws: null, graduation_year: null, email: null, user_id: null,
      }],
    },
  });
  mockAccess.mockResolvedValue({ canView: true, canManage: true, role: 'head_coach' });

  render((await RosterPage({ params: { teamId: TEAM } }))!);

  const wrapper = screen.getByRole('table').parentElement!;
  expect(wrapper.className).toContain('overflow-x-auto');
  expect(wrapper.className).not.toContain('overflow-hidden');
});
