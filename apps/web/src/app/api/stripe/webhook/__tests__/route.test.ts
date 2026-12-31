import Stripe from 'stripe';
import { POST } from '../route';

jest.mock('@/lib/billing/stripe/config', () => ({
  stripeBillingConfig: jest.fn(),
  createStripeClient: jest.fn(),
}));
jest.mock('@/lib/billing/stripe/sync', () => ({ handleStripeEvent: jest.fn() }));
jest.mock('@/lib/supabase/stateless-client', () => ({ createClient: jest.fn() }));

import { stripeBillingConfig, createStripeClient } from '@/lib/billing/stripe/config';
import { handleStripeEvent } from '@/lib/billing/stripe/sync';
import { createClient } from '@/lib/supabase/stateless-client';

const stripe = new Stripe('sk_test_example');
const secret = 'whsec_example';
const payload = JSON.stringify({ id: 'evt_test', type: 'invoice.paid', livemode: false, data: { object: {} } });
const config = {
  secretKey: 'sk_test_example', webhookSecret: secret, live: false, portalConfiguration: 'bpc_example',
  prices: { starter: 'price_starter', pro: 'price_pro', all_star: 'price_all_star' },
};
function request(body: string, signature?: string) {
  return new Request('http://localhost/api/stripe/webhook', {
    method: 'POST', body, headers: signature ? { 'stripe-signature': signature } : undefined,
  });
}
function sign(body: string) {
  return stripe.webhooks.generateTestHeaderString({ payload: body, secret });
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(stripeBillingConfig).mockReturnValue(config);
  jest.mocked(createStripeClient).mockReturnValue(stripe);
  jest.mocked(handleStripeEvent).mockResolvedValue(undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

it('rejects missing, forged, and modified signatures before touching Supabase', async () => {
  expect((await POST(request(payload))).status).toBe(400);
  expect((await POST(request(payload, 'forged'))).status).toBe(400);
  expect((await POST(request(payload + ' ', sign(payload)))).status).toBe(400);
  expect(createClient).not.toHaveBeenCalled();
  expect(handleStripeEvent).not.toHaveBeenCalled();
});

it('routes the authenticated snapshot using the unmodified raw body', async () => {
  const result = await POST(request(payload, sign(payload)));
  expect(result.status).toBe(200);
  expect(handleStripeEvent).toHaveBeenCalledWith(undefined, stripe, config, JSON.parse(payload));
});

it('returns a retryable error when reconciliation fails', async () => {
  jest.mocked(handleStripeEvent).mockRejectedValue(new Error('database unavailable'));
  expect((await POST(request(payload, sign(payload)))).status).toBe(500);
});
