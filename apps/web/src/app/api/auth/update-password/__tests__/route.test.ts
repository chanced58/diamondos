import { NextRequest } from 'next/server';
import { POST } from '../route';

const mockGetUser = jest.fn();
const mockUpdateUser = jest.fn();

jest.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: mockGetUser, updateUser: mockUpdateUser } }),
}));

const ORIGIN = 'http://localhost:3000';

function update(body: unknown, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }) {
  return POST(
    new NextRequest(`${ORIGIN}/api/auth/update-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
  );
}

describe('POST /api/auth/update-password', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
    process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    mockUpdateUser.mockResolvedValue({ data: {}, error: null });
  });

  it('should set the password for the account the form was opened for', async () => {
    const res = await update({ userId: 'u1', password: 'new-secret' });
    expect(res.status).toBe(200);
    expect(mockUpdateUser).toHaveBeenCalledWith({ password: 'new-secret' });
  });

  it('should refuse when the browser is now signed in to another account', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u2' } } });
    const res = await update({ userId: 'u1', password: 'new-secret' });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/different account/);
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('should answer 401 when signed out', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    const res = await update({ userId: 'u1', password: 'new-secret' });
    expect(res.status).toBe(401);
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('should refuse a password the shared rules refuse', async () => {
    const res = await update({ userId: 'u1', password: 'short' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/at least 8/);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it.each([null, [], 'x', 3])('should answer 400 for a JSON body that is not an object (%p)', async (body) => {
    const res = await update(body);
    expect(res.status).toBe(400);
  });

  it('should answer 400 without an account id', async () => {
    const res = await update({ password: 'new-secret' });
    expect(res.status).toBe(400);
  });

  it('should pass on Supabase’s refusal as a plain message', async () => {
    mockUpdateUser.mockResolvedValue({ error: { code: 'same_password', status: 422, message: 'same' } });
    const res = await update({ userId: 'u1', password: 'new-secret' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/already your password/);
  });

  it('should answer 500 and log an unexpected failure', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockUpdateUser.mockResolvedValue({ error: { code: 'unexpected_failure', status: 500, message: 'boom' } });
    const res = await update({ userId: 'u1', password: 'new-secret' });
    expect(res.status).toBe(500);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('should refuse a cross-site request', async () => {
    const res = await update(
      { userId: 'u1', password: 'new-secret' },
      { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
    );
    expect(res.status).toBe(403);
    expect(mockGetUser).not.toHaveBeenCalled();
  });
});
