/** @jest-environment jsdom */
import { render } from '@testing-library/react';
import { fakeDb, type FakeResult } from '@/lib/services/__tests__/fake-db';
import AddRosterPlayersPage from '../page';

const TEAM = '11111111-1111-4111-8111-111111111111';

jest.mock('next/navigation', () => ({
  notFound: () => { throw new Error('not found'); },
  redirect: (path: string) => { throw new Error(`redirect ${path}`); },
}));
const mockUser: { current: { id: string } | null } = { current: { id: 'u1' } };
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: mockUser.current } }) } }),
}));
const mockFake = { current: fakeDb() };
const mockCreateClient = jest.fn();
jest.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => { mockCreateClient(...args); return mockFake.current.db; },
}));
const mockAccess = jest.fn();
jest.mock('@/lib/roster-access', () => ({ getRosterAccess: (...args: unknown[]) => mockAccess(...args) }));
const mockSave = jest.fn();
jest.mock('../actions', () => ({ saveTeamPlayersAction: (...args: unknown[]) => mockSave(...args) }));
const mockTable = jest.fn();
jest.mock('@/components/roster/RosterEntryTable', () => ({
  RosterEntryTable: (props: unknown) => { mockTable(props); return null; },
}));

const ok: Record<string, FakeResult> = {
  'teams.select': { data: { name: 'Falcons' } },
  'players.select': { data: [
    { id: 'p1', first_name: 'Sam', last_name: 'Lee', jersey_number: 8, primary_position: null, bats: null, throws: null },
    { id: 'p2', first_name: 'Al', last_name: 'Ray', jersey_number: 9, primary_position: null, bats: null, throws: null },
  ] },
  'player_team_memberships.select': { data: [{ player_id: 'p1', jersey_number: 0 }] },
};
const open = (searchParams: Record<string, string | string[]> = {}, teamId = TEAM) =>
  AddRosterPlayersPage({ params: { teamId }, searchParams });
const props = () => mockTable.mock.calls[0][0];

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockUser.current = { id: 'u1' };
  mockFake.current = fakeDb(ok);
  mockAccess.mockResolvedValue({ canView: true, canManage: true, role: 'head_coach' });
});

it('should show the table to a roster manager and finish on the team roster', async () => {
  render(await open());
  expect(props()).toMatchObject({ kind: 'team', teamName: 'Falcons', isNewTeam: false, doneHref: `/teams/${TEAM}/roster` });
  expect(mockAccess).toHaveBeenCalledWith(mockFake.current.db, TEAM, 'u1');
});

it('should save through the action for this team', async () => {
  render(await open());
  await props().onSave(['rows']);
  expect(mockSave).toHaveBeenCalledWith(TEAM, ['rows']);
});

it('should list active players with the jersey of their active membership', async () => {
  render(await open());
  expect(props().existing).toEqual([
    { firstName: 'Sam', lastName: 'Lee', jersey: '0' },
    { firstName: 'Al', lastName: 'Ray', jersey: null },
  ]);
  const read = (table: string) => mockFake.current.calls.find((call) => call.table === table)?.filters;
  expect(read('players')).toEqual({ team_id: TEAM, is_active: true });
  expect(read('player_team_memberships')).toEqual({ team_id: TEAM, is_active: true });
});

it.each([['1', true], ['true', false], [['1', '1'], false], ['', false]])('should read new=%j as a new team: %s', async (value, isNew) => {
  render(await open({ new: value }));
  expect(props().isNewTeam).toBe(isNew);
});

it('should keep the players it opened with when the page refreshes after a save', async () => {
  const view = render(await open());
  mockFake.current = fakeDb({ ...ok, 'players.select': { data: [] } });
  view.rerender(await open());
  expect(mockTable.mock.calls.at(-1)![0].existing).toHaveLength(2);
});

it('should answer 404 without roster access and read no players', async () => {
  mockAccess.mockResolvedValue({ canView: true, canManage: false, role: 'parent' });
  await expect(open()).rejects.toThrow('not found');
  expect(mockFake.current.calls).toEqual([]);
});

it('should answer 404 for a malformed team id', async () => {
  await expect(open({}, 'nope')).rejects.toThrow('not found');
  expect(mockAccess).not.toHaveBeenCalled();
});

it('should answer 404 for a team that does not exist', async () => {
  mockFake.current = fakeDb({ ...ok, 'teams.select': { data: null } });
  await expect(open()).rejects.toThrow('not found');
});

it('should send a signed-out visitor to sign in', async () => {
  mockUser.current = null;
  await expect(open()).rejects.toThrow('redirect /login');
});

it.each(['teams.select', 'players.select', 'player_team_memberships.select'])('should throw when %s fails', async (key) => {
  mockFake.current = fakeDb({ ...ok, [key]: { error: { message: 'boom' } } });
  await expect(open()).rejects.toThrow('Unable to load');
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining(TEAM), expect.anything());
});

it('should never cache its service-role reads', async () => {
  await open();
  const fetchSpy = jest.fn();
  const realFetch = global.fetch;
  global.fetch = fetchSpy;
  mockCreateClient.mock.calls[0][2].global.fetch('https://db.test', {});
  global.fetch = realFetch;
  expect(fetchSpy).toHaveBeenCalledWith('https://db.test', { cache: 'no-store' });
});
