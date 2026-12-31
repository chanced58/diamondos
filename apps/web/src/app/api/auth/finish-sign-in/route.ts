import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { createClient } from '@/lib/supabase/stateless-client';
import { NextResponse, type NextRequest } from 'next/server';
import { getAppOrigin } from '@/lib/auth/app-url';
import { ACTIVE_TEAM_COOKIE, isPlatformAdmin } from '@/lib/auth/platform-admin-landing';

/**
 * Runs after the login form's email/password sign-in, which the browser does
 * straight against Supabase (so Supabase rate-limits each visitor by their own
 * address, not this server's). The browser client has already written the
 * session cookies (`@supabase/ssr` cookies, readable by the browser, as the
 * magic-link flows' are); this does what `/auth/callback` does at sign-in on
 * top of that: a platform admin starts outside any team.
 *
 * POST /api/auth/finish-sign-in
 */
export async function POST(request: NextRequest) {
  // Same-origin only, failing closed as /api/auth/set-session does.
  const origin = request.headers.get('origin');
  const expectedOrigin = getAppOrigin() || null;
  const isSameSite = request.headers.get('sec-fetch-site') === 'same-origin';
  const originMatches = origin !== null && expectedOrigin !== null && origin === expectedOrigin;
  if (!isSameSite && !originMatches) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const response = NextResponse.json({ ok: true });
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

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (serviceKey) {
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey);
    if (await isPlatformAdmin(db, user.id)) response.cookies.delete(ACTIVE_TEAM_COOKIE);
  }

  return response;
}
