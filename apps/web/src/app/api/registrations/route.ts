import { createHmac } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { noStoreFetch } from '@/lib/api/bearer-auth';
import { readJsonBody, serviceResponse } from '@/lib/api/service-response';
import { submitRegistration } from '@/lib/services/registration/public-registration';

/** HMAC of the caller's address, so the database can rate limit without storing it. */
function hashClientIp(request: NextRequest): string | null {
  const secret = process.env.INTERNAL_JOB_SECRET;
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (!secret || !ip) return null;
  return createHmac('sha256', secret).update(ip).digest('hex');
}

/**
 * Public rec-league registration submit. No sign-in; the service-role client
 * keeps RLS out of the way and the submit function does the checks.
 *
 * POST /api/registrations
 * Body: registrationSubmissionSchema (`website` is a honeypot: a submission
 * that fills it is accepted and dropped).
 */
export async function POST(request: NextRequest) {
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
