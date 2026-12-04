import { authorizeLeagueStaff } from '../authorize';
import { fakeDb, type FakeResult } from '../../__tests__/fake-db';

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const ACTOR = 'u1';

const seat = (role: string | null): FakeResult => ({
  data: role ? { role, leagues: { id: LEAGUE, name: 'Valley League' } } : null,
});
const profile = (isPlatformAdmin: boolean): FakeResult => ({ data: { is_platform_admin: isPlatformAdmin } });
const league: FakeResult = { data: { id: LEAGUE, name: 'Valley League' } };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('authorizeLeagueStaff', () => {
  it('should let a league admin through by their seat without reading their profile', async () => {
    const { db, calls } = fakeDb({ 'league_staff.select': seat('league_admin') });
    const result = await authorizeLeagueStaff(db, ACTOR, LEAGUE, { requireAdmin: true, allowPlatformAdmin: true });
    expect(result).toEqual({
      ok: true,
      data: { league: { id: LEAGUE, name: 'Valley League' }, role: 'league_admin', isLeagueAdmin: true },
    });
    expect(calls.some((c) => c.table === 'user_profiles')).toBe(false);
  });

  it('should hide the league from a platform admin with no seat unless the caller allows platform admins', async () => {
    const { db, calls } = fakeDb({ 'league_staff.select': seat(null), 'user_profiles.select': profile(true) });
    expect(await authorizeLeagueStaff(db, ACTOR, LEAGUE, { requireAdmin: false })).toMatchObject({ code: 'not_found' });
    expect(calls.some((c) => c.table === 'user_profiles')).toBe(false);
  });

  it('should treat a platform admin with no seat as a league admin when the caller allows platform admins', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': seat(null),
      'user_profiles.select': profile(true),
      'leagues.select': league,
    });
    const result = await authorizeLeagueStaff(db, ACTOR, LEAGUE, { requireAdmin: true, allowPlatformAdmin: true });
    expect(result).toEqual({
      ok: true,
      data: { league: { id: LEAGUE, name: 'Valley League' }, role: 'platform_admin', isLeagueAdmin: true },
    });
    expect(calls.find((c) => c.table === 'user_profiles')?.filters).toEqual({ id: ACTOR });
    expect(calls.find((c) => c.table === 'leagues')?.filters).toEqual({ id: LEAGUE });
  });

  it('should let a platform admin holding an old manager seat act as a league admin', async () => {
    const { db } = fakeDb({
      'league_staff.select': seat('league_manager'),
      'user_profiles.select': profile(true),
      'leagues.select': league,
    });
    expect(await authorizeLeagueStaff(db, ACTOR, LEAGUE, { requireAdmin: true, allowPlatformAdmin: true })).toMatchObject({
      ok: true,
      data: { isLeagueAdmin: true },
    });
  });

  it('should still refuse a manager who is not a platform admin an admin-only action', async () => {
    const { db } = fakeDb({ 'league_staff.select': seat('league_manager'), 'user_profiles.select': profile(false) });
    expect(
      await authorizeLeagueStaff(db, ACTOR, LEAGUE, { requireAdmin: true, allowPlatformAdmin: true, forbiddenMessage: 'Admins only.' }),
    ).toEqual({ ok: false, code: 'forbidden', error: 'Admins only.' });
  });

  it('should answer not_found to a platform admin for a league that does not exist', async () => {
    const { db } = fakeDb({
      'league_staff.select': seat(null),
      'user_profiles.select': profile(true),
      'leagues.select': { data: null },
    });
    expect(await authorizeLeagueStaff(db, ACTOR, LEAGUE, { requireAdmin: true, allowPlatformAdmin: true })).toMatchObject({
      code: 'not_found',
    });
  });

  it('should fail rather than refuse when the profile read fails', async () => {
    const { db } = fakeDb({ 'league_staff.select': seat(null), 'user_profiles.select': { error: { message: 'boom' } } });
    expect(await authorizeLeagueStaff(db, ACTOR, LEAGUE, { requireAdmin: true, allowPlatformAdmin: true })).toMatchObject({
      code: 'failed',
    });
  });
});
