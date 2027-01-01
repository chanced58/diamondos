'use client';
import type { JSX } from 'react';

import { useState } from 'react';
import { passwordSignInErrorMessage } from '@baseball/shared';
import { createBrowserClient } from '@/lib/supabase/client';

/**
 * password: email + password (the default).
 * link: email only, sends a one-click sign-in link (for anyone without a password).
 * forgot: email only, sends a password reset link.
 * link_sent / reset_sent: the "check your email" confirmations.
 */
type Mode = 'password' | 'link' | 'forgot' | 'link_sent' | 'reset_sent';

const INPUT_CLASS =
  'w-full border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent';
const PRIMARY_BUTTON_CLASS =
  'w-full bg-brand-700 text-white font-semibold py-2.5 rounded-lg hover:bg-brand-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors';
const LINK_BUTTON_CLASS = 'text-sm text-brand-600 hover:underline';

async function postJson(url: string, body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, data };
}

function errorFrom(data: Record<string, unknown>, fallback: string): string {
  return typeof data.error === 'string' ? data.error : fallback;
}

export function LoginForm({ redirectTo }: { redirectTo?: string } = {}): JSX.Element {
  const [mode, setMode] = useState<Mode>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalizedEmail = email.toLowerCase().trim();

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setPassword('');
  }

  async function run(action: () => Promise<void>, fallback: string) {
    setLoading(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      console.error('[LoginForm]', err);
      setError(fallback);
    }
    setLoading(false);
  }

  function handlePasswordSignIn(e: React.FormEvent) {
    e.preventDefault();
    void run(async () => {
      // Straight from the browser to Supabase, so Supabase rate-limits each
      // visitor by their own address rather than all sign-ins by this
      // server's. It never creates an account: someone with no account gets
      // the same "incorrect" answer as a wrong password.
      const { error: signInError } = await createBrowserClient().auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });
      if (signInError) {
        if (signInError.code !== 'invalid_credentials') {
          console.error('[LoginForm] sign-in failed:', signInError.status, signInError.code, signInError.message);
        }
        setError(passwordSignInErrorMessage(signInError));
        return;
      }
      // What /auth/callback does at sign-in (a platform admin starts outside
      // any team). The session is already set, so a failure here only leaves
      // that undone: log it and go on.
      try {
        const res = await fetch('/api/auth/finish-sign-in', { method: 'POST' });
        if (!res.ok) console.error('[LoginForm] finish-sign-in answered', res.status);
      } catch (err) {
        console.error('[LoginForm] finish-sign-in failed:', err);
      }
      // A full navigation, so the server renders with the new session.
      // `redirectTo` was made safe by the login page (`safeNextPath`).
      window.location.assign(redirectTo ?? '/dashboard');
    }, 'Sign-in failed. Please try again.');
  }

  function handleMagicLink(e: React.FormEvent) {
    e.preventDefault();
    // The server checks the email is registered and sends the link in one
    // step. No browser-side signInWithOtp(): the email template uses
    // token_hash directly, so no PKCE code_verifier cookie is needed.
    void run(async () => {
      const { ok, data } = await postJson('/api/auth/send-magic-link', {
        email: normalizedEmail,
        ...(redirectTo === '/terms' ? { reviewTerms: true } : {}),
      });
      if (!ok) {
        setError(errorFrom(data, 'Unable to send sign-in link'));
        return;
      }
      setMode('link_sent');
    }, 'Failed to send sign-in link');
  }

  function handleForgotPassword(e: React.FormEvent) {
    e.preventDefault();
    void run(async () => {
      const { ok, data } = await postJson('/api/auth/send-password-reset', { email: normalizedEmail });
      if (!ok) {
        setError(errorFrom(data, 'Failed to send the reset email. Please try again.'));
        return;
      }
      setMode('reset_sent');
    }, 'Failed to send the reset email. Please try again.');
  }

  if (mode === 'link_sent' || mode === 'reset_sent') {
    return (
      <div className="text-center">
        <div className="text-4xl mb-4">📧</div>
        <h2 className="text-xl font-semibold text-gray-900 mb-2">Check your email</h2>
        <p className="text-gray-500">
          {mode === 'link_sent' ? (
            <>
              We sent a sign-in link to <strong>{email}</strong>. Click the link to sign in.
            </>
          ) : (
            <>
              If <strong>{email}</strong> has an account, we sent it a link to choose a new
              password.
            </>
          )}
        </p>
        <button className={`mt-6 ${LINK_BUTTON_CLASS}`} onClick={() => switchMode('password')}>
          Back to sign in
        </button>
      </div>
    );
  }

  const emailField = (
    <div>
      <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-1">
        Email address
      </label>
      <input
        id="email"
        type="email"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="coach@school.edu"
        required
        className={INPUT_CLASS}
      />
    </div>
  );

  const errorBox = error && (
    <p
      role="alert"
      className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
    >
      {error}
    </p>
  );

  if (mode === 'password') {
    return (
      <div className="space-y-5">
        {errorBox}
        <form onSubmit={handlePasswordSignIn} className="space-y-5">
          {emailField}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="password" className="block text-sm font-medium text-gray-700">
                Password
              </label>
              <button type="button" className={LINK_BUTTON_CLASS} onClick={() => switchMode('forgot')}>
                Forgot password?
              </button>
            </div>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className={INPUT_CLASS}
            />
          </div>
          <button type="submit" disabled={loading || !email || !password} className={PRIMARY_BUTTON_CLASS}>
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <div className="text-center">
          <button type="button" className={LINK_BUTTON_CLASS} onClick={() => switchMode('link')}>
            Email me a sign-in link instead
          </button>
        </div>
      </div>
    );
  }

  const isForgot = mode === 'forgot';
  return (
    <div className="space-y-5">
      {errorBox}
      <form onSubmit={isForgot ? handleForgotPassword : handleMagicLink} className="space-y-5">
        {emailField}
        <button type="submit" disabled={loading || !email} className={PRIMARY_BUTTON_CLASS}>
          {loading ? 'Sending…' : isForgot ? 'Send reset link' : 'Send sign-in link'}
        </button>
        <p className="text-xs text-center text-gray-400">
          {isForgot
            ? 'We’ll email you a link to choose a new password.'
            : 'No password needed. We’ll email you a one-click sign-in link.'}
        </p>
      </form>
      <div className="text-center">
        <button type="button" className={LINK_BUTTON_CLASS} onClick={() => switchMode('password')}>
          Sign in with a password
        </button>
      </div>
    </div>
  );
}
