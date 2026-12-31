import type { MetadataRoute } from 'next';

/**
 * Keeps crawlers off the public league pages that multiply: every player, the
 * league stats tables, and every `?season=` (or sorted or filtered) copy of a
 * page. Each is built from about ten database reads on every visit. League homes,
 * team pages, awards and organization pages stay open to search engines.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      // Link previews load their image from this path with a query string.
      allow: '/l/*/opengraph-image',
      disallow: ['/l/*/player/', '/l/*/stats', '/l/*?'],
    },
  };
}
