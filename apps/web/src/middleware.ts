import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { isThemedPath } from '@/lib/theme/themed-paths';
import { PATHNAME_HEADER } from '@/lib/request-path';

/**
 * Supabase Auth session refresh middleware.
 * Refreshes the session cookie on every request so Server Components
 * always receive a valid session.
 */
export async function middleware(request: NextRequest) {
  // Forward the path to the server render (every NextResponse.next({ request })
  // below carries the request's headers). Overwrites any client-sent value.
  request.headers.set(PATHNAME_HEADER, request.nextUrl.pathname);

  // The local scorekeeper preview uses sample data and never needs a session.
  if (process.env.NODE_ENV === 'development' && request.nextUrl.pathname === '/demo/scorekeeper') {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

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
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Refresh session (do not remove this line)
  const { data: { user } } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;

  // Public league home pages (/l/[slug]) are viewable without auth. The session
  // was still refreshed above, so signed-in viewers of 'signed_in' leagues keep
  // a valid session; the page itself enforces visibility.
  if (pathname.startsWith('/l/')) {
    return supabaseResponse;
  }

  // Redirect unauthenticated users from signed-in app routes to login. The
  // (app) layout redirects too; sharing the themed list keeps this from drifting.
  if (!user && isThemedPath(pathname)) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = '/login';
    redirectUrl.searchParams.set('redirectTo', pathname);
    return NextResponse.redirect(redirectUrl);
  }

  // Redirect authenticated users away from login to dashboard (prevents loop)
  if (user && pathname === '/login') {
    const redirectUrl = request.nextUrl.clone();
    const redirectTo = redirectUrl.searchParams.get('redirectTo') ?? '/dashboard';
    redirectUrl.pathname = redirectTo;
    redirectUrl.search = '';
    return NextResponse.redirect(redirectUrl);
  }

  // Track the active team environment via cookie when visiting /teams/[teamId]/*
  const teamMatch = pathname.match(/^\/teams\/([^/]+)/);
  if (teamMatch) {
    supabaseResponse.cookies.set('active-team-id', teamMatch[1], {
      path: '/',
      httpOnly: false,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 30, // 30 days
    });
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|api/health|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
