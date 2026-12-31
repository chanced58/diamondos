import { DEFAULT_TIER_FEATURES, SubscriptionTier, tournamentListResponseSchema } from '@baseball/shared';
import { fakeDb } from '../../__tests__/fake-db';
import { listTournamentsForAdmin } from '../list-tournaments';

const mockLoadFeatures = jest.fn();
jest.mock('@/lib/features/effective-features', () => ({ loadFeatures: (...args: unknown[]) => mockLoadFeatures(...args) }));

const row = (id: string, teamId: string) => ({
  id, name: `Cup ${id}`, start_date: '2027-06-10', end_date: '2027-06-12', status: 'active', tournament_teams: [{ team_id: teamId }],
});
const adminDb = (isAdmin: boolean) =>
  fakeDb({
    'user_profiles.select': { data: { is_platform_admin: isAdmin } },
    'tournaments.select': { data: [row('a', 'paid'), row('b', 'free')] },
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockLoadFeatures.mockImplementation(async (_db: unknown, _type: string, ids: string[]) =>
    new Map(ids.map((id) => [id, DEFAULT_TIER_FEATURES[id === 'paid' ? SubscriptionTier.STARTER : SubscriptionTier.FREE]])));
});

it('should list for a platform admin only tournaments whose team has them on its plan', async () => {
  const result = await listTournamentsForAdmin(adminDb(true).db, 'admin');
  expect(result).toEqual({
    ok: true,
    data: { tournaments: [{ id: 'a', name: 'Cup a', startDate: '2027-06-10', endDate: '2027-06-12', status: 'active', teamIds: ['paid'] }] },
  });
  if (result.ok) expect(tournamentListResponseSchema.parse(result.data)).toEqual(result.data);
});

it('should refuse anyone else without reading tournaments', async () => {
  const { db, calls } = adminDb(false);
  expect(await listTournamentsForAdmin(db, 'coach')).toMatchObject({ ok: false, code: 'forbidden' });
  expect(calls.some((c) => c.table === 'tournaments')).toBe(false);
});
