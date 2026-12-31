import { createHmac } from 'node:crypto';
import { REGISTRATION_MAX_BODY_BYTES } from '@baseball/shared';
import { createClient } from '@/lib/supabase/stateless-client';
import { NextRequest, NextResponse } from 'next/server';
import { noStoreFetch } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { submitRegistration } from '@/lib/services/registration/public-registration';

/**
 * The caller's address as the edge saw it: Cloudflare's cf-connecting-ip, then
 * true-client-ip, then the first X-Forwarded-For entry (a client can prepend to
 * that one, so it is last); null when none is sent.
 */
function clientIp(headers: Headers): string | null {
  return (
    headers.get('cf-connecting-ip')?.trim() ||
    headers.get('true-client-ip')?.trim() ||
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    null
  );
}

/** HMAC of the caller's address, so the database can rate limit without storing it. */
function hashClientIp(request: NextRequest): string | null {
  const secret = process.env.INTERNAL_JOB_SECRET;
  const ip = clientIp(request.headers);
  if (!secret || !ip) return null;
  return createHmac('sha256', secret).update(ip).digest('hex');
}

/**
 * Public rec-league registration submit. No sign-in; the service-role client
 * keeps RLS out of the way and the submit function does the checks.
 *
 * POST /api/registrations
 * Body: registrationSubmissionSchema (`website` is a honeypot: a submission
 * that fills it is accepted and dropped). The body cap (REGISTRATION_MAX_BODY_BYTES)
 * holds the largest valid form: six players answering thirty questions at the
 * longest text answer.
 */

export async function POST(request: NextRequest) {
  // Refuse an oversized or unsized body before reading it: this endpoint is public.
  const lengthHeader = request.headers.get('content-length');
  if (!lengthHeader) return NextResponse.json({ error: 'Send the registration as JSON.', code: 'invalid' }, { status: 411 });
  const declaredLength = Number(lengthHeader);
  if (!Number.isFinite(declaredLength) || declaredLength > REGISTRATION_MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'That registration is too large.', code: 'invalid' }, { status: 413 });
  }

  const body = await readJsonBody(request);
  if (body === undefined || typeof body !== 'object' || body === null) {
    return NextResponse.json({ error: 'Invalid request body', code: 'invalid' }, { status: 400 });
  }
  if (typeof (body as { website?: unknown }).website === 'string' && (body as { website: string }).website !== '') {
    return NextResponse.json({ success: true });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    console.error('[registrations] Missing Supabase environment variables');
    return NextResponse.json({ error: 'Server configuration error', code: 'failed' }, { status: 500 });
  }
  const db = createClient(supabaseUrl, serviceKey, { global: { fetch: noStoreFetch } });

  const result = await submitRegistration(db, body, { ipHash: hashClientIp(request) });
  return serviceResponse(result);
}
