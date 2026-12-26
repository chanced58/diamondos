/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';

const mockData: Record<string, unknown> = {};
jest.mock('next/navigation', () => ({
  notFound: jest.fn(),
  useRouter: () => ({ refresh: jest.fn(), replace: jest.fn(), push: jest.fn() }),
}));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));
jest.mock('@/lib/active-team', () => ({ getActiveTeam: jest.fn() }));
jest.mock('@/lib/league-home/load', () => ({
  getLeagueHomeData: async () => mockData,
  getLeagueMeta: jest.fn(),
}));

import LeagueHomePage from '../page';

describe('league home page', () => {
  it('should render the Teams section when the configured sections omit standings', async () => {
    Object.assign(mockData, {
      ok: true,
      league: { id: 'L1', name: 'Metro', logoUrl: null, visibility: 'public' },
      theme: { colorScheme: 'turf', sections: [] },
      season: '2027',
      seasons: ['2027'],
      seasonOptions: [],
      notStarted: null,
      standings: [],
      divisions: [],
      defaultBoards: { batting: [], pitching: [], team: [], special: [] },
      customBoards: [],
      spotlights: [],
      recent: [],
      upcoming: [],
      isImported: false,
      leagueGames: null,
      counters: { teams: 1, games: 0 },
      updatedAt: null,
      hasHistory: false,
      announcements: null,
      sponsorAds: null,
      promotionsChangeAt: null,
      organization: null,
      registerSeasonName: null,
      awards: null,
      hasAwards: false,
      teams: [{ id: 'ot1', kind: 'opponent_team', name: 'Wolves', logoUrl: null, divisionId: null, isActiveMember: true }],
      teamDivisions: [],
      leagueOwnedIds: ['ot1'],
    });
    render(await LeagueHomePage({ params: { slug: 'metro' }, searchParams: {} }));
    expect(screen.queryByRole('heading', { name: 'Standings' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Teams' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Wolves' }).getAttribute('href')).toBe('/l/metro/team/ot1?season=2027');
  });
});
