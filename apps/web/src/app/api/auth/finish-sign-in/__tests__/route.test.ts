import { NextRequest } from 'next/server';
import { POST } from '../route';

const mockGetUser = jest.fn();
const mockMaybeSingle = jest.fn();

jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: mockGetUser } }),
}));
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mockMaybeSingle }) }) }),
  }),
}));

const ORIGIN = 'http://localhost:3000';

function finish(headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) {
  return POST(
    new NextRequest(`${ORIGIN}/api/auth/finish-sign-in`, {
      method: 'POST',
      headers: { cookie: 'active-team-id=t1', ...headers },
    }),
  );
}

describe('POST /api/auth/finish-sign-in', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
    process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mockMaybeSingle.mockResolvedValue({ data: { is_platform_admin: false }, error: null });
  });

  it('should keep the active team for an ordinary user', async () => {
    const res = await finish();
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie') ?? '').not.toContain('active-team-id');
  });

  it('should clear the active team for a platform admin', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { is_platform_admin: true }, error: null });
    const res = await finish();
    expect(res.headers.get('set-cookie')).toMatch(/active-team-id=;/);
  });

  it('should answer 401 with no session', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    const res = await finish();
    expect(res.status).toBe(401);
    expect(mockMaybeSingle).not.toHaveBeenCalled();
  });

  it('should refuse a cross-site request', async () => {
    const res = await finish({ 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('should fail closed with no Origin and no app origin', async () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    delete process.env.APP_URL;
    const res = await finish({});
    expect(res.status).toBe(403);
  });

  it('should accept a matching Origin without Sec-Fetch-Site', async () => {
    const res = await finish({ origin: ORIGIN });
    expect(res.status).toBe(200);
  });
});
