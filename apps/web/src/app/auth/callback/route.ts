import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type { EmailOtpType } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/stateless-client';
import { type NextRequest, NextResponse } from 'next/server';
import { processInvite } from '@/lib/auth/process-invite';
import { getAppOrigin } from '@/lib/auth/app-url';
import { ACTIVE_TEAM_COOKIE, isPlatformAdmin } from '@/lib/auth/platform-admin-landing';
import { normalizePlayerHandle } from '@/lib/player-handle';
import { authLinkDestination } from '@/lib/auth/safe-next-path';

/**
 * Server-side auth callback route handler.
 *
 * Supabase redirects here after the user clicks a magic link or invite email.
 * Handles three delivery shapes so the app works regardless of which email
 * template the Supabase Dashboard is configured to use:
 *   1. PKCE code exchange  — ?code=xxx
 *   2. OTP token verify    — ?token_hash=xxx&type=magiclink
 *   3. Implicit flow       — #access_token=...&refresh_token=... (hash only)
 *
 * The hash variant is invisible to a server route, so on "no params" we
 * forward to /auth/callback/hash — a client page that extracts the hash
 * and POSTs the tokens to /api/auth/set-session, which writes the session
 * cookies and completes the flow.
 *
 * GET /auth/callback?code=xxx[&team=...&role=...&player=...&players=...]
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;

  const code = searchParams.get('code');
  const tokenHash = searchParams.get('token_hash');
  const VALID_OTP_TYPES: Set<string> = new Set<EmailOtpType>([
    'signup', 'invite', 'magiclink', 'recovery', 'email_change', 'email',
  ]);
  const rawType = searchParams.get('type');
  const type: EmailOtpType | null =
    rawType && VALID_OTP_TYPES.has(rawType) ? (rawType as EmailOtpType) : null;

  const teamId = searchParams.get('team');
  const role = searchParams.get('role');
  const playerId = searchParams.get('player');
  const playersParam = searchParams.get('players');
  const intent = searchParams.get('intent');

  // Use the public app URL for redirects. In hosted environments like Render,
  // request.url resolves to the internal address (e.g. 0.0.0.0:PORT).
  // getAppOrigin defensively strips any /auth/callback suffix from the env var.
  const origin = getAppOrigin(request.nextUrl.origin);

  // Supabase redirects here with ?error=... when the OAuth sign-in was
  // rejected upstream — most commonly the enforce_invite_only_signup DB
  // trigger blocking an unrecognized Google email. Handle it explicitly so
  // it doesn't fall through to the hash-bridge branch below (which expects
  // either no params, or a successful auth response).
  const oauthError = searchParams.get('error');
  if (oauthError) {
    console.error(
      '[auth/callback] OAuth error:',
      oauthError,
      searchParams.get('error_description'),
    );
    const errorCode = oauthError === 'server_error' ? 'google_not_invited' : 'auth_failed';
    return NextResponse.redirect(new URL(`/login?error=${errorCode}`, origin));
  }

  // A recovery (password reset) link lands on the set-password page.
  const next = authLinkDestination(searchParams.get('next'), type);

  // Hash-fragment (implicit) flow: nothing for the server to read.
  // Forward to the client bridge, preserving the full original querystring
  // so invite params still reach /api/auth/set-session after the hash parse.
  if (!code && !(tokenHash && type)) {
    const hashBridge = new URL('/auth/callback/hash', origin);
    hashBridge.search = searchParams.toString();
    return NextResponse.redirect(hashBridge);
  }

  const redirectUrl = new URL(next, origin);
  const errorUrl = new URL('/login?error=auth_failed', origin);

  // Build the success response FIRST so Supabase can set cookies on it
  const response = NextResponse.redirect(redirectUrl);

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(
          cookiesToSet: { name: string; value: string; options: CookieOptions }[],
        ) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      const isPkceError = error.message?.toLowerCase().includes('code verifier');
      console.error('[auth/callback] Code exchange failed:', error.message);
      const errorParam = isPkceError ? 'link_wrong_browser' : 'auth_failed';
      return NextResponse.redirect(
        new URL(`/login?error=${errorParam}`, origin),
      );
    }
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });
    if (error) {
      console.error('[auth/callback] Token verification failed:', error.message);
      return NextResponse.redirect(errorUrl);
    }
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    await processInvite(user, { teamId, role, playerId, playersParam });

    // A platform admin starts outside any team; the dashboard then sends them
    // to /admin. Deep links in `next` are untouched.
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (serviceKey) {
      const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey);
      if (await isPlatformAdmin(db, user.id)) response.cookies.delete(ACTIVE_TEAM_COOKIE);
    }
  }

  // --- Provision Player Pro profile on first login ---
  const effectiveIntent =
    intent ?? (user?.user_metadata?.intent as string | undefined) ?? null;
  if (user && effectiveIntent === 'player') {
    try {
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (serviceKey) {
        const db = createClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          serviceKey,
        );

        const { data: existing } = await db
          .from('player_profiles')
          .select('user_id')
          .eq('user_id', user.id)
          .maybeSingle();

        if (!existing) {
          // Normalize to the same character set the DB CHECK enforces so the
          // insert can never trip player_profiles_handle_format, and cap at
          // 25 chars so appending a 7-char suffix stays within the 32-char max.
          const normalizeHandle = (raw: string) => normalizePlayerHandle(raw).slice(0, 25);
          const rawHandle = user.user_metadata?.player_handle as string | undefined;
          const normalized = rawHandle ? normalizeHandle(rawHandle) : '';
          // Fall back to a deterministic default when metadata is missing or
          // gets stripped down to too few chars.
          const baseHandle = normalized.length >= 3 ? normalized : `player-${user.id.slice(0, 6)}`;

          const { data: taken } = await db
            .from('player_profiles')
            .select('user_id')
            .eq('handle', baseHandle)
            .maybeSingle();

          const finalHandle = taken
            ? `${baseHandle}-${user.id.slice(0, 6)}`
            : baseHandle;

          const { error: profileErr } = await db.from('player_profiles').insert({
            user_id: user.id,
            handle: finalHandle,
            is_public: false,
          });
          if (profileErr) {
            console.error('[auth/callback] player_profiles insert failed:', profileErr.message);
          }
        }

        // Backfill user_profiles name from signup metadata
        const firstName = user.user_metadata?.first_name as string | undefined;
        const lastName = user.user_metadata?.last_name as string | undefined;
        if (firstName || lastName) {
          const { data: profile } = await db
            .from('user_profiles')
            .select('first_name, last_name')
            .eq('id', user.id)
            .maybeSingle();
          const updates: Record<string, string> = {};
          if (firstName && !profile?.first_name) updates.first_name = firstName;
          if (lastName && !profile?.last_name) updates.last_name = lastName;
          if (Object.keys(updates).length > 0) {
            await db.from('user_profiles').update(updates).eq('id', user.id);
          }
        }
      }
    } catch (err) {
      console.error('[auth/callback] Player provisioning failed:', err);
    }
  }

  return response;
}
