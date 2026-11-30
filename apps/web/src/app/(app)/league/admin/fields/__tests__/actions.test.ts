import { createPlayingFieldAction } from '../actions';

const mockRevalidatePath = jest.fn();
jest.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => mockRevalidatePath(...args),
}));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
  }),
}));
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));
const mockCreate = jest.fn();
jest.mock('@/lib/services/playing-fields/playing-fields', () => ({
  createPlayingField: (...args: unknown[]) => mockCreate(...args),
  updatePlayingField: jest.fn(),
  deactivatePlayingField: jest.fn(),
}));

beforeEach(() => jest.clearAllMocks());

describe('league field actions', () => {
  it("should refresh the league's Fields page and the organization pages that list shared fields", async () => {
    mockCreate.mockResolvedValue({ ok: true, data: { fieldId: 'f1' } });
    expect(await createPlayingFieldAction({ leagueId: 'l1', name: 'Field 1' })).toBeNull();
    expect(mockRevalidatePath).toHaveBeenCalledWith('/league/admin/fields');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/(app)/organization/[orgSlug]', 'page');
  });

  it('should refresh nothing when the service refuses', async () => {
    mockCreate.mockResolvedValue({ ok: false, code: 'forbidden', error: 'No.' });
    expect(await createPlayingFieldAction({ leagueId: 'l1', name: 'Field 1' })).toBe('No.');
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });
});
