import { REGISTRATION_MAX_BODY_BYTES } from '@baseball/shared';
import { NextRequest } from 'next/server';
import { POST } from '../route';

const mockSubmit = jest.fn();
jest.mock('@/lib/services/registration/public-registration', () => ({
  submitRegistration: (...args: unknown[]) => mockSubmit(...args),
}));
jest.mock('@supabase/supabase-js', () => ({ createClient: () => ({}) }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

function request(body: string, headers: Record<string, string> = {}, withLength = true) {
  const h: Record<string, string> = { 'content-type': 'application/json', ...headers };
  if (withLength && !('content-length' in h)) h['content-length'] = String(Buffer.byteLength(body));
  return new NextRequest('http://localhost/api/registrations', { method: 'POST', body, headers: h });
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://db.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'svc';
  process.env.INTERNAL_JOB_SECRET = 'secret';
  mockSubmit.mockResolvedValue({ ok: true, data: { submissionId: 's' } });
});

describe('POST /api/registrations', () => {
  it('drops a honeypot submission with 200 and no write', async () => {
    const res = await POST(request(JSON.stringify({ website: 'spam' })));
    expect(res.status).toBe(200);
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('keys the rate limit on cf-connecting-ip, then true-client-ip, then the first X-Forwarded-For entry', async () => {
    const hashOf = async (headers: Record<string, string>) => {
      mockSubmit.mockClear();
      await POST(request('{}', headers));
      return mockSubmit.mock.calls[0][2].ipHash as string;
    };
    const address = await hashOf({ 'x-forwarded-for': '1.1.1.1' });
    expect(address).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashOf({ 'cf-connecting-ip': '1.1.1.1', 'true-client-ip': '7.7.7.7', 'x-forwarded-for': '9.9.9.9' })).toBe(address);
    expect(await hashOf({ 'true-client-ip': '1.1.1.1', 'x-forwarded-for': '9.9.9.9, 2.2.2.2' })).toBe(address);
    expect(await hashOf({ 'cf-connecting-ip': ' ', 'true-client-ip': '1.1.1.1' })).toBe(address);
    expect(await hashOf({ 'x-forwarded-for': '1.1.1.1, 8.8.8.8' })).toBe(address);
  });

  it('falls back to the first X-Forwarded-For entry and differs by address', async () => {
    await POST(request('{}', { 'x-forwarded-for': '3.3.3.3, 4.4.4.4' }));
    await POST(request('{}', { 'x-forwarded-for': '5.5.5.5' }));
    expect(mockSubmit.mock.calls[0][2].ipHash).not.toBe(mockSubmit.mock.calls[1][2].ipHash);
  });

  it('sends a null ipHash without INTERNAL_JOB_SECRET or without an address', async () => {
    delete process.env.INTERNAL_JOB_SECRET;
    await POST(request('{}', { 'true-client-ip': '1.1.1.1' }));
    expect(mockSubmit.mock.calls[0][2]).toEqual({ ipHash: null });
    process.env.INTERNAL_JOB_SECRET = 'secret';
    await POST(request('{}'));
    expect(mockSubmit.mock.calls[1][2]).toEqual({ ipHash: null });
  });

  it('answers 411 without a content length and 413 over the registration body cap', async () => {
    const noLength = new NextRequest('http://localhost/api/registrations', { method: 'POST', body: '{}' });
    noLength.headers.delete('content-length');
    expect((await POST(noLength)).status).toBe(411);
    expect((await POST(request('{}', { 'content-length': String(REGISTRATION_MAX_BODY_BYTES + 1) }))).status).toBe(413);
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('takes a body past the old 256 KB cap, as a form with long answers sends', async () => {
    const body = JSON.stringify({ players: [{ answers: { q: 'x'.repeat(1024 * 1024) } }] });
    expect(Buffer.byteLength(body)).toBeLessThan(REGISTRATION_MAX_BODY_BYTES);
    expect((await POST(request(body))).status).toBe(200);
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });

  it('answers 400 for invalid JSON', async () => {
    expect((await POST(request('{nope'))).status).toBe(400);
    expect(mockSubmit).not.toHaveBeenCalled();
  });
});
