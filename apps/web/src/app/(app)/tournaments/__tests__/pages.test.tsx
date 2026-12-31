import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_TIER_FEATURES, SubscriptionTier } from '@baseball/shared';
import { fakeDb } from '@/lib/services/__tests__/fake-db';
import TournamentsPage from '../page';
import NewTournamentPage from '../new/page';
import TournamentWorkspacePage from '../[tournamentId]/page';
import NewGamePage from '../../games/new/page';

let mockDb: ReturnType<typeof fakeDb>['db'];
const mockTournamentTeamIds = jest.fn();
const mockChoices = jest.fn();
const mockTeamFeatures = jest.fn();
const mockStats = jest.fn();
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb }));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => Object.assign(mockDb, { auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) } }),
}));
jest.mock('@/lib/tournaments/tournament-access', () => ({
  tournamentTeamIds: (...args: unknown[]) => mockTournamentTeamIds(...args),
  loadTournamentChoices: (...args: unknown[]) => mockChoices(...args),
}));
jest.mock('@/lib/features/effective-features', () => ({ getTeamFeatures: (...args: unknown[]) => mockTeamFeatures(...args) }));
jest.mock('@/lib/tournament-player-stats', () => ({ loadTournamentPlayerStats: (...args: unknown[]) => mockStats(...args) }));
jest.mock('@/lib/user-access', () => ({ getUserAccess: async () => ({ isCoach: true }) }));
jest.mock('@/lib/active-team', () => ({ getActiveTeam: jest.fn() }));
jest.mock('@/lib/active-league', () => ({ getActiveLeague: jest.fn() }));
jest.mock('@/app/(app)/games/new/AddGameForm', () => ({ AddGameForm: () => <form /> }));
jest.mock('@/app/(app)/tournaments/new/CreateTournamentForm', () => ({
  CreateTournamentForm: ({ canCreateTeam }: { canCreateTeam: boolean }) => <form data-new-team={String(canCreateTeam)} />,
}));
jest.mock('next/navigation', () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); },
  notFound: () => { throw new Error('404'); },
}));

const html = async (page: Promise<ReactElement | null>) => renderToStaticMarkup((await page)!);
const tournament = (id: string, teamId: string) => ({
  id, name: `Cup ${id}`, start_date: '2026-10-20', end_date: '2026-10-22', status: 'active', scoring_settings: null,
  tournament_teams: [{ team_id: teamId, season_id: 's1', teams: { id: teamId, name: teamId, level: null } }],
});

beforeEach(() => {
  jest.clearAllMocks();
  mockStats.mockResolvedValue({ scoredGameCount: 0, batting: [], pitching: [] });
});

it('should list only the tournaments of teams that have them', async () => {
  mockDb = fakeDb({ 'tournaments.select': { data: [tournament('A', 'paid'), tournament('B', 'free')] } }).db;
  mockTournamentTeamIds.mockResolvedValue(new Set(['paid']));
  const page = await html(TournamentsPage());
  expect(mockTournamentTeamIds).toHaveBeenCalledWith(expect.anything(), ['paid', 'free']);
  expect(page).toContain('Cup A');
  expect(page).not.toContain('Cup B');
});

it('should offer the form to someone who can use it, else say which plan has tournaments', async () => {
  mockDb = fakeDb().db;
  mockChoices.mockResolvedValue({ teams: [], canCreateTeam: true });
  expect(await html(NewTournamentPage())).toContain('data-new-team="true"');
  mockChoices.mockResolvedValue({ teams: [{ id: 'cup' }], canCreateTeam: false });
  expect(await html(NewTournamentPage())).toContain('data-new-team="false"');
  mockChoices.mockResolvedValue({ teams: [], canCreateTeam: false });
  const refused = await html(NewTournamentPage());
  expect(refused).toContain('Tournaments are included from the Starter plan.');
  expect(refused).not.toContain('<form');
});

it("should answer 404 for a tournament, and its Add Game page, when its team doesn't have them", async () => {
  const open = () => {
    mockDb = fakeDb({
      'tournaments.select': { data: tournament('A', 't1') },
      'tournament_teams.select': { data: { team_id: 't1' } },
      'teams.select': { data: { id: 't1', name: 'Lions' } },
      'games.select': { data: [] },
    }).db;
    return [
      TournamentWorkspacePage({ params: { tournamentId: 'A' } }),
      NewGamePage({ searchParams: { tournamentId: 'A' } }),
    ] as const;
  };
  mockTeamFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.STARTER]);
  for (const page of open()) expect(await html(page)).toContain('Cup A');
  mockTeamFeatures.mockResolvedValue(DEFAULT_TIER_FEATURES[SubscriptionTier.FREE]);
  for (const result of await Promise.allSettled(open())) {
    expect(result).toMatchObject({ status: 'rejected', reason: { message: '404' } });
  }
});
