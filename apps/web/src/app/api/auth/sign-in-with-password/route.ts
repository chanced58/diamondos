import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';
import { passwordSignInErrorMessage } from '@baseball/shared';
import { getAppOrigin } from '@/lib/auth/app-url';
import { ACTIVE_TEAM_COOKIE, isPlatformAdmin } from '@/lib/auth/platform-admin-landing';
import { safeNextPath } from '@/lib/auth/safe-next-path';

/**
 * Email/password sign-in. Signs in through Supabase on the server so the
 * session lands in HTTP-only cookies the middleware sees on the next request,
 * then does what `/auth/callback` does at sign-in: a platform admin starts
 * outside any team. It never creates an account, so the invite-only rule
 * holds: someone with no account gets the same "incorrect" answer as a wrong
 * password.
 *
 * POST /api/auth/sign-in-with-password
 * Body: { email: string, password: string, next?: string }
 */
export async function POST(request: NextRequest) {
  // Same-origin only, as /api/auth/set-session: a form on another site must
  // not sign a visitor into an account of the attacker's choosing.
  // Fails closed: with no Origin header or no configured app origin, only a
  // browser's own same-origin marker lets the request through.
  const origin = request.headers.get('origin');
  const expectedOrigin = getAppOrigin() || null;
  const isSameSite = request.headers.get('sec-fetch-site') === 'same-origin';
  const originMatches = origin !== null && expectedOrigin !== null && origin === expectedOrigin;
  if (!isSameSite && !originMatches) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let body: { email?: unknown; password?: unknown; next?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const email = typeof body.email === 'string' ? body.email.toLowerCase().trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) {
    return NextResponse.json({ error: 'Enter your email and password.' }, { status: 400 });
  }

  const next = safeNextPath(body.next);
  const response = NextResponse.json({ ok: true, next });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    if (error && error.code !== 'invalid_credentials') {
      console.error('[sign-in-with-password] sign-in failed:', error.status, error.code, error.message);
    }
    const status = error?.status === 429 ? 429 : 401;
    // A fresh response, so no partly written cookie leaks out.
    return NextResponse.json(
      { error: passwordSignInErrorMessage(error ?? {}) },
      { status },
    );
  }

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (serviceKey) {
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey);
    if (await isPlatformAdmin(db, data.user.id)) response.cookies.delete(ACTIVE_TEAM_COOKIE);
  }

  return response;
}
