'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import Link from 'next/link';
import { MIN_PASSWORD_LENGTH, newPasswordProblem, setPasswordErrorMessage } from '@baseball/shared';

const INPUT_CLASS =
  'w-full border border-gray-300 bg-white rounded-lg px-3 py-2.5 text-gray-900 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent';

export function PasswordSettingsClient({
  userId,
  email,
  isReset,
}: {
  /** The account the page was rendered for; the server changes only its password. */
  userId: string | null;
  email: string | null;
  isReset: boolean;
}): JSX.Element {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const problem = newPasswordProblem(password, confirmation);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // Through the server, which changes the password only while this
      // browser's session is still `userId` (see /api/auth/update-password).
      const res = await fetch('/api/auth/update-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: unknown };
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : setPasswordErrorMessage({}));
      } else {
        setSaved(true);
        setPassword('');
        setConfirmation('');
      }
    } catch (err) {
      console.error('[settings/password] saving the password failed:', err);
      setError(setPasswordErrorMessage({}));
    } finally {
      setSaving(false);
    }
  }

  const edit = (setter: (value: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setter(e.target.value);
  };

  if (saved) {
    return (
      <div className="card" style={{ padding: 20, marginTop: 14 }} role="status">
        <div className="display" style={{ fontSize: 18 }}>Password saved</div>
        <p style={{ fontSize: 13, color: 'var(--app-fg-muted)', marginTop: 4 }}>
          Sign in with {email ?? 'your email'} and this password from now on, on the web and in the app.
        </p>
        <div style={{ marginTop: 14 }}>
          {isReset ? (
            <Link href="/dashboard" className="btn btn-primary">Go to the dashboard</Link>
          ) : (
            <button type="button" className="btn btn-ghost" onClick={() => setSaved(false)}>
              Change it again
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="card space-y-4" style={{ padding: 20, marginTop: 14 }}>
      {/* Lets password managers pair the new password with the account. */}
      {email && (
        <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      )}
      <div>
        <label htmlFor="new-password" className="block text-sm font-medium text-gray-700 mb-1">
          New password
        </label>
        <input
          id="new-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={edit(setPassword)}
          className={INPUT_CLASS}
          required
        />
        <p className="text-xs text-gray-500 mt-1">At least {MIN_PASSWORD_LENGTH} characters.</p>
      </div>
      <div>
        <label htmlFor="confirm-password" className="block text-sm font-medium text-gray-700 mb-1">
          Confirm new password
        </label>
        <input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          value={confirmation}
          onChange={edit(setConfirmation)}
          className={INPUT_CLASS}
          required
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary" disabled={saving || !password || !confirmation}>
        {saving ? 'Saving…' : 'Save password'}
      </button>
    </form>
  );
}
