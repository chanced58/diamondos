import { publishScheduleDraftAction, saveDraftGameAction } from '../actions';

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
const mockSave = jest.fn();
const mockPublish = jest.fn();
jest.mock('@/lib/services/league-schedule/schedule-drafts', () => ({
  discardScheduleDraft: jest.fn(),
  generateScheduleDraft: jest.fn(),
  publishScheduleDraft: (...args: unknown[]) => mockPublish(...args),
  removeDraftGame: jest.fn(),
  saveDraftGame: (...args: unknown[]) => mockSave(...args),
}));

beforeEach(() => jest.clearAllMocks());

describe('schedule builder actions', () => {
  it('should reload the schedule page after a failed save, which may have moved the revision', async () => {
    mockSave.mockResolvedValue({ ok: false, code: 'not_found', error: 'Game not found.' });
    expect(await saveDraftGameAction({})).toEqual({
      ok: false,
      code: 'not_found',
      error: 'Game not found.',
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith('/league/admin/schedule');
  });

  it('should flag a lost publish as an unknown outcome and reload both pages', async () => {
    mockPublish.mockResolvedValue({ ok: false, code: 'unavailable', error: 'Unknown.' });
    expect(await publishScheduleDraftAction({})).toEqual({
      ok: false,
      code: 'unavailable',
      error: 'Unknown.',
      outcomeUnknown: true,
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith('/league/admin/schedule');
    expect(mockRevalidatePath).toHaveBeenCalledWith('/league/admin/games');
  });
});
