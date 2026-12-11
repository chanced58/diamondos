import {
  formatWorkspaceCookie,
  isPrefetchRequest,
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

  it.each(['bogus', '', 'organization:', undefined, null])(
    'should parse %p to null',
    (value) => {
      expect(parseWorkspaceCookie(value)).toBeNull();
    },
  );

  it('should detect prefetch requests', () => {
    expect(isPrefetchRequest(new Headers({ 'next-router-prefetch': '1' }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ purpose: 'prefetch' }))).toBe(true);
    expect(isPrefetchRequest(new Headers({ 'sec-purpose': 'prefetch;prerender' }))).toBe(true);
    expect(isPrefetchRequest(new Headers())).toBe(false);
  });
});
