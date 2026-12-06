/** @jest-environment jsdom */
import { render, screen, within } from '@testing-library/react';
import type { HistoryGame } from '@/lib/league-home/history';

const mockGetUser = jest.fn();
const mockGetLeagueHistoryData = jest.fn();
const mockNotFound = jest.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: mockGetUser } }),
}));
jest.mock('@/lib/league-home/load', () => ({ getLeagueMeta: jest.fn() }));
jest.mock('@/lib/league-home/history-load', () => ({
  getLeagueHistoryData: (...args: unknown[]) => mockGetLeagueHistoryData(...args),
}));
jest.mock('next/navigation', () => ({ notFound: () => mockNotFound() }));

import LeagueHistoryPage from '../page';

const SEASONS = [
  { key: '2009-Summer 2009', year: 2009, label: 'Summer 2009' },
  { key: '2008-Summer 2008', year: 2008, label: 'Summer 2008' },
];

function game(id: string, extra: Partial<HistoryGame> = {}): HistoryGame {
  return {
    id,
    gameDate: '2008-07-01',
    gameTime: null,
    location: null,
    round: 'Regular Season',
    isPlayoff: false,
    isForfeit: false,
    outcome: 'home',
    home: { key: 'iso', name: 'Isotopes', runs: 5, hits: null, errors: null },
    away: { key: 'ath', name: 'Athletics', runs: 2, hits: null, errors: null },
    ...extra,
  };
}

function seasonData() {
  return {
    league: { name: 'Metro League', logoUrl: null },
    colorScheme: 'classic',
    seasons: SEASONS,
    season: SEASONS[1],
    standings: [
      { key: 'iso', name: 'Isotopes', gamesPlayed: 1, wins: 1, losses: 0, ties: 0, pct: 1, gamesBack: null, rf: 5, ra: 2, diff: 3 },
      { key: 'ath', name: 'Athletics', gamesPlayed: 1, wins: 0, losses: 1, ties: 0, pct: 0, gamesBack: 1, rf: 2, ra: 5, diff: -3 },
    ],
    regularSeason: [game('g1')],
    playoffs: [{ round: 'Final', games: [game('g2', { round: 'Final', isPlayoff: true, outcome: 'away' })] }],
  };
}

async function renderPage(searchParams: { season?: string } = {}) {
  const element = await LeagueHistoryPage({ params: { slug: 'metro' }, searchParams });
  return render(element);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: null } });
});

describe('LeagueHistoryPage', () => {
  it('loads the season the URL names and shows its standings, results and playoffs', async () => {
    mockGetLeagueHistoryData.mockResolvedValue(seasonData());
    await renderPage({ season: '2008-Summer 2008' });

    expect(mockGetLeagueHistoryData).toHaveBeenCalledWith('metro', false, '2008-Summer 2008');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Summer 2008');
    expect(screen.getByRole('heading', { name: 'Standings' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Regular season' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Playoffs — Final' })).toBeTruthy();
    const picker = screen.getByRole('navigation', { name: 'Season' });
    expect(within(picker).getByText('Summer 2008').getAttribute('aria-current')).toBe('true');
  });

  it('passes whether the viewer is signed in', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mockGetLeagueHistoryData.mockResolvedValue(seasonData());
    await renderPage();
    expect(mockGetLeagueHistoryData).toHaveBeenCalledWith('metro', true, undefined);
  });

  it('asks a signed-out viewer of a sign-in-only league to sign in, back to the same season', async () => {
    mockGetLeagueHistoryData.mockResolvedValue({ blocked: true, league: { name: 'Metro League' } });
    await renderPage({ season: '2008-Summer 2008' });

    expect(screen.getByText('This league is visible to signed-in users only.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Standings' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(
      `/login?redirectTo=${encodeURIComponent('/l/metro/history?season=2008-Summer%202008')}`,
    );
  });

  it('answers not found for an unknown league', async () => {
    mockGetLeagueHistoryData.mockResolvedValue({ notFound: true });
    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalled();
  });

  it('says so when the league has no imported history', async () => {
    mockGetLeagueHistoryData.mockResolvedValue({
      ...seasonData(),
      seasons: [],
      season: null,
      standings: [],
      regularSeason: [],
      playoffs: [],
    });
    await renderPage();

    expect(screen.getByText('No history has been imported for this league yet.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Standings' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Season' })).toBeNull();
  });
});
