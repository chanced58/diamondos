import { authorizeOrganizationAdmin } from '../authorize';
import { ACTOR, ORG_ID, orgDb, orgSeat, platformAdmin } from './helpers';

const organizationRow = { data: { id: ORG_ID, name: 'Valley Baseball', slug: 'valley-baseball' } };

describe('authorizeOrganizationAdmin', () => {
  it('should pass an admin with a seat', async () => {
    const fake = orgDb({ 'organization_staff.select': orgSeat });
    expect(await authorizeOrganizationAdmin(fake.db, ACTOR, ORG_ID)).toEqual({
      ok: true,
      data: { organization: { id: ORG_ID, name: 'Valley Baseball', slug: 'valley-baseball' } },
    });
  });

  it('should answer not found for a platform admin with no seat by default', async () => {
    const fake = orgDb({ 'organization_staff.select': { data: null }, 'user_profiles.select': platformAdmin });
    expect(await authorizeOrganizationAdmin(fake.db, ACTOR, ORG_ID)).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should pass a platform admin with no seat when allowed', async () => {
    const fake = orgDb({
      'organization_staff.select': { data: null },
      'user_profiles.select': platformAdmin,
      'organizations.select': organizationRow,
    });
    expect(await authorizeOrganizationAdmin(fake.db, ACTOR, ORG_ID, { allowPlatformAdmin: true })).toEqual({
      ok: true,
      data: { organization: { id: ORG_ID, name: 'Valley Baseball', slug: 'valley-baseball' } },
    });
  });

  it('should still answer not found to someone who is neither', async () => {
    const fake = orgDb({
      'organization_staff.select': { data: null },
      'user_profiles.select': { data: { is_platform_admin: false } },
      'organizations.select': organizationRow,
    });
    expect(await authorizeOrganizationAdmin(fake.db, ACTOR, ORG_ID, { allowPlatformAdmin: true })).toEqual({
      ok: false,
      code: 'not_found',
      error: 'Organization not found.',
    });
  });

  it('should answer not found to a platform admin for an organization that does not exist', async () => {
    const fake = orgDb({
      'organization_staff.select': { data: null },
      'user_profiles.select': platformAdmin,
      'organizations.select': { data: null },
    });
    expect(await authorizeOrganizationAdmin(fake.db, ACTOR, ORG_ID, { allowPlatformAdmin: true })).toMatchObject({
      ok: false,
      code: 'not_found',
    });
  });
});
