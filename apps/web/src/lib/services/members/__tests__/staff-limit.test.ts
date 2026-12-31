import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_TIER_FEATURES, STAFF_LIMIT, SubscriptionTier } from '@baseball/shared';
import { STAFF_LIMIT_HINT, STAFF_LIMIT_MESSAGE, isStaffLimitError, isStaffRole, refuseStaffOverLimit } from '../staff-limit';
import { fakeDb, type FakeCall } from '../../__tests__/fake-db';

const mockLoadTeamFeatures = jest.fn();
jest.mock('@/lib/features/effective-features', () => ({
  loadTeamFeatures: (...args: unknown[]) => mockLoadTeamFeatures(...args),
}));

const TEAM = '11111111-1111-4111-8111-111111111111';
const FREE = DEFAULT_TIER_FEATURES[SubscriptionTier.FREE as SubscriptionTier];
const STARTER = DEFAULT_TIER_FEATURES[SubscriptionTier.STARTER as SubscriptionTier];
const PRO = DEFAULT_TIER_FEATURES[SubscriptionTier.PRO as SubscriptionTier];

const member = (userId: string, role: string) => ({ user_id: userId, role });
const invitation = (email: string, role: string) => ({ email, role });

function teamDb(members: unknown[], invitations: unknown[], profiles: unknown[] = []) {
  return fakeDb({
    'team_members.select': { data: members },
    'team_invitations.select': { data: invitations },
    'user_profiles.select': { data: profiles },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockLoadTeamFeatures.mockResolvedValue(FREE);
});

describe('isStaffRole', () => {
  it('should count every role but player and parent as staff', () => {
    expect(['head_coach', 'assistant_coach', 'athletic_director', 'scorekeeper', 'staff'].every(isStaffRole)).toBe(true);
    expect(isStaffRole('player')).toBe(false);
    expect(isStaffRole('parent')).toBe(false);
    expect(isStaffRole(null)).toBe(false);
  });
});

describe('refuseStaffOverLimit', () => {
  it('should never count a team whose plan has unlimited staff', async () => {
    mockLoadTeamFeatures.mockResolvedValue(PRO);
    const { db, calls } = teamDb([], []);
    expect(await refuseStaffOverLimit(db, TEAM)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('should allow a Free team below the limit, counting active staff and pending staff invitations only', async () => {
    const { db, calls } = teamDb(
      [member('c1', 'head_coach'), member('p1', 'player'), member('par1', 'parent')],
      [invitation('a@x.co', 'scorekeeper'), invitation('par@x.co', 'parent')],
    );
    expect(await refuseStaffOverLimit(db, TEAM)).toBeNull();
    const counts = calls.filter((c: FakeCall) => c.table !== 'user_profiles');
    expect(counts.find((c) => c.table === 'team_members')?.filters).toEqual({ team_id: TEAM, is_active: true });
    expect(counts.find((c) => c.table === 'team_invitations')?.filters).toEqual({ team_id: TEAM, status: 'pending' });
  });

  it(`should refuse a Free team at ${STAFF_LIMIT} staff, invitations and people recorded by name included`, async () => {
    const { db } = teamDb(
      [member('c1', 'head_coach'), member('c2', 'assistant_coach')],
      [invitation('noemail_1@placeholder.internal', 'staff')],
    );
    expect(await refuseStaffOverLimit(db, TEAM)).toEqual({ ok: false, code: 'conflict', error: STAFF_LIMIT_MESSAGE });
    expect(STAFF_LIMIT_MESSAGE).toBe(`Teams on this plan can have up to ${STAFF_LIMIT} coaching staff. Upgrade the team's plan to add more.`);
  });

  it('should not count a seat the write already holds', async () => {
    const { db } = teamDb(
      [member('c1', 'head_coach'), member('c2', 'assistant_coach')],
      [invitation('pending@x.co', 'staff')],
    );
    expect(await refuseStaffOverLimit(db, TEAM, { email: 'Pending@X.co' })).toBeNull();
    expect(await refuseStaffOverLimit(db, TEAM, { userId: 'c2' })).toBeNull();
    expect(await refuseStaffOverLimit(db, TEAM, { email: 'new@x.co', userId: 'someone' })).toMatchObject({ code: 'conflict' });
  });

  it('should count a member who still has a pending invitation once', async () => {
    const { db } = teamDb(
      [member('c1', 'head_coach'), member('c2', 'assistant_coach')],
      [invitation('c2@x.co', 'assistant_coach')],
      [{ email: 'C2@x.co' }, { email: null }],
    );
    expect(await refuseStaffOverLimit(db, TEAM)).toBeNull();
  });

  it('should hold a Starter team to the same limit', async () => {
    mockLoadTeamFeatures.mockResolvedValue(STARTER);
    const { db } = teamDb([member('c1', 'head_coach'), member('c2', 'assistant_coach'), member('c3', 'scorekeeper')], []);
    expect(await refuseStaffOverLimit(db, TEAM)).toEqual({ ok: false, code: 'conflict', error: STAFF_LIMIT_MESSAGE });
  });

  it('should fail rather than guess when the count cannot be read', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { db } = fakeDb({ 'team_members.select': { error: { message: 'boom' } }, 'team_invitations.select': { data: [] } });
    expect(await refuseStaffOverLimit(db, TEAM)).toMatchObject({ ok: false, code: 'failed' });
  });
});

describe('the database refusal', () => {
  const migration = readFileSync(
    resolve(__dirname, '../../../../../../..', 'supabase/migrations/20270103000001_four_plan_matrix.sql'),
    'utf8',
  );

  it('should recognise the database refusing a seat past the limit by its HINT only', () => {
    expect(isStaffLimitError({ code: 'P0001', message: 'x', hint: STAFF_LIMIT_HINT })).toBe(true);
    expect(isStaffLimitError({ code: 'P0001', message: 'x', hint: 'team_branding_change_not_allowed' })).toBe(false);
    expect(isStaffLimitError({ code: '23505', message: 'duplicate' })).toBe(false);
    expect(isStaffLimitError(null)).toBe(false);
    expect(isStaffLimitError('staff_limit_reached')).toBe(false);
  });

  it('should hold the same limit, HINT and message as the database triggers', () => {
    expect(migration).toContain(`v_limit constant integer := ${STAFF_LIMIT};`);
    expect(migration).toContain(`hint = '${STAFF_LIMIT_HINT}'`);
    expect(migration).toContain(`'${STAFF_LIMIT_MESSAGE.replace(/'/g, "''")}'`);
  });
});
