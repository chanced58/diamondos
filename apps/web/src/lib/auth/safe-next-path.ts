/**
 * A same-site path to go to after signing in, or the fallback. Refuses
 * absolute URLs, protocol-relative `//host` and backslash tricks browsers
 * read as `//`, so a crafted link can't send someone off-site.
 */
export function safeNextPath(raw: unknown, fallback = '/dashboard'): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2000) return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return fallback;
  // Browsers drop tabs and newlines while parsing a URL, so `/\t/evil` would
  // become `//evil` in a client-side redirect: refuse every control character.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return fallback;
  return raw;
}

/** The set-password page (Settings → Password). */
export const PASSWORD_SETTINGS_PATH = '/settings/password';

/** Where a password-reset (recovery) link lands: the set-password page. */
export const RESET_PASSWORD_PATH = `${PASSWORD_SETTINGS_PATH}?reset=1`;

/**
 * Where an email link goes once its session is set. A recovery link goes to
 * the set-password page unless it names somewhere else, since the reset
 * email template (docs/auth/magic-link-email-template.md) carries no `next`.
 */
export function authLinkDestination(rawNext: unknown, linkType: string | null): string {
  return safeNextPath(rawNext, linkType === 'recovery' ? RESET_PASSWORD_PATH : '/dashboard');
}
