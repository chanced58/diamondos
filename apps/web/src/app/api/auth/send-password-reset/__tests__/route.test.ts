import { NextRequest } from 'next/server';
import { POST } from '../route';

const mockMaybeSingle = jest.fn();
const mockReset = jest.fn();

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mockMaybeSingle }) }) }),
    auth: { resetPasswordForEmail: mockReset },
  }),
}));

const ORIGIN = 'https://app.example.com';

function send(body: unknown) {
  return POST(
    new NextRequest(`${ORIGIN}/api/auth/send-password-reset`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

describe('POST /api/auth/send-password-reset', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
    process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
    mockReset.mockResolvedValue({ error: null });
  });

  it('should send the recovery email to a registered address, landing on the set-password page', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { id: 'u1' }, error: null });
    const res = await send({ email: ' Coach@Example.com ' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true });
    expect(mockReset).toHaveBeenCalledWith('coach@example.com', {
      redirectTo: `${ORIGIN}/auth/callback?next=${encodeURIComponent('/settings/password?reset=1')}`,
    });
  });

  it.each([null, [], 'a@b.co', 7])('should answer 400 for a JSON body that is not an object (%p)', async (body) => {
    const res = await send(body);
    expect(res.status).toBe(400);
    expect(mockMaybeSingle).not.toHaveBeenCalled();
  });

  it('should answer the same for an unknown address without sending anything', async () => {
    mockMaybeSingle.mockResolvedValue({ data: null, error: null });
    const res = await send({ email: 'stranger@example.com' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true });
    expect(mockReset).not.toHaveBeenCalled();
  });

  it('should answer success on a rate limit, so it reveals no account', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { id: 'u1' }, error: null });
    mockReset.mockResolvedValue({ error: { status: 429, message: 'For security purposes…' } });
    const res = await send({ email: 'coach@example.com' });
    expect(res.status).toBe(200);
  });

  it('should answer success when the send fails, logging it instead', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { id: 'u1' }, error: null });
    mockReset.mockResolvedValue({ error: { status: 500, message: 'smtp down' } });
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await send({ email: 'coach@example.com' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('user=u1'), 'smtp down');
    log.mockRestore();
  });

  it('should refuse an invalid email', async () => {
    const res = await send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(mockMaybeSingle).not.toHaveBeenCalled();
  });
});
