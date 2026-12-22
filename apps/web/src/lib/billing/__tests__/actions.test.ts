import { applyLeaguePlanAction } from '../actions';

const mockGetUser = jest.fn();
const mockApply = jest.fn();
const mockDb = { service: true };
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb }));
jest.mock('@/lib/supabase/server', () => ({ createServerClient: () => ({ auth: { getUser: mockGetUser } }) }));
jest.mock('@/lib/services/billing/use-league-plan', () => ({ applyLeaguePlan: (...a: unknown[]) => mockApply(...a) }));

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
});

describe('applyLeaguePlanAction', () => {
  it('should act as the signed-in user and answer null on success', async () => {
    mockApply.mockResolvedValue({ ok: true, data: null });
    await expect(applyLeaguePlanAction('team-1', 'code-1')).resolves.toBeNull();
    expect(mockApply).toHaveBeenCalledWith(mockDb, 'user-1', { teamId: 'team-1', confirmation: 'code-1' });
  });

  it("should answer the service's reason when it refuses", async () => {
    mockApply.mockResolvedValue({ ok: false, code: 'conflict', error: 'Reload.' });
    await expect(applyLeaguePlanAction('team-1', 'code-1')).resolves.toBe('Reload.');
  });

  it('should refuse a signed-out caller without calling the service', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    await expect(applyLeaguePlanAction('team-1', 'code-1')).resolves.toMatch(/log in/);
    expect(mockApply).not.toHaveBeenCalled();
  });
});
