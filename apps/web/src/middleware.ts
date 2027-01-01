import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { isAppPath } from '@/lib/app-paths';
import { hasAcceptedTerms } from '@baseball/database/src/terms';
import { safeNextPath } from '@/lib/auth/safe-next-path';
import { LEAGUE_ID_HEADER, PATHNAME_HEADER } from '@/lib/request-path';
import { contextKindForPath, organizationSlugForPath } from '@/lib/workspace/workspace-paths';
import {
  ACTIVE_LEAGUE_COOKIE,
  ACTIVE_WORKSPACE_COOKIE,
  WORKSPACE_COOKIE_MAX_AGE,
  formatWorkspaceCookie,
  isOrganizationSlug,
  isPrefetchRequest,
  isUuid,
  type RememberedWorkspace,
} from '@/lib/workspace/workspace-cookie';

/**
 * Supabase Auth session refresh middleware.
 * Refreshes the session cookie on every request so Server Components
 * always receive a valid session.
 */
export async function middleware(request: NextRequest) {
  // Forward the path to the server render (every NextResponse.next({ request })
  // below carries the request's headers). Overwrites any client-sent value.
  request.headers.set(PATHNAME_HEADER, request.nextUrl.pathname);
  const requestedLeagueId = request.nextUrl.searchParams.get('leagueId');
  if (requestedLeagueId) {
    request.headers.set(LEAGUE_ID_HEADER, requestedLeagueId);
  } else {
    request.headers.delete(LEAGUE_ID_HEADER);
  }

  // The public scorekeeper is a local practice game and never needs a session.
  if (request.nextUrl.pathname === '/demo/scorekeeper') {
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
  // (app) layout redirects too; sharing the app route list keeps this from drifting.
  if (!user && isAppPath(pathname)) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = '/login';
    redirectUrl.searchParams.set('redirectTo', pathname);
    return NextResponse.redirect(redirectUrl);
  }

  // Keep public pages, auth callbacks, and the decision page outside this gate.
  // Bearer-authenticated mobile endpoints check the same receipt independently.
  const privateApi = /^\/api\/(admin|games|league|site-settings|teams)(\/|$)/.test(pathname);
  if (user && (isAppPath(pathname) || privateApi)) {
    let accepted = false;
    try {
      accepted = await hasAcceptedTerms(supabase, user.id);
    } catch (error) {
      console.error('[terms] Could not verify acceptance', error);
    }
    if (!accepted) {
      if (privateApi || !['GET', 'HEAD'].includes(request.method)) {
        return NextResponse.json({ error: 'Accept the Terms of Use first.', code: 'terms_required' }, { status: 403 });
      }
      const terms = new URL('/terms', request.url);
      terms.searchParams.set('next', pathname + request.nextUrl.search);
      const response = NextResponse.redirect(terms);
      for (const cookie of supabaseResponse.cookies.getAll()) response.cookies.set(cookie);
      return response;
    }
  }

  // Redirect authenticated users away from login to dashboard (prevents loop)
  if (user && pathname === '/login') {
    const redirectUrl = request.nextUrl.clone();
    return NextResponse.redirect(new URL(safeNextPath(redirectUrl.searchParams.get('redirectTo')), request.url));
  }

  // Track the active team environment via cookie when visiting /teams/[teamId]/*.
  // Only a UUID is written: a crafted link must not plant an oversized cookie.
  const teamMatch = pathname.match(/^\/teams\/([^/]+)/);
  if (teamMatch && isUuid(teamMatch[1])) {
    supabaseResponse.cookies.set('active-team-id', teamMatch[1], {
      path: '/',
      httpOnly: false,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 30, // 30 days
    });
  }

  // Remember the workspace (and league) the signed-in user is working in. A
  // prefetch is not a visit, so it writes nothing.
  if (user && !isPrefetchRequest(request.headers)) {
    const remembered = workspaceForPath(pathname);
    const cookieOptions = {
      path: '/',
      httpOnly: true,
      sameSite: 'lax' as const,
      maxAge: WORKSPACE_COOKIE_MAX_AGE,
    };
    if (remembered) {
      supabaseResponse.cookies.set(
        ACTIVE_WORKSPACE_COOKIE,
        formatWorkspaceCookie(remembered),
        cookieOptions,
      );
    }
    if (isUuid(requestedLeagueId) && isLeagueAdminPath(pathname)) {
      supabaseResponse.cookies.set(ACTIVE_LEAGUE_COOKIE, requestedLeagueId, cookieOptions);
    }
  }

  return supabaseResponse;
}

function isLeagueAdminPath(pathname: string): boolean {
  return pathname === '/league/admin' || pathname.startsWith('/league/admin/');
}

function workspaceForPath(pathname: string): RememberedWorkspace | null {
  // Platform admins hold no seats, so readers ignore the value for them.
  const kind = contextKindForPath(pathname, { isPlatformAdmin: false });
  if (kind === 'organization') {
    // Nothing (not even a bare kind) for a slug no organization could have.
    const slug = organizationSlugForPath(pathname);
    return isOrganizationSlug(slug) ? { kind, slug } : null;
  }
  return kind ? { kind } : null;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|api/health|api/stripe/webhook|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
