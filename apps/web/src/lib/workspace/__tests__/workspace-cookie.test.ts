import {
  formatWorkspaceCookie,
  isOrganizationSlug,
  isPrefetchRequest,
  isUuid,
  parseWorkspaceCookie,
  type RememberedWorkspace,
} from '../workspace-cookie';

describe('workspace cookie', () => {
  it.each<RememberedWorkspace>([
    { kind: 'team' },
    { kind: 'league' },
    { kind: 'organization', slug: 'boise-mens-baseball' },
  ])('should round-trip %j', (workspace) => {
    expect(parseWorkspaceCookie(formatWorkspaceCookie(workspace))).toEqual(workspace);
  });

  it.each([
    'bogus',
    '',
    'organization:',
    'organization:Bad Slug',
    `organization:${'a'.repeat(101)}`,
    undefined,
    null,
  ])('should parse %p to null', (value) => {
    expect(parseWorkspaceCookie(value)).toBeNull();
  });

  it('should accept only UUIDs as ids', () => {
    expect(isUuid('11111111-2222-4333-8444-555555555555')).toBe(true);
    expect(isUuid('L1')).toBe(false);
    expect(isUuid(`11111111-2222-4333-8444-555555555555${'0'.repeat(10)}`)).toBe(false);
    expect(isUuid(null)).toBe(false);
  });

  it('should accept only lowercase letters, digits and hyphens up to 100 characters as a slug', () => {
    expect(isOrganizationSlug('boise-mens-baseball-2')).toBe(true);
    expect(isOrganizationSlug('a'.repeat(100))).toBe(true);
    expect(isOrganizationSlug('a'.repeat(101))).toBe(false);
    expect(isOrganizationSlug('Boise')).toBe(false);
    expect(isOrganizationSlug('a b')).toBe(false);
    expect(isOrganizationSlug('')).toBe(false);
    expect(isOrganizationSlug(null)).toBe(false);
  });

  it('should detect prefetch requests', () => {
    expect(isPrefetchRequest(new Headers({ 'next-router-prefetch': '1' }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ purpose: 'prefetch' }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ 'sec-purpose': 'prefetch;prerender' }))).toBe(true);
    expect(isPrefetchRequest(new Headers())).toBe(false);
  });
});
