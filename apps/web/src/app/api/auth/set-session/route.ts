import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { processInvite } from '@/lib/auth/process-invite';
import { createClient } from '@/lib/supabase/stateless-client';
import { getAppOrigin } from '@/lib/auth/app-url';
import { ACTIVE_TEAM_COOKIE, isPlatformAdmin } from '@/lib/auth/platform-admin-landing';

/**
 * Accepts an access/refresh token pair extracted from an implicit-flow URL
 * hash fragment and converts it into the `@supabase/ssr` session cookies on
 * the response (the library's defaults, which the browser client can read),
 * completing the magic-link sign-in server-side. Tokens arrived
 * originally from Supabase via the email verification redirect — same
 * trust level as the browser-client auto-detect path, but with atomic
 * cookie placement so middleware sees the session on the next request.
 */

// Cheap shape check: a JWT is three base64url segments separated by dots.
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  const expectedOrigin = getAppOrigin() || null;
  const secFetchSite = request.headers.get('sec-fetch-site');

  if (secFetchSite !== 'same-origin' && origin !== expectedOrigin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let body: {
    access_token?: unknown;
    refresh_token?: unknown;
    team?: unknown;
    role?: unknown;
    player?: unknown;
    players?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const accessToken = typeof body.access_token === 'string' ? body.access_token : '';
  const refreshToken = typeof body.refresh_token === 'string' ? body.refresh_token : '';

  if (!JWT_SHAPE.test(accessToken) || refreshToken.length === 0) {
    return NextResponse.json({ error: 'Invalid tokens' }, { status: 400 });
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

  const { error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });

  if (error) {
    console.error('[auth/set-session] setSession failed:', error.message);
    // Return a fresh NextResponse — not `response` — to avoid leaking any
    // cookies that setAll may have partially written before the failure.
    return NextResponse.json({ error: 'Session exchange failed' }, { status: 401 });
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    await processInvite(user, {
      teamId: typeof body.team === 'string' ? body.team : null,
      role: typeof body.role === 'string' ? body.role : null,
      playerId: typeof body.player === 'string' ? body.player : null,
      playersParam: typeof body.players === 'string' ? body.players : null,
    });

    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (serviceKey) {
      const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey);
      if (await isPlatformAdmin(db, user.id)) response.cookies.delete(ACTIVE_TEAM_COOKIE);
    }
  }

  return response;
}
