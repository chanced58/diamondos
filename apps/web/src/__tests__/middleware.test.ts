import { NextRequest } from 'next/server';
import { middleware } from '../middleware';

let mockUser: { id: string } | null = null;
const mockGetUser = jest.fn(() => Promise.resolve({ data: { user: mockUser }, error: null }));

jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { getUser: mockGetUser },
  }),
}));

const ORIGINAL_ENV = process.env;

beforeEach(() => {
  mockUser = null;
  mockGetUser.mockClear();
  process.env = {
    ...ORIGINAL_ENV,
    NEXT_PUBLIC_SUPABASE_URL: 'https://db.example.com',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
  };
});

afterAll(() => {
  process.env = ORIGINAL_ENV;
});

const LEAGUE_ID = '11111111-2222-4333-8444-555555555555';
const TEAM_ID = '66666666-7777-4888-9999-aaaaaaaaaaaa';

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

  it.each(['/players/signup', '/l/some-league', '/demo/scorekeeper'])('should let %s through', async (pathname) => {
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
    expect(response.cookies.get('active-workspace')?.value).toBe(
      'organization:boise-mens-baseball',
    );
  });

  it('should remember the league workspace and league on /league/admin/games?leagueId=<uuid>', async () => {
    const response = await middleware(requestFor(`/league/admin/games?leagueId=${LEAGUE_ID}`));
    expect(response.cookies.get('active-workspace')?.value).toBe('league');
    expect(response.cookies.get('active-league-id')?.value).toBe(LEAGUE_ID);
  });

  it('should remember the league on /league/admin itself', async () => {
    const response = await middleware(requestFor(`/league/admin?leagueId=${LEAGUE_ID}`));
    expect(response.cookies.get('active-league-id')?.value).toBe(LEAGUE_ID);
  });

  it.each(['L1', 'x'.repeat(8000), `${LEAGUE_ID}x`])(
    'should not write active-league-id for a leagueId that is not a UUID (%#)',
    async (leagueId) => {
      const response = await middleware(
        requestFor(`/league/admin/games?leagueId=${encodeURIComponent(leagueId)}`),
      );
      expect(response.cookies.get('active-league-id')).toBeUndefined();
      expect(response.cookies.get('active-workspace')?.value).toBe('league');
    },
  );

  it('should not write active-league-id on a path that only starts like /league/admin', async () => {
    const response = await middleware(requestFor(`/league/administrators?leagueId=${LEAGUE_ID}`));
    expect(response.cookies.get('active-league-id')).toBeUndefined();
  });

  it.each(['Boise_Mens', 'a%20b', 'x'.repeat(101)])(
    'should write no workspace cookie for an organization slug no organization could have (%#)',
    async (slug) => {
      const response = await middleware(requestFor(`/organization/${slug}`));
      expect(response.cookies.get('active-workspace')).toBeUndefined();
    },
  );

  it('should set active-team-id on /teams/<uuid>', async () => {
    const response = await middleware(requestFor(`/teams/${TEAM_ID}/admin`));
    expect(response.cookies.get('active-team-id')?.value).toBe(TEAM_ID);
  });

  it.each(['not-a-team', 'x'.repeat(8000)])(
    'should not set active-team-id for a team id that is not a UUID (%#)',
    async (teamId) => {
      const response = await middleware(requestFor(`/teams/${teamId}/admin`));
      expect(response.cookies.get('active-team-id')).toBeUndefined();
    },
  );

  it('should remember the team workspace on /dashboard', async () => {
    const response = await middleware(requestFor('/dashboard'));
    expect(response.cookies.get('active-workspace')?.value).toBe('team');
  });

  it('should not touch active-workspace on /settings/appearance', async () => {
    const response = await middleware(requestFor('/settings/appearance'));
    expect(response.cookies.get('active-workspace')).toBeUndefined();
  });

  it('should not write active-league-id on /league?leagueId=<uuid>', async () => {
    const response = await middleware(requestFor(`/league?leagueId=${LEAGUE_ID}`));
    expect(response.cookies.get('active-league-id')).toBeUndefined();
  });

  it('should write no workspace or league cookie on a prefetch request', async () => {
    const response = await middleware(
      requestFor(`/league/admin/games?leagueId=${LEAGUE_ID}`, { 'next-router-prefetch': '1' }),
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

describe('InningLink canonical domain middleware', () => {
  it('redirects an old auth callback before refreshing the session', async () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://www.inninglink.com';
    const callback = '/auth/callback?token_hash=one-time&type=magiclink';
    const response = await middleware(new NextRequest('https://www.diamondos.app' + callback));
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('https://www.inninglink.com' + callback);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('does not redirect an installed mobile app calling the old API domain', async () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://www.inninglink.com';
    const response = await middleware(new NextRequest('https://www.diamondos.app/api/m/v1/me'));
    expect(response.headers.get('location')).toBeNull();
    expect(mockGetUser).toHaveBeenCalledTimes(1);
  });
});
