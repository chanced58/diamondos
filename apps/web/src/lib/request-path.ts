/**
 * Request header the middleware sets to the request's pathname, so server
 * layouts (which aren't told the path) can read it with `headers()`. The
 * middleware always overwrites it, so a client-sent value never gets through.
 */
export const PATHNAME_HEADER = 'x-pathname';
