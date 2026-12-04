import {
  createOrganizationInputSchema,
  createOrganizationLeagueInputSchema,
  moveLeagueInputSchema,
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
  it('moveLeagueInputSchema accepts a null organization and rejects a bad league id', () => {
    expect(moveLeagueInputSchema.safeParse({ leagueId: UUID, organizationId: null }).success).toBe(true);
    expect(moveLeagueInputSchema.safeParse({ leagueId: UUID, organizationId: UUID }).success).toBe(true);
    expect(moveLeagueInputSchema.safeParse({ leagueId: 'x', organizationId: UUID }).success).toBe(false);
    expect(moveLeagueInputSchema.safeParse({ leagueId: UUID }).success).toBe(false);
  });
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
  it('rejects a one-letter state code', () =>
    expect(updateOrganizationInputSchema.safeParse({ organizationId: UUID, name: 'Org', stateCode: 'I' }).success).toBe(
      false,
    ));
  it('rejects digits', () =>
    expect(updateOrganizationInputSchema.safeParse({ organizationId: UUID, name: 'Org', stateCode: '12' }).success).toBe(
      false,
    ));
  it('treats an empty state code as cleared', () => {
    expect(updateOrganizationInputSchema.parse({ organizationId: UUID, name: 'Org', stateCode: '' }).stateCode).toBeNull();
    expect(updateOrganizationInputSchema.parse({ organizationId: UUID, name: 'Org', stateCode: null }).stateCode).toBeNull();
    expect(updateOrganizationInputSchema.parse({ organizationId: UUID, name: 'Org', stateCode: 'id' }).stateCode).toBe('id');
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
