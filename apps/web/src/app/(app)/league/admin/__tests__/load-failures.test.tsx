/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { fakeDb } from '@/lib/services/__tests__/fake-db';
import LeagueSchedulePage from '../schedule/page';
import LeagueFieldsPage from '../fields/page';
import LeagueGamesPage from '../games/page';

const LEAGUE = '11111111-1111-4111-8111-111111111111';

const mockRedirect = jest.fn((path: string) => {
  throw new Error(`redirect ${path}`);
});
jest.mock('next/navigation', () => ({
  redirect: (path: string) => mockRedirect(path),
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
  }),
}));
const mockDb = { current: fakeDb().db };
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb.current }));
jest.mock('@/lib/league-admin/resolve-admin-league', () => ({
  resolveAdminLeague: async () => ({ id: LEAGUE, name: 'Valley League', isLeagueAdmin: true }),
}));

const mockLoadScheduleDraft = jest.fn();
jest.mock('@/lib/services/league-schedule/schedule-drafts', () => ({
  loadScheduleDraft: (...args: unknown[]) => mockLoadScheduleDraft(...args),
}));
jest.mock('../schedule/actions', () => ({ discardScheduleDraftAction: jest.fn() }));

const mockListPlayingFields = jest.fn();
jest.mock('@/lib/services/playing-fields/playing-fields', () => ({
  listPlayingFields: (...args: unknown[]) => mockListPlayingFields(...args),
}));

const mockListLeagueGames = jest.fn();
const mockListLeagueGameSeasons = jest.fn();
jest.mock('@/lib/services/league-games/league-games', () => ({
  listLeagueGames: (...args: unknown[]) => mockListLeagueGames(...args),
  listLeagueGameSeasons: (...args: unknown[]) => mockListLeagueGameSeasons(...args),
}));
jest.mock('@/lib/services/league-games/placeholders', () => ({
  listUnmatchedPlaceholders: async () => ({ ok: true, data: { placeholders: [] } }),
}));
jest.mock('@baseball/database', () => ({ getLeagueTeams: async () => [] }));
jest.mock('../games/LeagueGamesClient', () => ({
  LeagueGamesClient: ({ season, seasons }: { season: string | null; seasons: string[] }) => (
    <p>
      season={season ?? 'none'} options={seasons.join(',')}
    </p>
  ),
}));

const failed = { ok: false, code: 'failed', error: 'Something went wrong. Please try again.' };
const forbidden = { ok: false, code: 'forbidden', error: 'No.' };

beforeEach(() => {
  jest.clearAllMocks();
  mockDb.current = fakeDb({
    'leagues.select': {
      data: { schedules_games: true, current_season: null, organizations: null },
    },
  }).db;
});

describe('Schedule page', () => {
  it('should show an error with Discard draft for an admin when the draft fails to load', async () => {
    mockLoadScheduleDraft.mockResolvedValue(failed);
    render((await LeagueSchedulePage({ searchParams: {} }))!);
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded');
    expect(screen.getByRole('button', { name: 'Discard draft' })).toBeTruthy();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('should still leave the page when refused', async () => {
    mockLoadScheduleDraft.mockResolvedValue(forbidden);
    await expect(LeagueSchedulePage({ searchParams: {} })).rejects.toThrow('redirect /dashboard');
  });
});

describe('Fields page', () => {
  it('should show an error when the fields fail to load', async () => {
    mockListPlayingFields.mockResolvedValue(failed);
    render((await LeagueFieldsPage({ searchParams: {} }))!);
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded');
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('should still leave the page when refused', async () => {
    mockListPlayingFields.mockResolvedValue(forbidden);
    await expect(LeagueFieldsPage({ searchParams: {} })).rejects.toThrow('redirect /dashboard');
  });
});

describe('League games page', () => {
  beforeEach(() => {
    mockListPlayingFields.mockResolvedValue({ ok: true, data: { fields: [] } });
  });

  it('should show an error when the seasons fail to load', async () => {
    mockListLeagueGameSeasons.mockResolvedValue(failed);
    render((await LeagueGamesPage({ searchParams: {} }))!);
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded');
  });

  it('should show an error when the games fail to load', async () => {
    mockListLeagueGameSeasons.mockResolvedValue({
      ok: true,
      data: { seasons: ['Spring 2027'], currentSeason: 'Spring 2027' },
    });
    mockListLeagueGames.mockResolvedValue(failed);
    render((await LeagueGamesPage({ searchParams: {} }))!);
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded');
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('should still leave the page when refused', async () => {
    mockListLeagueGameSeasons.mockResolvedValue(forbidden);
    await expect(LeagueGamesPage({ searchParams: {} })).rejects.toThrow('redirect /dashboard');
  });

  it('should list the first season when the league has no current one', async () => {
    mockListLeagueGameSeasons.mockResolvedValue({
      ok: true,
      data: { seasons: ['Spring 2027', 'Fall 2026'], currentSeason: null },
    });
    mockListLeagueGames.mockResolvedValue({ ok: true, data: { games: [] } });
    render((await LeagueGamesPage({ searchParams: {} }))!);
    expect(mockListLeagueGames).toHaveBeenCalledWith(expect.anything(), 'u1', {
      leagueId: LEAGUE,
      season: 'Spring 2027',
    });
    expect(screen.getByText('season=Spring 2027 options=Spring 2027,Fall 2026')).toBeTruthy();
  });
});

describe('a failed league settings read', () => {
  beforeEach(() => {
    mockDb.current = fakeDb({
      'leagues.select': { data: null, error: { code: 'XX000', message: 'boom' } },
    }).db;
  });

  it.each([
    ['Schedule', LeagueSchedulePage],
    ['Fields', LeagueFieldsPage],
    ['League games', LeagueGamesPage],
  ])('should show a load error on the %s page, not scheduling turned off', async (_name, Page) => {
    render((await Page({ searchParams: {} }))!);
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded');
    expect(screen.queryByText(/does not schedule its own games/)).toBeNull();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe('League games page fields', () => {
  it('should show an error when the fields fail to load', async () => {
    mockListPlayingFields.mockResolvedValue(failed);
    mockListLeagueGameSeasons.mockResolvedValue({
      ok: true,
      data: { seasons: ['Spring 2027'], currentSeason: 'Spring 2027' },
    });
    mockListLeagueGames.mockResolvedValue({ ok: true, data: { games: [] } });
    render((await LeagueGamesPage({ searchParams: {} }))!);
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded');
  });
});
