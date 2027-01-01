import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { createClient } from '@/lib/supabase/stateless-client';
import { createStripeClient, stripeBillingConfig } from '@/lib/billing/stripe/config';
import { handleStripeEvent } from '@/lib/billing/stripe/sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<NextResponse> {
  const signature = request.headers.get('stripe-signature');
  if (!signature) return NextResponse.json({ error: 'Missing Stripe signature' }, { status: 400 });

  let config: ReturnType<typeof stripeBillingConfig>;
  try {
    config = stripeBillingConfig();
  } catch (error) {
    console.error('[billing.stripe] Invalid webhook configuration', error);
    return NextResponse.json({ error: 'Billing unavailable' }, { status: 503 });
  }
  if (!config) return NextResponse.json({ error: 'Billing unavailable' }, { status: 503 });

  const stripe = createStripeClient(config);
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(await request.text(), signature, config.webhookSecret);
  } catch {
    return NextResponse.json({ error: 'Invalid Stripe signature' }, { status: 400 });
  }
  if (event.livemode !== config.live) return NextResponse.json({ error: 'Wrong Stripe mode' }, { status: 400 });

  try {
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
    await handleStripeEvent(db, stripe, config, event);
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error(`[billing.stripe] Webhook reconciliation failed event=${event.id} type=${event.type}`, error);
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
  }
}
