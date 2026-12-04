import { NextRequest } from 'next/server';
import { GET } from '../route';

const mockExchange = jest.fn();
const mockGetUser = jest.fn();
const mockMaybeSingle = jest.fn();

jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { exchangeCodeForSession: mockExchange, getUser: mockGetUser },
  }),
}));
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mockMaybeSingle }) }) }),
  }),
}));
jest.mock('@/lib/auth/process-invite', () => ({ processInvite: jest.fn() }));

const ORIGIN = 'http://localhost:3000';

function callback(next: string) {
  return GET(
    new NextRequest(`${ORIGIN}/auth/callback?code=abc&next=${encodeURIComponent(next)}`, {
      headers: { cookie: 'active-team-id=t1' },
    }),
  );
}

describe('auth callback for platform admins', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
    mockExchange.mockResolvedValue({ error: null });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1', user_metadata: {} } } });
  });

  it('clears the active team cookie and keeps the requested deep link', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { is_platform_admin: true }, error: null });
    const res = await callback('/teams/t1/schedule');
    expect(res.headers.get('location')).toBe(`${ORIGIN}/teams/t1/schedule`);
    const cookie = res.cookies.get('active-team-id');
    expect(cookie?.value).toBe('');
    expect(res.headers.get('set-cookie')).toMatch(/active-team-id=;.*(Max-Age=0|Expires=Thu, 01 Jan 1970)/i);
  });

  it('leaves the active team cookie alone for everyone else', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { is_platform_admin: false }, error: null });
    const res = await callback('/dashboard');
    expect(res.headers.get('set-cookie') ?? '').not.toContain('active-team-id');
  });
});
