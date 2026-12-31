import type { MetadataRoute } from 'next';

/**
 * Search engines may fetch every league page. A page's `noindex` (a player who
 * opted out, a league with players under 18 or for signed-in viewers only) works
 * only when they can read it: a page they are blocked from can stay in results.
 */
const SEARCH_ENGINES = ['Googlebot', 'Bingbot', 'DuckDuckBot', 'Applebot', 'Slurp'];

/**
 * Keeps every other crawler off the public league pages that multiply: each
 * player, the league stats tables, and every `?season=` (or sorted or filtered)
 * copy of a page. Each is built from about ten database reads on every visit.
 * League homes, team pages, awards and organization pages stay open to all.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: SEARCH_ENGINES, allow: '/' },
      {
        userAgent: '*',
        // Link previews load their image from this path with a query string.
        allow: '/l/*/opengraph-image',
        disallow: ['/l/*/player/', '/l/*/stats', '/l/*?'],
      },
    ],
  };
}
