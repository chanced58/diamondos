import { Feature } from '@baseball/shared';
import SchedulePage from '../page';

const mockGetTeamFeatures = jest.fn();
const mockFrom = jest.fn();

jest.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: mockFrom }) }));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }),
}));
jest.mock('@/lib/active-team', () => ({ getActiveTeam: async () => ({ id: 'team-1' }) }));
jest.mock('@/lib/user-access', () => ({ getUserAccess: async () => ({ isCoach: true }) }));
jest.mock('@/lib/features/effective-features', () => ({
  getTeamFeatures: (...args: unknown[]) => mockGetTeamFeatures(...args),
}));
jest.mock('../actions', () => ({}));

beforeEach(() => {
  jest.clearAllMocks();
  const query: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'gte', 'lt', 'order']) query[method] = () => query;
  query.then = (done: (value: unknown) => unknown) => done({ data: [] });
  mockFrom.mockReturnValue(query);
});

describe('SchedulePage', () => {
  it("should send a team whose plan lacks facilities to its games, reading nothing", async () => {
    mockGetTeamFeatures.mockResolvedValue(new Set());
    await expect(SchedulePage({ searchParams: {} })).rejects.toThrow('redirect:/games');
    expect(mockGetTeamFeatures).toHaveBeenCalledWith('team-1');
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('should show the facility schedule on a plan with facilities', async () => {
    mockGetTeamFeatures.mockResolvedValue(new Set([Feature.FACILITIES]));
    await expect(SchedulePage({ searchParams: {} })).resolves.toBeTruthy();
    expect(mockFrom).toHaveBeenCalledWith('facilities');
  });
});
