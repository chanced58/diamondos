const getUser = jest.fn();
jest.mock('@/lib/supabase/server', () => ({ createServerClient: () => ({ auth: { getUser } }) }));
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));
const save = jest.fn();
const del = jest.fn();
const move = jest.fn();
const display = jest.fn();
jest.mock('@/lib/services/teams/team-sponsors', () => ({
  saveTeamSponsorAd: (...args: unknown[]) => save(...args),
  deleteTeamSponsorAd: (...args: unknown[]) => del(...args),
  moveTeamSponsorAd: (...args: unknown[]) => move(...args),
  setTeamSponsorDisplay: (...args: unknown[]) => display(...args),
}));

import {
  deleteTeamSponsorAdAction,
  moveTeamSponsorAdAction,
  saveTeamSponsorAdAction,
  setTeamSponsorDisplayAction,
} from '../actions';

const owner = { kind: 'team' as const, id: '44444444-4444-4444-8444-444444444444' };
const AD = '55555555-5555-4555-8555-555555555555';

beforeEach(() => {
  jest.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
});

describe('team sponsor actions', () => {
  it('should ask the user to sign in again with no session', async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    expect(await deleteTeamSponsorAdAction(owner, AD)).toMatch(/log in again/);
    expect(del).not.toHaveBeenCalled();
  });

  it('should answer null when the service succeeds', async () => {
    save.mockResolvedValue({ ok: true, data: { id: AD } });
    del.mockResolvedValue({ ok: true, data: { id: AD } });
    move.mockResolvedValue({ ok: true, data: { id: AD } });
    display.mockResolvedValue({ ok: true, data: { display: 'slideshow' } });
    expect(await saveTeamSponsorAdAction({ ownerKind: 'team', ownerId: owner.id } as never)).toBeNull();
    expect(await deleteTeamSponsorAdAction(owner, AD)).toBeNull();
    expect(await moveTeamSponsorAdAction(owner, AD, 'up')).toBeNull();
    expect(await setTeamSponsorDisplayAction(owner, 'slideshow')).toBeNull();
    expect(del).toHaveBeenCalledWith({}, 'user-1', { ownerKind: 'team', ownerId: owner.id, id: AD });
  });

  it('should answer the service error message when it refuses', async () => {
    const refusal = { ok: false, code: 'forbidden', error: "This team's plan doesn't include sponsors." };
    save.mockResolvedValue(refusal);
    del.mockResolvedValue(refusal);
    move.mockResolvedValue(refusal);
    display.mockResolvedValue(refusal);
    const message = "This team's plan doesn't include sponsors.";
    expect(await saveTeamSponsorAdAction({ ownerKind: 'team', ownerId: owner.id } as never)).toBe(message);
    expect(await deleteTeamSponsorAdAction(owner, AD)).toBe(message);
    expect(await moveTeamSponsorAdAction(owner, AD, 'down')).toBe(message);
    expect(await setTeamSponsorDisplayAction(owner, 'hidden')).toBe(message);
  });
});
