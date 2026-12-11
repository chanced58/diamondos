import { sendPlayerInviteAction, updatePlayerAction } from '../actions';

const mockRedirect = jest.fn();
jest.mock('next/navigation', () => ({
  redirect: (...args: unknown[]) => mockRedirect(...args),
}));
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

const mockUpdateRosterPlayer = jest.fn();
const mockSendRosterPlayerInvite = jest.fn();
jest.mock('@/lib/services/roster/roster-players', () => ({
  updateRosterPlayer: (...args: unknown[]) => mockUpdateRosterPlayer(...args),
  sendRosterPlayerInvite: (...args: unknown[]) => mockSendRosterPlayerInvite(...args),
  deactivateRosterPlayer: jest.fn(),
}));

const TEAM = 't1';
const PLAYER = 'p1';

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

/** `redirect` ends the action by throwing, as Next's does. */
const REDIRECTED = new Error('NEXT_REDIRECT');

beforeEach(() => {
  jest.clearAllMocks();
  mockRedirect.mockImplementation(() => {
    throw REDIRECTED;
  });
});

describe('updatePlayerAction', () => {
  const editForm = () => form({ teamId: TEAM, playerId: PLAYER, firstName: 'Sam', lastName: 'Lee', email: 'sam@example.com' });

  it('should go back to the roster after a save', async () => {
    mockUpdateRosterPlayer.mockResolvedValue({ ok: true, data: { playerId: PLAYER, invited: true } });
    await expect(updatePlayerAction(null, editForm())).rejects.toBe(REDIRECTED);
    expect(mockRedirect.mock.calls).toEqual([[`/teams/${TEAM}/roster`]]);
  });

  it('should go to the player page, flagged, when the saved email’s invitation was not sent', async () => {
    mockUpdateRosterPlayer.mockResolvedValue({ ok: true, data: { playerId: PLAYER, invited: false } });
    await expect(updatePlayerAction(null, editForm())).rejects.toBe(REDIRECTED);
    expect(mockRedirect.mock.calls).toEqual([[`/teams/${TEAM}/roster/${PLAYER}?invite_not_sent=1`]]);
  });

  it('should show the reason when the save fails', async () => {
    mockUpdateRosterPlayer.mockResolvedValue({ ok: false, code: 'conflict', error: 'Jersey #7 is already taken on this team.' });
    expect(await updatePlayerAction(null, editForm())).toBe('Jersey #7 is already taken on this team.');
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe('sendPlayerInviteAction', () => {
  it('should send the invitation through the roster service and refresh the player page', async () => {
    mockSendRosterPlayerInvite.mockResolvedValue({ ok: true, data: { outcome: 'invited' } });
    expect(await sendPlayerInviteAction(null, form({ teamId: TEAM, playerId: PLAYER }))).toBe('invited');
    expect(mockSendRosterPlayerInvite).toHaveBeenCalledWith({}, 'u1', { teamId: TEAM, playerId: PLAYER });
    expect(mockRevalidatePath).toHaveBeenCalledWith(`/teams/${TEAM}/roster/${PLAYER}`);
  });

  it('should return the reason when it is refused', async () => {
    mockSendRosterPlayerInvite.mockResolvedValue({ ok: false, code: 'forbidden', error: 'Only coaches can manage the roster.' });
    expect(await sendPlayerInviteAction(null, form({ teamId: TEAM, playerId: PLAYER }))).toBe('Only coaches can manage the roster.');
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });

  it('should need the team and player', async () => {
    expect(await sendPlayerInviteAction(null, form({ teamId: TEAM }))).toBe('Missing required IDs.');
    expect(mockSendRosterPlayerInvite).not.toHaveBeenCalled();
  });
});
