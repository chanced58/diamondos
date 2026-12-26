/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { fakeDb } from '@/lib/services/__tests__/fake-db';
import OpponentTeamPage from '../page';

const OPPONENT = '11111111-1111-4111-8111-111111111111';
const LEAGUE = '22222222-2222-4222-8222-222222222222';

jest.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(`redirect ${path}`); } }));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }),
}));
const mockFake = { current: fakeDb() };
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockFake.current.db }));
jest.mock('@/lib/league-admin/resolve-admin-league', () => ({
  resolveAdminLeague: async () => ({ id: LEAGUE, name: 'Valley', isLeagueAdmin: true }),
}));
jest.mock('../OpponentTeamRosterClient', () => ({ OpponentTeamRosterClient: () => null }));

jest.mock('@/components/promotions/TeamSponsorsCard', () => ({
  TeamSponsorsCard: ({ owner }: { owner: { kind: string; id: string } }) => <div data-testid="sponsors-card">{owner.kind}:{owner.id}</div>,
}));

const team = { id: OPPONENT, name: 'Hawks', league_id: LEAGUE, team_id: null, linked_team_id: null, is_historical: false };
async function open(data: unknown) {
  mockFake.current = fakeDb({ 'opponent_teams.select': { data }, 'opponent_players.select': { data: [] } });
  render((await OpponentTeamPage({ params: Promise.resolve({ opponentTeamId: OPPONENT }), searchParams: {} }))!);
  return screen.queryByRole('link', { name: 'Add players' });
}

it('should link to the add players page', async () => {
  expect((await open(team))?.getAttribute('href')).toBe(`/league/admin/opponent-teams/${OPPONENT}/add?leagueId=${LEAGUE}`);
});

it.each([{ linked_team_id: OPPONENT }, { team_id: OPPONENT }, { is_historical: true }])(
  'should hide the link when players cannot be added there (%j)',
  async (change) => {
    expect(await open({ ...team, ...change })).toBeNull();
  },
);

it('should show the sponsors card only for a league-owned team', async () => {
  await open(team);
  expect(screen.getByTestId('sponsors-card').textContent).toBe(`opponent_team:${OPPONENT}`);
});

it.each([{ linked_team_id: OPPONENT }, { is_historical: true }])('should omit the sponsors card for (%j)', async (change) => {
  await open({ ...team, ...change });
  expect(screen.queryByTestId('sponsors-card')).toBeNull();
});
