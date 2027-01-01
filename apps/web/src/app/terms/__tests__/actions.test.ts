import { TERMS_VERSION } from '@baseball/shared/src/terms';
import { acceptTerms, declineTerms } from '../actions';

const mockInsert = jest.fn();
const mockSignOut = jest.fn();
const mockMaybeSingle = jest.fn();
jest.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url); } }));
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'sam' } } }), signOut: mockSignOut },
    from: () => ({
      insert: mockInsert,
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: mockMaybeSingle }) }) }),
    }),
  }),
}));

function decision(next = '/teams/eagles?season=1') {
  const form = new FormData();
  form.set('account', 'sam');
  form.set('agree', 'yes');
  form.set('version', TERMS_VERSION);
  form.set('next', next);
  return form;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockInsert.mockResolvedValue({ error: null });
});

it('records the signed-in account and edition and resumes the intended page', async () => {
  await expect(acceptTerms(decision())).rejects.toThrow('/teams/eagles?season=1');
  expect(mockInsert).toHaveBeenCalledWith({ user_id: 'sam', version: TERMS_VERSION, platform: 'web' });
});

it('returns reminder visitors to a server-verified confirmation after accepting', async () => {
  await expect(acceptTerms(decision('/terms'))).rejects.toThrow(/^\/terms$/);
  expect(mockInsert).toHaveBeenCalledTimes(1);
});

it.each(['account', 'agree', 'version'])('refuses a missing or stale %s', async (field) => {
  const form = decision();
  form.set(field, 'wrong');
  await expect(acceptTerms(form)).rejects.toThrow('/terms?');
  expect(mockInsert).not.toHaveBeenCalled();
});

it('handles concurrent acceptance and refuses external destinations', async () => {
  mockInsert.mockResolvedValueOnce({ error: { code: '23505' } });
  mockMaybeSingle.mockResolvedValueOnce({ data: { version: TERMS_VERSION } });
  await expect(acceptTerms(decision('//example.test'))).rejects.toThrow('/dashboard');
});

it('stays on the decision screen on write failure', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  mockInsert.mockResolvedValueOnce({ error: { code: '42501' } });
  await expect(acceptTerms(decision())).rejects.toThrow('retry=1');
  log.mockRestore();
});

it('signs out without recording acceptance when declined', async () => {
  mockSignOut.mockResolvedValue({ error: null });
  await expect(declineTerms()).rejects.toThrow('/login');
  expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(mockInsert).not.toHaveBeenCalled();
});
