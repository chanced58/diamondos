import { getAppOrigin } from './app-origin';

// Keep the former domain in the allowlist so previously issued links can land
// on the canonical host before consuming an authentication token. Current web
// email sign-in uses token hashes; a legacy PKCE code still needs the verifier
// cookie on the canonical host, otherwise the callback asks for a new link.
const OWNED_HOSTS = new Set([
  'inninglink.com',
  'www.inninglink.com',
  'diamondos.app',
  'www.diamondos.app',
]);

interface PageRequest {
  method: string;
  host: string;
  pathname: string;
  search: string;
}

/** Redirect browser navigation only. Installed mobile API clients keep their host. */
export function canonicalPageUrl(request: PageRequest): URL | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const { pathname, search } = request;
  if (/^\/(?:api|_next|\.well-known)(?:\/|$)/.test(pathname)) return null;
  if (/\.(?:css|js|map|json|ico|svg|png|jpg|jpeg|gif|webp|woff2?|txt|xml)$/i.test(pathname)) return null;

  const host = request.host.toLowerCase();
  if (!OWNED_HOSTS.has(host)) return null;

  let canonical: URL;
  try {
    canonical = new URL(getAppOrigin());
  } catch {
    return null;
  }
  if (canonical.protocol !== 'https:' || !OWNED_HOSTS.has(canonical.host) || canonical.host === host) return null;
  if (canonical.username || canonical.password) return null;

  canonical.pathname = pathname;
  canonical.search = search;
  canonical.hash = '';
  return canonical;
}
