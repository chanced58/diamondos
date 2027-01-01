'use server';

import { redirect } from 'next/navigation';
import { TERMS_VERSION } from '@baseball/shared/src/terms';
import { recordTermsAcceptance } from '@baseball/database/src/terms';
import { createServerClient } from '@/lib/supabase/server';
import { safeNextPath } from '@/lib/auth/safe-next-path';
import { isAppPath } from '@/lib/app-paths';

export async function acceptTerms(form: FormData) {
  const db = createServerClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect('/login?redirectTo=%2Fterms');
  const next = safeNextPath(form.get('next'));
  const destination = next === '/terms' || isAppPath(new URL(next, 'https://www.inninglink.com').pathname) ? next : '/dashboard';
  const retry = '/terms?' + new URLSearchParams({ next: destination, retry: '1' });
  if (form.get('account') !== user.id || form.get('version') !== TERMS_VERSION || form.get('agree') !== 'yes') {
    redirect(retry);
  }
  try {
    await recordTermsAcceptance(db, user.id, 'web');
  } catch (error) {
    console.error('[terms] Could not record acceptance', error);
    redirect(retry);
  }
  redirect(destination);
}

export async function declineTerms() {
  const { error } = await createServerClient().auth.signOut({ scope: 'local' });
  if (error) {
    console.error('[terms] Could not sign out', error);
    redirect('/terms?signOutFailed=1');
  }
  redirect('/login');
}
