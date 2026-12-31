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

/** Whether this crawler may fetch the path: it follows the group naming it, else the `*` group. */
function isAllowed(crawler: string, path: string): boolean {
  const groups = [robots().rules].flat();
  const names = (group: (typeof groups)[number]) => [group.userAgent ?? '*'].flat();
  const group =
    groups.find((g) => names(g).includes(crawler)) ?? groups.find((g) => names(g).includes('*'));
  if (!group) return true;
  return longestMatch(group.allow, path) >= longestMatch(group.disallow, path);
}

const MULTIPLYING_PAGES = [
  '/l/some-league/player/5f0c',
  '/l/some-league/stats',
  '/l/some-league?season=Fall%202025',
  '/l/some-league/team/5f0c?season=Fall',
];

describe('robots.txt', () => {
  it.each(MULTIPLYING_PAGES)('keeps other crawlers off %s', (path) => {
    expect(isAllowed('SomeOtherBot', path)).toBe(false);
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
  ])('leaves %s open to other crawlers', (path) => {
    expect(isAllowed('SomeOtherBot', path)).toBe(true);
  });

  // A page's noindex (a player who opted out, players under 18, a signed-in-only
  // league) works only when the search engine may fetch the page and read it.
  it.each(['Googlebot', 'Bingbot', 'DuckDuckBot', 'Applebot'])(
    'lets %s read the noindex on every league page',
    (crawler) => {
      expect(MULTIPLYING_PAGES.filter((path) => !isAllowed(crawler, path))).toEqual([]);
    },
  );
});
