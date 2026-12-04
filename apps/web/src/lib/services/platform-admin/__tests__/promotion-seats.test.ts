import { seatsBlockingPromotion } from '../promotion-seats';
import { fakeDb } from '@/lib/services/__tests__/fake-db';

const USER = 'user-1';

describe('seatsBlockingPromotion', () => {
  it('should allow promotion when the user holds no active seat', async () => {
    const { db, calls } = fakeDb({ 'organization_staff.select': { data: [] }, 'league_staff.select': { data: [] } });
    expect(await seatsBlockingPromotion(db, USER)).toEqual({ ok: true, refusal: null });
    expect(calls.map((c) => c.filters)).toEqual([
      { user_id: USER, is_active: true },
      { user_id: USER, is_active: true },
    ]);
  });

  it('should name the organizations and leagues the user holds seats in', async () => {
    const { db } = fakeDb({
      'organization_staff.select': { data: [{ organizations: { name: 'Boise Little League' } }] },
      'league_staff.select': {
        data: [
          { org_granted: false, direct_role: null, leagues: { name: 'Valley League' } },
          { org_granted: false, direct_role: null, leagues: [{ name: 'Metro League' }] },
        ],
      },
    });
    expect(await seatsBlockingPromotion(db, USER)).toEqual({
      ok: true,
      refusal:
        'This user is admin of Boise Little League and league staff in Metro League, Valley League. Remove them from those seats first, then make them a platform admin.',
    });
  });

  it('should leave out league seats that come only from an organization seat', async () => {
    const { db } = fakeDb({
      'organization_staff.select': { data: [{ organizations: { name: 'Boise Little League' } }] },
      'league_staff.select': {
        data: [
          { org_granted: true, direct_role: null, leagues: { name: 'Boise Majors' } },
          { org_granted: true, direct_role: 'league_manager', leagues: { name: 'Boise Minors' } },
        ],
      },
    });
    const result = await seatsBlockingPromotion(db, USER);
    expect(result).toEqual({
      ok: true,
      refusal:
        'This user is admin of Boise Little League and league staff in Boise Minors. Remove them from those seats first, then make them a platform admin.',
    });
  });

  it('should report a failed read instead of allowing promotion', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { db } = fakeDb({
      'organization_staff.select': { error: { message: 'boom' } },
      'league_staff.select': { data: [] },
    });
    const result = await seatsBlockingPromotion(db, USER);
    expect(result.ok).toBe(false);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
