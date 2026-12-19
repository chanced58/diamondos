import type { JSX } from 'react';
import type { Metadata } from 'next';
import { createServerClient } from '@/lib/supabase/server';
import { PasswordSettingsClient } from './PasswordSettingsClient';

export const metadata: Metadata = { title: 'Password' };

/**
 * Set or change the password for email/password sign-in. A password reset
 * link lands here signed in, with `?reset=1` (`RESET_PASSWORD_PATH`).
 */
export default async function PasswordSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ reset?: string }>;
}): Promise<JSX.Element> {
  const params = await searchParams;
  const supabase = createServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const isReset = params.reset === '1';

  return (
    <div className="page" style={{ maxWidth: 720 }}>
      <div className="eyebrow">Settings</div>
      <h1 className="display" style={{ fontSize: 34, marginTop: 4 }}>
        {isReset ? 'Choose a new password' : 'Password'}
      </h1>
      <p style={{ color: 'var(--app-fg-muted)', fontSize: 14, marginTop: 4, maxWidth: 520 }}>
        {isReset
          ? 'You’re signed in from your reset link. Choose the password you’ll use from now on.'
          : 'Sign in with your email and a password, on the web and in the app. Setting one replaces any password you had. You can still sign in with an email link.'}
      </p>
      <PasswordSettingsClient userId={user?.id ?? null} email={user?.email ?? null} isReset={isReset} />
    </div>
  );
}
