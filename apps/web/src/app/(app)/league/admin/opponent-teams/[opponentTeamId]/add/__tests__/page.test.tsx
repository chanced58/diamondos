/** @jest-environment jsdom */
import { render } from '@testing-library/react';
import { fakeDb, type FakeResult } from '@/lib/services/__tests__/fake-db';
import AddOpponentPlayersPage from '../page';

const OPPONENT = '11111111-1111-4111-8111-111111111111';
const LEAGUE = '22222222-2222-4222-8222-222222222222';
const OTHER_LEAGUE = '33333333-3333-4333-8333-333333333333';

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
jest.mock('../actions', () => ({ saveOpponentPlayersAction: (...args: unknown[]) => mockSave(...args) }));
const mockTable = jest.fn();
jest.mock('@/components/roster/RosterEntryTable', () => ({
  RosterEntryTable: (props: unknown) => { mockTable(props); return null; },
}));

const team = { name: 'Hawks', league_id: LEAGUE, team_id: null, linked_team_id: null, is_historical: false };
const ok: Record<string, FakeResult> = {
  'opponent_teams.select': { data: team },
  'opponent_players.select': { data: [{ first_name: 'Sam', last_name: 'Lee', jersey_number: '00' }] },
};
const open = (searchParams: Record<string, string | string[]> = {}, opponentTeamId = OPPONENT) =>
  AddOpponentPlayersPage({ params: { opponentTeamId }, searchParams });
const props = () => mockTable.mock.calls[0][0];
const toAdmin = `redirect /league/admin?leagueId=${LEAGUE}`;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockUser.current = { id: 'u1' };
  mockFake.current = fakeDb(ok);
  mockResolve.mockResolvedValue({ id: LEAGUE, name: 'Valley', isLeagueAdmin: true });
});

it.each([['1', true], ['true', false]])('should finish on the opponent roster when new is %s', async (value, isNew) => {
  render(await open({ new: value, leagueId: LEAGUE }));
  expect(props()).toMatchObject({
    kind: 'opponent',
    teamName: 'Hawks',
    isNewTeam: isNew,
    existing: [{ firstName: 'Sam', lastName: 'Lee', jersey: '00' }],
    doneHref: `/league/admin/opponent-teams/${OPPONENT}?leagueId=${LEAGUE}`,
  });
  expect(mockFake.current.calls.find((call) => call.table === 'opponent_players')?.filters).toEqual({
    opponent_team_id: OPPONENT,
    is_active: true,
  });
});

it('should save through the action for this team', async () => {
  render(await open());
  await props().onSave(['rows']);
  expect(mockSave).toHaveBeenCalledWith(OPPONENT, ['rows']);
});

it.each([
  ['missing', null],
  ['another league', { ...team, league_id: OTHER_LEAGUE }],
  ['team-owned', { ...team, team_id: OPPONENT }],
  ['linked', { ...team, linked_team_id: OPPONENT }],
  ['historical', { ...team, is_historical: true }],
])('should send a %s opponent team to league admin', async (_name, data) => {
  mockFake.current = fakeDb({ ...ok, 'opponent_teams.select': { data } });
  await expect(open()).rejects.toThrow(toAdmin);
  expect(mockFake.current.calls.map((call) => call.table)).toEqual(['opponent_teams']);
});

it('should send a league manager to league admin', async () => {
  mockResolve.mockResolvedValue({ id: LEAGUE, name: 'Valley', isLeagueAdmin: false });
  await expect(open()).rejects.toThrow(toAdmin);
});

it('should send a malformed id to league admin without a read', async () => {
  await expect(open({}, 'nope')).rejects.toThrow(toAdmin);
  expect(mockFake.current.calls).toEqual([]);
});

it('should send a signed-out visitor to sign in', async () => {
  mockUser.current = null;
  await expect(open()).rejects.toThrow('redirect /login');
});

it.each(['opponent_teams.select', 'opponent_players.select'])('should throw when %s fails', async (key) => {
  mockFake.current = fakeDb({ ...ok, [key]: { error: { message: 'boom' } } });
  await expect(open()).rejects.toThrow('Unable to load');
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining(OPPONENT), expect.anything());
});
