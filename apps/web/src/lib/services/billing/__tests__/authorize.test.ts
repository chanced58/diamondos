import { fakeDb, type FakeResult } from '../../__tests__/fake-db';
import { authorizeBilling } from '../authorize';

const TEAM_ID = '44444444-4444-4444-8444-444444444444';
const ORG_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR = 'actor-1';
const team: FakeResult = { data: { id: TEAM_ID, name: 'Hawks' } };
const seat = (role: string): FakeResult => ({ data: { role } });
const admin: FakeResult = { data: { is_platform_admin: true } };
const notAdmin: FakeResult = { data: { is_platform_admin: false } };
const orgSeat: FakeResult = { data: { organizations: { id: ORG_ID, name: 'Valley', slug: 'valley' } } };

const teamRef = { type: 'team', id: TEAM_ID } as const;
const orgRef = { type: 'organization', id: ORG_ID } as const;

describe('authorizeBilling', () => {
  const original = process.env.BILLING_PAGE_ENABLED;
  beforeEach(() => {
    process.env.BILLING_PAGE_ENABLED = 'true';
  });
  afterAll(() => {
    if (original === undefined) delete process.env.BILLING_PAGE_ENABLED;
    else process.env.BILLING_PAGE_ENABLED = original;
  });

  it.each(['head_coach', 'athletic_director'])('should let a %s change team billing', async (role) => {
    const { db } = fakeDb({ 'user_profiles.select': notAdmin, 'teams.select': team, 'team_members.select': seat(role) });
    const result = await authorizeBilling(db, ACTOR, teamRef);
    expect(result).toEqual({ ok: true, data: { owner: { type: 'team', id: TEAM_ID, name: 'Hawks', slug: null }, readOnly: false } });
  });

  it.each(['assistant_coach', 'player', 'parent'])('should answer not_found for a %s on the team', async (role) => {
    const { db } = fakeDb({ 'user_profiles.select': notAdmin, 'teams.select': team, 'team_members.select': seat(role) });
    expect(await authorizeBilling(db, ACTOR, teamRef)).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should answer not_found for a stranger to the team', async () => {
    const { db } = fakeDb({ 'user_profiles.select': notAdmin, 'teams.select': team, 'team_members.select': { data: null } });
    expect(await authorizeBilling(db, ACTOR, teamRef)).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should open team billing read-only for a platform admin with no seat', async () => {
    const { db } = fakeDb({ 'user_profiles.select': admin, 'teams.select': team, 'team_members.select': { data: null } });
    expect(await authorizeBilling(db, ACTOR, teamRef)).toMatchObject({ ok: true, data: { readOnly: true } });
  });

  it('should let a platform admin who is also the head coach change team billing', async () => {
    const { db } = fakeDb({ 'user_profiles.select': admin, 'teams.select': team, 'team_members.select': seat('head_coach') });
    expect(await authorizeBilling(db, ACTOR, teamRef)).toMatchObject({ ok: true, data: { readOnly: false } });
  });

  it('should answer not_found for a team that does not exist, even for a platform admin', async () => {
    const { db } = fakeDb({ 'user_profiles.select': admin, 'teams.select': { data: null }, 'team_members.select': { data: null } });
    expect(await authorizeBilling(db, ACTOR, teamRef)).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should let an organization admin change organization billing', async () => {
    const { db } = fakeDb({ 'user_profiles.select': notAdmin, 'organization_staff.select': orgSeat });
    const result = await authorizeBilling(db, ACTOR, orgRef);
    expect(result).toEqual({
      ok: true,
      data: { owner: { type: 'organization', id: ORG_ID, name: 'Valley', slug: 'valley' }, readOnly: false },
    });
  });

  it('should answer not_found for a league admin with no organization seat', async () => {
    const { db } = fakeDb({ 'user_profiles.select': notAdmin, 'organization_staff.select': { data: null } });
    expect(await authorizeBilling(db, ACTOR, orgRef)).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should open organization billing read-only for a platform admin with no seat', async () => {
    const { db } = fakeDb({
      'user_profiles.select': admin,
      'organization_staff.select': { data: null },
      'organizations.select': { data: { id: ORG_ID, name: 'Valley', slug: 'valley' } },
    });
    expect(await authorizeBilling(db, ACTOR, orgRef)).toMatchObject({ ok: true, data: { readOnly: true } });
  });

  it('should answer failed, never access, when a read fails', async () => {
    const teamFailed = fakeDb({ 'user_profiles.select': notAdmin, 'teams.select': { error: { message: 'x' } }, 'team_members.select': seat('head_coach') });
    expect(await authorizeBilling(teamFailed.db, ACTOR, teamRef)).toMatchObject({ ok: false, code: 'failed' });
    const adminFailed = fakeDb({ 'user_profiles.select': { error: { message: 'x' } } });
    expect(await authorizeBilling(adminFailed.db, ACTOR, teamRef)).toMatchObject({ ok: false, code: 'failed' });
    const orgFailed = fakeDb({ 'user_profiles.select': notAdmin, 'organization_staff.select': { error: { message: 'x' } } });
    expect(await authorizeBilling(orgFailed.db, ACTOR, orgRef)).toMatchObject({ ok: false, code: 'failed' });
  });

  it('should answer not_found to everyone but a platform admin while the page is closed', async () => {
    delete process.env.BILLING_PAGE_ENABLED;
    const coach = fakeDb({ 'user_profiles.select': notAdmin, 'teams.select': team, 'team_members.select': seat('head_coach') });
    expect(await authorizeBilling(coach.db, ACTOR, teamRef)).toMatchObject({ ok: false, code: 'not_found' });
    const platform = fakeDb({ 'user_profiles.select': admin, 'teams.select': team, 'team_members.select': { data: null } });
    expect(await authorizeBilling(platform.db, ACTOR, teamRef)).toMatchObject({ ok: true, data: { readOnly: true } });
  });
});
