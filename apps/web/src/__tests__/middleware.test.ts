import { NextRequest } from 'next/server';
import { middleware } from '../middleware';

let mockUser: { id: string } | null = null;

jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { getUser: () => Promise.resolve({ data: { user: mockUser }, error: null }) },
  }),
}));

const ORIGINAL_ENV = process.env;

beforeEach(() => {
  mockUser = null;
  process.env = {
    ...ORIGINAL_ENV,
    NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.com',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
  };
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

function requestFor(pathname: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`https://example.com${pathname}`, { headers });
}

describe('middleware for a signed-out visitor', () => {
  it.each(['/practices', '/league/admin', '/players/me'])(
    'should redirect %s to /login with the path to return to',
    async (pathname) => {
      const response = await middleware(requestFor(pathname));

      expect(response.status).toBe(307);
      const location = new URL(response.headers.get('location') ?? '');
      expect(location.pathname).toBe('/login');
      expect(location.searchParams.get('redirectTo')).toBe(pathname);
    },
  );

  it.each(['/players/signup', '/l/some-league'])('should let %s through', async (pathname) => {
    const response = await middleware(requestFor(pathname));

    expect(response.headers.get('location')).toBeNull();
    expect(response.status).toBe(200);
  });
});

describe('middleware workspace memory for a signed-in user', () => {
  beforeEach(() => {
    mockUser = { id: 'user-1' };
  });

  it('should remember the organization workspace on /organization/boise-mens-baseball', async () => {
    const response = await middleware(requestFor('/organization/boise-mens-baseball'));
    expect(response.cookies.get('active-workspace')?.value).toBe('organization:boise-mens-baseball');
  });

  it('should remember the league workspace and league on /league/admin/games?leagueId=L1', async () => {
    const response = await middleware(requestFor('/league/admin/games?leagueId=L1'));
    expect(response.cookies.get('active-workspace')?.value).toBe('league');
    expect(response.cookies.get('active-league-id')?.value).toBe('L1');
  });

  it('should remember the team workspace on /dashboard', async () => {
    const response = await middleware(requestFor('/dashboard'));
    expect(response.cookies.get('active-workspace')?.value).toBe('team');
  });

  it('should not touch active-workspace on /settings/appearance', async () => {
    const response = await middleware(requestFor('/settings/appearance'));
    expect(response.cookies.get('active-workspace')).toBeUndefined();
  });

  it('should not write active-league-id on /league?leagueId=L1', async () => {
    const response = await middleware(requestFor('/league?leagueId=L1'));
    expect(response.cookies.get('active-league-id')).toBeUndefined();
  });

  it('should write no workspace or league cookie on a prefetch request', async () => {
    const response = await middleware(
      requestFor('/league/admin/games?leagueId=L1', { 'next-router-prefetch': '1' }),
    );
    expect(response.cookies.get('active-workspace')).toBeUndefined();
    expect(response.cookies.get('active-league-id')).toBeUndefined();
  });

  it('should forward leagueId as x-league-id and drop a client-sent x-league-id when the query has none', async () => {
    const withQuery = await middleware(requestFor('/league/admin?leagueId=L1'));
    expect(withQuery.headers.get('x-middleware-request-x-league-id')).toBe('L1');

    const without = await middleware(requestFor('/league/admin', { 'x-league-id': 'forged' }));
    expect(without.headers.get('x-middleware-request-x-league-id')).toBeNull();
  });
});
