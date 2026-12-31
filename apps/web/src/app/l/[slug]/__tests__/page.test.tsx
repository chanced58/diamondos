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

  // Continues with the data set above.
  const seasonOptions = [
    { season: '2027', imported: false, current: true },
    { season: '2026', imported: false, current: false },
  ];
  it.each([
    ['the plain address for the default season, which crawlers may follow', '2027', '/l/metro/team/t1'],
    ['the season in the address for a past season', '2026', '/l/metro/team/t1?season=2026'],
  ])('should link every team with %s', async (_label, season, expected) => {
    const sections = ['standings', 'spotlights', 'leaders', 'recent'].map((id) => ({ id, enabled: true }));
    Object.assign(mockData, {
      theme: { colorScheme: 'turf', sections },
      season,
      seasonOptions,
      standings: [
        {
          team_id: 't1', opponent_team_id: null, team_name: 'Hawks', wins: 1, losses: 0, ties: 0, win_pct: 1,
          runs_for: 5, runs_against: 2, streak: 'W1', division_id: null,
        },
      ],
      spotlights: [{ type: 'hot_team', subject_id: 't1', subject_name: 'Hawks', team_name: null, blurb: 'Won 5' }],
      defaultBoards: {
        batting: [],
        pitching: [],
        special: [],
        team: [
          {
            def: { key: 'teamAvg', label: 'Team AVG', group: 'team', format: 'avg3', sortDir: 'desc' }, label: 'Team AVG',
            rows: [{ id: 't1', name: 'Hawks', teamId: 't1', value: 0.3, qualifierValue: 30, rank: 1, ours: false, prevRank: null }],
          },
        ],
      },
      upcoming: [{ id: 'g1', label: 'Hawks vs Aces', team: 'Hawks', team_id: 't1', opponent: 'Aces', opponent_team_id: 't1', when: 'May 1' }],
      teams: [{ id: 't1', kind: 'team', name: 'Hawks', logoUrl: null, divisionId: null, isActiveMember: true }],
      leagueOwnedIds: [],
    });
    render(await LeagueHomePage({ params: { slug: 'metro' }, searchParams: { season } }));
    const links = [...document.querySelectorAll('a[href*="/team/"]')].map((link) => link.getAttribute('href'));
    // Standings, spotlight, leaders, an upcoming game and the Teams section.
    expect(links.length).toBeGreaterThanOrEqual(5);
    expect(new Set(links)).toEqual(new Set([expected]));
  });
});
