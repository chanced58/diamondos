/**
 * Email/password sign-in rules shared by the web and the mobile app.
 *
 * Supabase Auth does the real checks (its own minimum length and, where the
 * project has it on, the leaked-password list); these give the same answer
 * before a round trip and turn Supabase's error codes into plain messages.
 */

/** Shortest password the app accepts. Keep Supabase's own minimum at or below it. */
export const MIN_PASSWORD_LENGTH = 8;

/** Supabase hashes with bcrypt, which reads only the first 72 bytes. */
export const MAX_PASSWORD_LENGTH = 72;

/**
 * UTF-8 length in bytes, counted by hand: `TextEncoder` is missing from some
 * of the runtimes this package runs in (jsdom tests, older Hermes).
 */
function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Why a new password can't be saved, or null when it can. */
export function newPasswordProblem(password: string, confirmation: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (utf8ByteLength(password) > MAX_PASSWORD_LENGTH) {
    return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  }
  if (password.trim().length === 0) {
    return 'A password can’t be only spaces.';
  }
  if (password !== confirmation) {
    return 'The two passwords don’t match.';
  }
  return null;
}

/** The parts of a Supabase `AuthError` the messages below read. */
export interface AuthErrorLike {
  code?: string | null;
  status?: number | null;
  message?: string | null;
}

export const INCORRECT_PASSWORD_MESSAGE =
  'Incorrect email or password. If you haven’t set a password yet, sign in with an email link or use “Forgot password?”.';

const RATE_LIMIT_MESSAGE = 'Too many attempts. Wait a minute and try again.';

function isRateLimited(error: AuthErrorLike): boolean {
  return (
    error.status === 429 ||
    error.code === 'over_request_rate_limit' ||
    error.code === 'over_email_send_rate_limit' ||
    (error.message ?? '').toLowerCase().includes('security purposes')
  );
}

/** What to tell someone whose email/password sign-in failed. */
export function passwordSignInErrorMessage(error: AuthErrorLike): string {
  if (isRateLimited(error)) return RATE_LIMIT_MESSAGE;
  if (error.code === 'email_not_confirmed') {
    return 'This email address isn’t confirmed yet. Sign in with an email link instead.';
  }
  if (error.code === 'user_banned') return 'This account is disabled. Contact your coach or league.';
  if (
    error.code === 'invalid_credentials' ||
    (error.message ?? '').toLowerCase().includes('invalid login credentials')
  ) {
    return INCORRECT_PASSWORD_MESSAGE;
  }
  return 'Sign-in failed. Please try again.';
}

/** What to tell someone whose new password Supabase refused. */
export function setPasswordErrorMessage(error: AuthErrorLike): string {
  if (isRateLimited(error)) return RATE_LIMIT_MESSAGE;
  if (error.code === 'same_password') return 'That is already your password. Choose a different one.';
  if (error.code === 'weak_password') {
    return 'That password is too easy to guess or has appeared in a data breach. Choose a stronger one.';
  }
  if (error.code === 'reauthentication_needed' || error.code === 'session_not_found') {
    return 'For your security, sign out and sign in again, then set your password.';
  }
  return 'Your password couldn’t be saved. Please try again.';
}
