import { createClient } from '@/lib/supabase/stateless-client';
import { NextRequest, NextResponse } from 'next/server';
import { readJsonObject } from '@/lib/api/read-json-object';
import { getAppOrigin } from '@/lib/auth/app-url';
import { RESET_PASSWORD_PATH } from '@/lib/auth/safe-next-path';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * "Forgot password?" for the web and the mobile app (which has no session
 * yet, so it calls this without a bearer token). Sends Supabase's recovery
 * email only to an address registered on the platform, as the magic-link
 * route does, and answers the same either way so it can't be used to learn
 * who has an account. The link signs the user in and lands on the
 * set-password page (`/auth/callback` sends recovery links there).
 *
 * POST /api/auth/send-password-reset
 * Body: { email: string }
 */
export async function POST(request: NextRequest) {
  const body = await readJsonObject(request);
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });

  const email = typeof body.email === 'string' ? body.email.toLowerCase().trim() : '';
  if (!EMAIL_PATTERN.test(email)) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }

  const appOrigin = getAppOrigin();
  if (!appOrigin) {
    console.error('[send-password-reset] NEXT_PUBLIC_APP_URL / APP_URL is not set');
    return NextResponse.json(
      { error: 'Server configuration error. Please contact an administrator.' },
      { status: 500 },
    );
  }

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const { data: profile, error: profileError } = await db
    .from('user_profiles')
    .select('id')
    .eq('email', email)
    .maybeSingle();
  if (profileError) {
    console.error('[send-password-reset] profile lookup failed:', profileError.message);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
  if (!profile) return NextResponse.json({ sent: true });

  const { error: resetError } = await db.auth.resetPasswordForEmail(email, {
    redirectTo: `${appOrigin}/auth/callback?next=${encodeURIComponent(RESET_PASSWORD_PATH)}`,
  });
  if (resetError) {
    const isRateLimit =
      resetError.status === 429 || resetError.message?.toLowerCase().includes('security purposes');
    if (isRateLimit) {
      // The same answer as success: a rate limit only happens for a real
      // account, so saying so would tell who has one. The email already sent
      // is still good.
      return NextResponse.json({ sent: true });
    }
    // Logged, not shown: a failure only happens for a real account, so a
    // different answer would tell who has one.
    console.error(`[send-password-reset] reset email failed user=${profile.id}:`, resetError.message);
  }

  return NextResponse.json({ sent: true });
}
