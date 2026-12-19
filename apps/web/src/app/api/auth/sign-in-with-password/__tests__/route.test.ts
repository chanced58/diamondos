import { NextRequest } from 'next/server';
import { POST } from '../route';

const mockSignIn = jest.fn();
const mockMaybeSingle = jest.fn();

jest.mock('@supabase/ssr', () => ({
  createServerClient: (
    _url: string,
    _key: string,
    opts: { cookies: { setAll: (c: { name: string; value: string; options: object }[]) => void } },
  ) => ({
    auth: {
      signInWithPassword: async (creds: unknown) => {
        const result = await mockSignIn(creds);
        if (!result.error) opts.cookies.setAll([{ name: 'sb-auth', value: 'session', options: {} }]);
        return result;
      },
    },
  }),
}));
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mockMaybeSingle }) }) }),
  }),
}));

const ORIGIN = 'http://localhost:3000';

function signIn(body: unknown, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) {
  return POST(
    new NextRequest(`${ORIGIN}/api/auth/sign-in-with-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'active-team-id=t1', ...headers },
      body: JSON.stringify(body),
    }),
  );
}

describe('POST /api/auth/sign-in-with-password', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
    process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
    mockMaybeSingle.mockResolvedValue({ data: { is_platform_admin: false }, error: null });
  });

  it('should sign in with a lowercased email, set the session cookie and return a safe next path', async () => {
    mockSignIn.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    const res = await signIn({ email: ' Coach@Example.com ', password: 'secret123', next: '/teams/t1/roster' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, next: '/teams/t1/roster' });
    expect(mockSignIn).toHaveBeenCalledWith({ email: 'coach@example.com', password: 'secret123' });
    expect(res.headers.get('set-cookie')).toContain('sb-auth=session');
    expect(res.headers.get('set-cookie')).not.toContain('active-team-id');
  });

  it('should refuse an off-site next path', async () => {
    mockSignIn.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    const res = await signIn({ email: 'a@b.co', password: 'secret123', next: '//evil.example' });
    expect((await res.json()).next).toBe('/dashboard');
  });

  it('should clear the active team for a platform admin', async () => {
    mockSignIn.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    mockMaybeSingle.mockResolvedValue({ data: { is_platform_admin: true }, error: null });
    const res = await signIn({ email: 'a@b.co', password: 'secret123' });
    expect(res.headers.get('set-cookie')).toMatch(/active-team-id=;/);
  });

  it('should answer 401 with a plain message and no cookie for wrong credentials', async () => {
    mockSignIn.mockResolvedValue({
      data: { user: null },
      error: { code: 'invalid_credentials', status: 400, message: 'Invalid login credentials' },
    });
    const res = await signIn({ email: 'a@b.co', password: 'nope' });
    expect(res.status).toBe(401);
    expect((await res.json()).error).toMatch(/Incorrect email or password/);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('should pass a rate limit through as 429', async () => {
    mockSignIn.mockResolvedValue({
      data: { user: null },
      error: { code: 'over_request_rate_limit', status: 429, message: 'Too many' },
    });
    const res = await signIn({ email: 'a@b.co', password: 'nope' });
    expect(res.status).toBe(429);
  });

  it('should refuse a cross-site request before signing in', async () => {
    const res = await signIn(
      { email: 'a@b.co', password: 'secret123' },
      { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
    );
    expect(res.status).toBe(403);
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it('should refuse a request with neither header when no app origin is configured', async () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;
    const res = await signIn({ email: 'a@b.co', password: 'secret123' }, {});
    expect(res.status).toBe(403);
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it('should accept a matching Origin without sec-fetch-site', async () => {
    mockSignIn.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    const res = await signIn({ email: 'a@b.co', password: 'secret123' }, { origin: ORIGIN });
    expect(res.status).toBe(200);
  });

  it('should ask for both fields', async () => {
    const res = await signIn({ email: 'a@b.co' });
    expect(res.status).toBe(400);
    expect(mockSignIn).not.toHaveBeenCalled();
  });
});
