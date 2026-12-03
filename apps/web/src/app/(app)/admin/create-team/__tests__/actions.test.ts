const TEAM_ID = '22222222-2222-4222-8222-222222222222';

const mockRedirect = jest.fn((path: string) => {
  throw new Error(`redirect ${path}`);
});
jest.mock('next/navigation', () => ({ redirect: (path: string) => mockRedirect(path) }));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) },
  }),
}));
jest.mock('@/lib/auth/app-url', () => ({ resolveAppOrigin: () => 'https://app.test' }));

function table(single: unknown) {
  const chain: Record<string, unknown> = {};
  chain.insert = () => chain;
  chain.select = () => chain;
  chain.single = async () => ({ data: single, error: null });
  chain.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null });
  return chain;
}
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (name: string) => table(name === 'teams' ? { id: '22222222-2222-4222-8222-222222222222' } : { id: 'c1' }),
  }),
}));

import { createTeamAction } from '../actions';

beforeEach(() => mockRedirect.mockClear());

describe('createTeamAction', () => {
  it('opens the add players page for the new team', async () => {
    const formData = new FormData();
    formData.set('name', 'Falcons');
    await expect(createTeamAction(null, formData)).rejects.toThrow(
      `redirect /teams/${TEAM_ID}/roster/add?new=1`,
    );
  });

  it('stays on the form and returns the error when the name is invalid', async () => {
    const formData = new FormData();
    formData.set('name', '');
    const result = await createTeamAction(null, formData);
    expect(typeof result).toBe('string');
    expect(mockRedirect).not.toHaveBeenCalledWith(expect.stringContaining('/add'));
  });
});
