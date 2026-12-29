import { webUrl } from '../../lib/web-links';

const RESET_TIMEOUT_MS = 15_000;

/**
 * "Forgot password?" from the sign-in screen. There is no session yet, so
 * this calls the web's public route rather than `apiClient` (which needs a
 * bearer token). The route answers the same whether or not the address has
 * an account. The emailed link opens the web, where the user chooses the new
 * password, then signs in here with it.
 *
 * Resolves to null on success, or the message to show.
 */
export async function requestPasswordReset(
  email: string,
  options: { baseUrl?: string; fetchImpl?: typeof fetch } = {},
): Promise<string | null> {
  const url = webUrl('/api/auth/send-password-reset', options.baseUrl ?? process.env.EXPO_PUBLIC_API_BASE_URL);
  if (!url) return 'Password reset isn’t available in this build. Sign in with an email link instead.';

  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RESET_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email }),
      signal: controller.signal,
    });
    if (response.ok) return null;
    const body = (await response.json().catch(() => ({}))) as { error?: unknown };
    return typeof body.error === 'string' ? body.error : 'Failed to send the reset email. Please try again.';
  } catch (err) {
    console.warn('password-reset: request failed', err);
    return 'Couldn’t reach InningLink. Check your connection and try again.';
  } finally {
    clearTimeout(timer);
  }
}

/** Supabase's answer to a magic link for an address with no account (`shouldCreateUser: false`). */
export function isUnregisteredEmailError(error: { code?: string | null; message?: string | null }): boolean {
  return (
    error.code === 'otp_disabled' ||
    (error.message ?? '').toLowerCase().includes('signups not allowed')
  );
}

export const UNREGISTERED_EMAIL_MESSAGE =
  'This email is not registered on the platform. Contact your coach for an invite.';
