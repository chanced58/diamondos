/**
 * Request header the middleware sets to the request's pathname, so server
 * layouts (which aren't told the path) can read it with `headers()`. The
 * middleware always overwrites it, so a client-sent value never gets through.
 */
export const PATHNAME_HEADER = 'x-pathname';

/**
 * Request header the middleware sets to the `leagueId` query parameter, or
 * deletes when there is none, so server layouts can read which league a page
 * asked for. A client-sent value never gets through.
 */
export const LEAGUE_ID_HEADER = 'x-league-id';
