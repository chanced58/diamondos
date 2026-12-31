import robots from '../robots';

/** The longest robots.txt pattern matching the path, as crawlers compare them. */
function longestMatch(patterns: string | string[] | undefined, path: string): number {
  const matching = [patterns ?? []].flat().filter((pattern) =>
    new RegExp(
      '^' + pattern.split('*').map((part) => part.replace(/[.?+^$()[\]{}|\\]/g, '\\$&')).join('.*'),
    ).test(path),
  );
  return Math.max(0, ...matching.map((pattern) => pattern.length));
}

/** Whether a crawler that follows robots.txt may fetch the path. */
function isAllowed(path: string): boolean {
  const { rules } = robots();
  const rule = Array.isArray(rules) ? rules[0] : rules;
  return longestMatch(rule.allow, path) >= longestMatch(rule.disallow, path);
}

describe('robots.txt', () => {
  it.each([
    '/l/some-league/player/5f0c',
    '/l/some-league/player/5f0c?season=Fall',
    '/l/some-league/stats',
    '/l/some-league?season=Fall%202025',
    '/l/some-league/team/5f0c?season=Fall',
  ])('keeps crawlers off %s', (path) => {
    expect(isAllowed(path)).toBe(false);
  });

  it.each([
    '/',
    '/pricing',
    '/leagues',
    '/login',
    '/l/some-league',
    '/l/some-league/team/5f0c',
    '/l/some-league/opengraph-image?1a2b3c',
    '/l/some-league/awards',
    '/o/some-organization',
    '/p/some-player',
  ])('leaves %s open', (path) => {
    expect(isAllowed(path)).toBe(true);
  });
});
