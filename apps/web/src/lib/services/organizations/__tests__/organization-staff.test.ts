import { addOrganizationAdmin, removeOrganizationAdmin } from '../organization-staff';
import type { FakeCall, FakeResult } from '../../__tests__/fake-db';
import { ACTOR, ORG_ID, STAFF_ID, orgDb, orgSeat } from './helpers';

/** organization_staff reads: the actor's seat; anything else gets `other`. */
function staff(other: FakeResult, seat: FakeResult = orgSeat) {
  return (call: FakeCall): FakeResult => (call.filters.user_id === ACTOR ? seat : other);
}

const byEmail = (userId: string | null) => ({ data: userId ? { id: userId } : null });

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('addOrganizationAdmin', () => {
  const input = { organizationId: ORG_ID, email: 'ann@example.com' };

  it('seats an existing account', async () => {
    const { db, insertedInto, inviteUserByEmail } = orgDb({
      'organization_staff.select': staff({ data: null }),
      'user_profiles.select': byEmail('u2'),
      'organization_staff.insert': { data: { id: STAFF_ID } },
    });

    expect(await addOrganizationAdmin(db, ACTOR, input)).toEqual({ ok: true, data: { staffId: STAFF_ID, invited: false } });
    expect(insertedInto('organization_staff')).toEqual([{ organization_id: ORG_ID, user_id: 'u2', is_active: true }]);
    expect(inviteUserByEmail).not.toHaveBeenCalled();
  });

  it('invites someone with no account, then seats them', async () => {
    const { db, insertedInto, inviteUserByEmail } = orgDb(
      {
        'organization_staff.select': staff({ data: null }),
        'user_profiles.select': byEmail(null),
        'organization_staff.insert': { data: { id: STAFF_ID } },
      },
      { userId: 'new-1' },
    );

    expect(await addOrganizationAdmin(db, ACTOR, { ...input, firstName: 'Ann' })).toEqual({ ok: true, data: { staffId: STAFF_ID, invited: true } });
    expect(inviteUserByEmail).toHaveBeenCalledTimes(1);
    expect(insertedInto('organization_staff')).toEqual([{ organization_id: ORG_ID, user_id: 'new-1', is_active: true }]);
  });

  it('seats an existing auth account whose profile email is stale, without inviting', async () => {
    const { db, insertedInto, inviteUserByEmail, rpc } = orgDb(
      {
        'organization_staff.select': staff({ data: null }),
        'user_profiles.select': byEmail(null),
        'organization_staff.insert': { data: { id: STAFF_ID } },
      },
      {},
      { data: 'u3' },
    );

    expect(await addOrganizationAdmin(db, ACTOR, { ...input, email: ' Ann@Example.com ' })).toEqual({
      ok: true,
      data: { staffId: STAFF_ID, invited: false },
    });
    expect(rpc).toHaveBeenCalledWith('find_auth_user_id_by_email', { p_email: 'ann@example.com' });
    expect(inviteUserByEmail).not.toHaveBeenCalled();
    expect(insertedInto('organization_staff')).toEqual([{ organization_id: ORG_ID, user_id: 'u3', is_active: true }]);
  });

  it('answers failed when the auth account lookup fails, and logs no email', async () => {
    const { db, insertedInto, inviteUserByEmail } = orgDb(
      {
        'organization_staff.select': staff({ data: null }),
        'user_profiles.select': byEmail(null),
      },
      {},
      { data: null, error: { message: 'rpc down' } },
    );

    const result = await addOrganizationAdmin(db, ACTOR, input);

    expect(result).toEqual(expect.objectContaining({ ok: false, code: 'failed' }));
    expect(inviteUserByEmail).not.toHaveBeenCalled();
    expect(insertedInto('organization_staff')).toEqual([]);
    const logged = (console.error as jest.Mock).mock.calls.flat().map(String).join(' ');
    expect(logged).toContain('step=auth-lookup');
    expect(logged).not.toContain('ann@example.com');
  });

  it('reactivates an inactive seat instead of inserting a second', async () => {
    const { db, insertedInto, updatedIn } = orgDb({
      'organization_staff.select': staff({ data: { id: STAFF_ID, is_active: false } }),
      'user_profiles.select': byEmail('u2'),
      'organization_staff.update': { data: [{ id: STAFF_ID }] },
    });

    expect(await addOrganizationAdmin(db, ACTOR, input)).toEqual({ ok: true, data: { staffId: STAFF_ID, invited: false } });
    expect(insertedInto('organization_staff')).toEqual([]);
    expect(updatedIn('organization_staff')).toEqual([{ payload: { is_active: true }, filters: { id: STAFF_ID } }]);
  });

  it('answers conflict for someone already an admin', async () => {
    const { db, insertedInto, updatedIn } = orgDb({
      'organization_staff.select': staff({ data: { id: STAFF_ID, is_active: true } }),
      'user_profiles.select': byEmail('u2'),
    });

    expect(await addOrganizationAdmin(db, ACTOR, input)).toEqual({ ok: false, code: 'conflict', error: 'They are already an organization admin.' });
    expect(insertedInto('organization_staff')).toEqual([]);
    expect(updatedIn('organization_staff')).toEqual([]);
  });

  it('refuses someone who is not an org admin', async () => {
    const { db, inviteUserByEmail } = orgDb({ 'organization_staff.select': staff({ data: null }, { data: null }) });
    expect(await addOrganizationAdmin(db, ACTOR, input)).toMatchObject({ code: 'not_found' });
    expect(inviteUserByEmail).not.toHaveBeenCalled();
  });
});

describe('removeOrganizationAdmin', () => {
  const input = { organizationId: ORG_ID, staffId: STAFF_ID };

  it('deactivates another admin’s seat', async () => {
    const { db, updatedIn } = orgDb({
      'organization_staff.select': staff({ data: { id: STAFF_ID, user_id: 'u2' } }),
      'organization_staff.update': { data: [{ id: STAFF_ID }] },
    });

    expect(await removeOrganizationAdmin(db, ACTOR, input)).toEqual({ ok: true, data: { staffId: STAFF_ID } });
    expect(updatedIn('organization_staff')).toEqual([{ payload: { is_active: false }, filters: { id: STAFF_ID, organization_id: ORG_ID } }]);
  });

  it('refuses removing your own seat', async () => {
    const { db, updatedIn } = orgDb({
      'organization_staff.select': (call: FakeCall) => (call.filters.id ? { data: { id: STAFF_ID, user_id: ACTOR } } : orgSeat),
    });

    expect(await removeOrganizationAdmin(db, ACTOR, input)).toEqual({ ok: false, code: 'forbidden', error: 'You can’t remove yourself.' });
    expect(updatedIn('organization_staff')).toEqual([]);
  });

  it('maps the last-admin guard to conflict', async () => {
    const { db } = orgDb({
      'organization_staff.select': staff({ data: { id: STAFF_ID, user_id: 'u2' } }),
      'organization_staff.update': { error: { code: 'P0001', hint: 'last_organization_admin', message: 'An organization must keep at least one admin.' } },
    });

    expect(await removeOrganizationAdmin(db, ACTOR, input)).toEqual({
      ok: false,
      code: 'conflict',
      error: 'An organization must keep at least one admin.',
    });
  });

  it('answers not_found for a seat outside the organization', async () => {
    const { db } = orgDb({ 'organization_staff.select': staff({ data: null }) });
    expect(await removeOrganizationAdmin(db, ACTOR, input)).toMatchObject({ code: 'not_found' });
  });
});
