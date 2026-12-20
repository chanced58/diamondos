import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { newPasswordProblem, setPasswordErrorMessage } from '@baseball/shared';
import { readJsonObject } from '@/lib/api/read-json-object';
import { getAppOrigin } from '@/lib/auth/app-url';

/** Answered when the browser's session is no longer the account the form was opened for. */
const ACCOUNT_CHANGED_MESSAGE =
  'This browser is now signed in to a different account. Reload the page to set that account’s password.';

const SIGNED_OUT_MESSAGE = 'You’re signed out. Sign in again, then set your password.';

/**
 * Sets the signed-in user's password (Settings → Password). The form sends
 * the id of the account it was rendered for, and the password is changed
 * only when this request's own session is that account, so a form left open
 * while another tab signed in to a different account can't change that
 * account's password. The same session reads the user and saves the change.
 *
 * POST /api/auth/update-password
 * Body: { userId: string, password: string }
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

  const body = await readJsonObject(request);
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  const userId = typeof body.userId === 'string' ? body.userId : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!userId) return NextResponse.json({ error: 'Missing account.' }, { status: 400 });
  const problem = newPasswordProblem(password, password);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });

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
  if (!user) return NextResponse.json({ error: SIGNED_OUT_MESSAGE }, { status: 401 });
  if (user.id !== userId) {
    return NextResponse.json({ error: ACCOUNT_CHANGED_MESSAGE }, { status: 409 });
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    const expected = error.code === 'same_password' || error.code === 'weak_password';
    if (!expected) {
      console.error(
        `[update-password] updateUser failed user=${user.id}:`,
        error.status,
        error.code,
        error.message,
      );
    }
    const status = expected
      ? 400
      : error.status === 429
        ? 429
        : error.code === 'reauthentication_needed' || error.code === 'session_not_found'
          ? 401
          : 500;
    // A fresh response, so no partly written cookie leaks out.
    return NextResponse.json({ error: setPasswordErrorMessage(error) }, { status });
  }

  return response;
}
