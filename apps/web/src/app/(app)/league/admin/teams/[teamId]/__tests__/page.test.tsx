/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { fakeDb, type FakeResult } from '@/lib/services/__tests__/fake-db';
import LeagueTeamPage from '../page';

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

jest.mock('@/components/promotions/TeamSponsorsCard', () => ({
  TeamSponsorsCard: ({ owner }: { owner: { kind: string; id: string } }) => <div data-testid="sponsors-card">{owner.kind}:{owner.id}</div>,
}));

const ok: Record<string, FakeResult> = {
  'league_members.select': { data: { teams: { name: 'Falcons' } } },
  'players.select': { data: [
    { id: 'p1', first_name: 'Sam', last_name: 'Lee', jersey_number: 8, primary_position: 'shortstop', bats: 'right', throws: 'left' },
  ] },
  'player_team_memberships.select': { data: [{ player_id: 'p1', jersey_number: 7 }] },
};
const open = (leagueId?: string | string[], teamId = TEAM) => LeagueTeamPage({ params: { teamId }, searchParams: { leagueId } });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockUser.current = { id: 'u1' };
  mockFake.current = fakeDb(ok);
  mockResolve.mockResolvedValue({ id: LEAGUE, name: 'Valley', isLeagueAdmin: true });
});

it('should list the active players with add and back links, and no /teams links', async () => {
  render(await open(LEAGUE));
  expect(screen.getByRole('heading', { name: 'Falcons' })).toBeTruthy();
  const cells = screen.getAllByRole('cell').map((cell) => cell.textContent);
  expect(cells).toEqual(['7', 'Lee, Sam', 'SS', 'Right', 'Left']);
  expect(screen.getByRole('link', { name: 'Add players' }).getAttribute('href')).toBe(
    `/league/admin/teams/${TEAM}/add?leagueId=${LEAGUE}`,
  );
  expect(screen.getByRole('link', { name: /Back to league admin/ }).getAttribute('href')).toBe(`/league/admin?leagueId=${LEAGUE}`);
  for (const link of screen.getAllByRole('link')) expect(link.getAttribute('href')).not.toMatch(/^\/teams\//);
  expect(mockResolve.mock.calls[0].slice(2)).toEqual(['u1', LEAGUE]);
  expect(mockFake.current.calls[0].filters).toEqual({ league_id: LEAGUE, team_id: TEAM, is_active: true });
});

it('should say so when the team has no players', async () => {
  mockFake.current = fakeDb({ ...ok, 'players.select': { data: [] } });
  render(await open());
  expect(screen.getByText('No players on the roster yet.')).toBeTruthy();
});

it('should ignore a repeated leagueId', async () => {
  await open([LEAGUE, LEAGUE]);
  expect(mockResolve.mock.calls[0][3]).toBeUndefined();
});

it('should send a league manager to league admin', async () => {
  mockResolve.mockResolvedValue({ id: LEAGUE, name: 'Valley', isLeagueAdmin: false });
  await expect(open()).rejects.toThrow(`redirect /league/admin?leagueId=${LEAGUE}`);
  expect(mockFake.current.calls).toEqual([]);
});

it('should send someone with no league to league admin', async () => {
  mockResolve.mockResolvedValue(null);
  await expect(open()).rejects.toThrow('redirect /league/admin');
});

it('should send a team from another league, or an inactive one, to league admin', async () => {
  mockFake.current = fakeDb({ ...ok, 'league_members.select': { data: null } });
  await expect(open()).rejects.toThrow(`redirect /league/admin?leagueId=${LEAGUE}`);
  expect(mockFake.current.calls.map((call) => call.table)).toEqual(['league_members']);
});

it('should send a malformed team id to league admin without a read', async () => {
  await expect(open(LEAGUE, 'nope')).rejects.toThrow(`redirect /league/admin?leagueId=${LEAGUE}`);
  expect(mockFake.current.calls).toEqual([]);
});

it('should send a signed-out visitor to sign in', async () => {
  mockUser.current = null;
  await expect(open()).rejects.toThrow('redirect /login');
});

it.each(['league_members.select', 'players.select', 'player_team_memberships.select'])('should throw when %s fails', async (key) => {
  mockFake.current = fakeDb({ ...ok, [key]: { error: { message: 'boom' } } });
  await expect(open()).rejects.toThrow('Unable to load');
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining(TEAM), expect.anything());
});

it('should show the sponsors card for the team', async () => {
  render(await open(LEAGUE));
  expect(screen.getByTestId('sponsors-card').textContent).toBe(`team:${TEAM}`);
});
