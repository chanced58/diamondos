/** @jest-environment jsdom */
import { render } from '@testing-library/react';
import { fakeDb, type FakeResult } from '@/lib/services/__tests__/fake-db';
import AddLeagueTeamPlayersPage from '../page';

const TEAM = '11111111-1111-4111-8111-111111111111';
const LEAGUE = '22222222-2222-4222-8222-222222222222';

jest.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(`redirect ${path}`); } }));
const mockUser: { current: { id: string } | null } = { current: { id: 'u1' } };
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: mockUser.current } }) } }),
}));
const mockFake = { current: fakeDb() };
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockFake.current.db }));
const mockResolve = jest.fn();
jest.mock('@/lib/league-admin/resolve-admin-league', () => ({ resolveAdminLeague: (...args: unknown[]) => mockResolve(...args) }));
const mockSave = jest.fn();
jest.mock('../actions', () => ({ saveLeagueTeamPlayersAction: (...args: unknown[]) => mockSave(...args) }));
const mockTable = jest.fn();
jest.mock('@/components/roster/RosterEntryTable', () => ({
  RosterEntryTable: (props: unknown) => { mockTable(props); return null; },
}));

const ok: Record<string, FakeResult> = {
  'league_members.select': { data: { teams: { name: 'Falcons' } } },
  'players.select': { data: [] },
  'player_team_memberships.select': { data: [] },
};
const open = (searchParams: Record<string, string | string[]> = {}, teamId = TEAM) =>
  AddLeagueTeamPlayersPage({ params: { teamId }, searchParams });
const props = () => mockTable.mock.calls[0][0];

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockUser.current = { id: 'u1' };
  mockFake.current = fakeDb(ok);
  mockResolve.mockResolvedValue({ id: LEAGUE, name: 'Valley', isLeagueAdmin: true });
});

it('should finish on league admin for a new team', async () => {
  render(await open({ new: '1', leagueId: LEAGUE }));
  expect(props()).toMatchObject({ kind: 'team', teamName: 'Falcons', isNewTeam: true, doneHref: `/league/admin?leagueId=${LEAGUE}` });
});

it.each([[undefined], ['true'], ['1 ']])('should finish on the league team roster when new is %j', async (value) => {
  render(await open(value === undefined ? {} : { new: value }));
  expect(props()).toMatchObject({ isNewTeam: false, doneHref: `/league/admin/teams/${TEAM}?leagueId=${LEAGUE}` });
});

it('should save through the action for this team', async () => {
  render(await open());
  await props().onSave(['rows']);
  expect(mockSave).toHaveBeenCalledWith(TEAM, ['rows']);
});

it('should send a league manager to league admin', async () => {
  mockResolve.mockResolvedValue({ id: LEAGUE, name: 'Valley', isLeagueAdmin: false });
  await expect(open()).rejects.toThrow(`redirect /league/admin?leagueId=${LEAGUE}`);
});

it('should send a team from another league, or an inactive one, to league admin', async () => {
  mockFake.current = fakeDb({ ...ok, 'league_members.select': { data: null } });
  await expect(open()).rejects.toThrow(`redirect /league/admin?leagueId=${LEAGUE}`);
});

it('should send a malformed team id to league admin', async () => {
  await expect(open({}, 'nope')).rejects.toThrow(`redirect /league/admin?leagueId=${LEAGUE}`);
});

it('should throw when the roster read fails', async () => {
  mockFake.current = fakeDb({ ...ok, 'players.select': { error: { message: 'boom' } } });
  await expect(open()).rejects.toThrow('Unable to load');
});
