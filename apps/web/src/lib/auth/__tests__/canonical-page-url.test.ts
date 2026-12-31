import { canonicalPageUrl } from '../canonical-page-url';

const savedEnv = process.env;

beforeEach(() => {
  process.env = { ...savedEnv, NEXT_PUBLIC_APP_URL: 'https://www.inninglink.com' };
});

afterEach(() => {
  process.env = savedEnv;
});

const page = {
  method: 'GET',
  host: 'www.diamondos.app',
  pathname: '/l/example',
  search: '?season=2026&view=all',
};

describe('canonicalPageUrl', () => {
  it.each(['diamondos.app', 'www.diamondos.app', 'inninglink.com'])(
    'redirects browser navigation from %s to the new canonical address',
    (host) => {
      expect(canonicalPageUrl({ ...page, host })?.href).toBe(
        'https://www.inninglink.com/l/example?season=2026&view=all',
      );
    },
  );

  it.each(['magiclink', 'invite', 'recovery'])('preserves a %s token before the callback on either host', (type) => {
    const callback = {
      ...page,
      pathname: '/auth/callback',
      search: '?token_hash=one%2Btime%2Ftoken&type=' + type,
    };
    expect(canonicalPageUrl(callback)?.href).toBe(
      'https://www.inninglink.com/auth/callback' + callback.search,
    );
    process.env.NEXT_PUBLIC_APP_URL = 'https://www.diamondos.app';
    expect(canonicalPageUrl({ ...callback, host: 'www.inninglink.com' })?.href).toBe(
      'https://www.diamondos.app/auth/callback' + callback.search,
    );
  });

  it('preserves a legacy PKCE authorization code for the canonical callback', () => {
    const callback = {
      ...page,
      pathname: '/auth/callback',
      search: '?code=one-time&next=%2Fdashboard',
    };
    expect(canonicalPageUrl(callback)?.href).toBe(
      'https://www.inninglink.com/auth/callback?code=one-time&next=%2Fdashboard',
    );
  });

  it.each([
    ['https://www.inninglink.com', 'www.diamondos.app'],
    ['https://www.diamondos.app', 'www.inninglink.com'],
  ])('keeps site settings API requests on their original host with canonical %s', (origin, host) => {
    process.env.NEXT_PUBLIC_APP_URL = origin;
    expect(canonicalPageUrl({ ...page, host, pathname: '/api/site-settings' })).toBeNull();
  });

  it('redirects HEAD requests too', () => {
    expect(canonicalPageUrl({ ...page, method: 'HEAD' })?.hostname).toBe('www.inninglink.com');
  });

  it.each(['/api', '/api/health', '/api/m/v1/me', '/api/games/id/finalize', '/_next/static/chunk.js', '/manifest.json', '/sw.js', '/icons/icon.png', '/.well-known/apple-app-site-association'])(
    'leaves %s on the original host',
    (pathname) => {
      expect(canonicalPageUrl({ ...page, pathname })).toBeNull();
    },
  );

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('leaves %s requests on the original host', (method) => {
    expect(canonicalPageUrl({ ...page, method })).toBeNull();
  });

  it.each(['www.inninglink.com', 'baseballcoachesapp.onrender.com', 'diamondos.app.example.com', 'localhost:3001'])(
    'does not redirect requests from %s',
    (host) => {
      expect(canonicalPageUrl({ ...page, host })).toBeNull();
    },
  );

  it.each(['', 'not-a-url', 'http://localhost:3001', 'https://preview.example.com'])(
    'does not redirect if the configured address is %s',
    (origin) => {
      process.env.NEXT_PUBLIC_APP_URL = origin;
      expect(canonicalPageUrl(page)).toBeNull();
    },
  );
});
