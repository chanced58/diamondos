import { isUnregisteredEmailError, requestPasswordReset } from '../password-reset';

jest.mock('expo-linking', () => ({ openURL: jest.fn() }));

function fakeFetch(status: number, body: unknown) {
  return jest.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body });
}

describe('requestPasswordReset', () => {
  it('should post the email to the web route and resolve null on success', async () => {
    const fetchImpl = fakeFetch(200, { sent: true });
    await expect(
      requestPasswordReset('coach@example.com', { baseUrl: 'https://app.example.com/', fetchImpl }),
    ).resolves.toBeNull();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://app.example.com/api/auth/send-password-reset');
    expect(JSON.parse(init.body)).toEqual({ email: 'coach@example.com' });
  });

  it('should return the server’s message on a refusal', async () => {
    const fetchImpl = fakeFetch(400, { error: 'Enter a valid email address.' });
    await expect(requestPasswordReset('x', { baseUrl: 'https://a.example', fetchImpl })).resolves.toBe(
      'Enter a valid email address.',
    );
  });

  it('should say so when offline', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new TypeError('Network request failed'));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(requestPasswordReset('a@b.co', { baseUrl: 'https://a.example', fetchImpl })).resolves.toMatch(
      /connection/,
    );
  });

  it('should explain a build with no web address', async () => {
    await expect(requestPasswordReset('a@b.co', { baseUrl: '' })).resolves.toMatch(/isn’t available/);
  });
});

describe('isUnregisteredEmailError', () => {
  it('should recognise Supabase’s no-signup answer', () => {
    expect(isUnregisteredEmailError({ code: 'otp_disabled' })).toBe(true);
    expect(isUnregisteredEmailError({ message: 'Signups not allowed for otp' })).toBe(true);
    expect(isUnregisteredEmailError({ message: 'Rate limited' })).toBe(false);
  });
});
