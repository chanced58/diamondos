import {
  createOrganizationInputSchema,
  createOrganizationLeagueInputSchema,
  updateOrganizationInputSchema,
} from '../organization';
import { meResponseSchema } from '../mobile-me';

const UUID = '3f1c2b7e-5d4a-4c8e-9b1a-2e6d7f8a9b0c';

const ME_WITHOUT_ORG_ROLES = {
  apiVersion: 1,
  user: { id: UUID, email: 'pat@example.com', firstName: 'Pat', lastName: 'Lee' },
  memberships: [],
  leagueRoles: [],
};

describe('organization schemas', () => {
  it('lowercases and trims the admin email', () =>
    expect(
      createOrganizationInputSchema.parse({ name: 'Boise Little League', adminEmail: ' Pat@Example.COM ' })
        .adminEmail,
    ).toBe('pat@example.com'));
  it('rejects a one-letter name', () =>
    expect(createOrganizationLeagueInputSchema.safeParse({ organizationId: UUID, name: 'A' }).success).toBe(false));
  it('rejects a javascript: logo url', () =>
    expect(
      updateOrganizationInputSchema.safeParse({ organizationId: UUID, name: 'Org', logoUrl: 'javascript:alert(1)' })
        .success,
    ).toBe(false));
  it('accepts an https logo url and null', () => {
    expect(
      updateOrganizationInputSchema.safeParse({ organizationId: UUID, name: 'Org', logoUrl: 'https://x.com/a.png' })
        .success,
    ).toBe(true);
    expect(updateOrganizationInputSchema.safeParse({ organizationId: UUID, name: 'Org', logoUrl: null }).success).toBe(
      true,
    );
  });
  it('parses a /me payload without organizationRoles (older web)', () =>
    expect(meResponseSchema.parse(ME_WITHOUT_ORG_ROLES).organizationRoles).toBeUndefined());
  it('parses a /me payload with organizationRoles', () =>
    expect(
      meResponseSchema.parse({
        ...ME_WITHOUT_ORG_ROLES,
        organizationRoles: [{ organizationId: UUID, organizationName: 'Boise LL', organizationSlug: 'boise-ll' }],
      }).organizationRoles,
    ).toHaveLength(1));
});
