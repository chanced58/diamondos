import { NextRequest } from 'next/server';
import { GET } from '../route';

const mockExchange = jest.fn();
const mockGetUser = jest.fn();
const mockVerifyOtp = jest.fn();
const mockMaybeSingle = jest.fn();

jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { exchangeCodeForSession: mockExchange, getUser: mockGetUser, verifyOtp: mockVerifyOtp },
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

describe('auth callback for password reset links', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
    mockVerifyOtp.mockResolvedValue({ error: null });
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1', user_metadata: {} } } });
    mockMaybeSingle.mockResolvedValue({ data: { is_platform_admin: false }, error: null });
  });

  it('should land a recovery link with no next on the set-password page', async () => {
    const res = await GET(new NextRequest(`${ORIGIN}/auth/callback?token_hash=h&type=recovery`));
    expect(mockVerifyOtp).toHaveBeenCalledWith({ token_hash: 'h', type: 'recovery' });
    expect(res.headers.get('location')).toBe(`${ORIGIN}/settings/password?reset=1`);
  });

  it('should keep a recovery link’s own next', async () => {
    const res = await GET(
      new NextRequest(`${ORIGIN}/auth/callback?token_hash=h&type=recovery&next=${encodeURIComponent('/players/me')}`),
    );
    expect(res.headers.get('location')).toBe(`${ORIGIN}/players/me`);
  });

  it('should send a failed verification back to login', async () => {
    mockVerifyOtp.mockResolvedValue({ error: { message: 'expired' } });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await GET(new NextRequest(`${ORIGIN}/auth/callback?token_hash=h&type=recovery`));
    expect(res.headers.get('location')).toBe(`${ORIGIN}/login?error=auth_failed`);
  });

  it('should still send a magic link to the dashboard', async () => {
    const res = await GET(new NextRequest(`${ORIGIN}/auth/callback?token_hash=h&type=magiclink`));
    expect(res.headers.get('location')).toBe(`${ORIGIN}/dashboard`);
  });
});
