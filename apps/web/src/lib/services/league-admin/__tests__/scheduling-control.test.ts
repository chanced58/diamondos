import type { FakeCall, FakeResult } from '../../__tests__/fake-db';
import { fakeDb } from '../../__tests__/fake-db';
import { canChangeLeagueScheduling } from '../scheduling-control';

const LEAGUE_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR = 'actor-1';

const league: FakeResult = { data: { organization_id: ORG_ID } };
const notPlatformAdmin: FakeResult = { data: { is_platform_admin: false } };

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('canChangeLeagueScheduling', () => {
  it('should allow a platform admin without any organization seat', async () => {
    const { db } = fakeDb({
      'leagues.select': league,
      'user_profiles.select': { data: { is_platform_admin: true } },
      'organization_staff.select': { data: null },
    });

    expect(await canChangeLeagueScheduling(db, ACTOR, LEAGUE_ID)).toEqual({ ok: true, data: true });
  });

  it('should allow an active seat in the league\'s organization', async () => {
    const { db, calls } = fakeDb({
      'leagues.select': league,
      'user_profiles.select': notPlatformAdmin,
      'organization_staff.select': { data: { id: 'seat-1' } },
    });

    expect(await canChangeLeagueScheduling(db, ACTOR, LEAGUE_ID)).toEqual({ ok: true, data: true });
    const seatRead = calls.find((c: FakeCall) => c.table === 'organization_staff');
    expect(seatRead?.filters).toEqual({ organization_id: ORG_ID, user_id: ACTOR, is_active: true });
  });

  it('should refuse a league admin who has no organization seat', async () => {
    const { db, calls } = fakeDb({
      'leagues.select': league,
      'user_profiles.select': notPlatformAdmin,
      'organization_staff.select': { data: null },
      'league_staff.select': { data: { role: 'league_admin' } },
    });

    expect(await canChangeLeagueScheduling(db, ACTOR, LEAGUE_ID)).toEqual({ ok: true, data: false });
    expect(calls.some((c: FakeCall) => c.table === 'league_staff')).toBe(false);
  });

  it('should answer not_found for an unknown league', async () => {
    const { db } = fakeDb({ 'leagues.select': { data: null } });

    expect(await canChangeLeagueScheduling(db, ACTOR, LEAGUE_ID)).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should fail, not refuse, when a read errors', async () => {
    const { db } = fakeDb({ 'leagues.select': league, 'user_profiles.select': { error: { message: 'boom' } } });

    expect(await canChangeLeagueScheduling(db, ACTOR, LEAGUE_ID)).toMatchObject({ ok: false, code: 'failed' });
  });
});
