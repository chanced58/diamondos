import { SubscriptionTier } from '@baseball/shared';
import { stripeBillingConfig, tierForPrice, tierForSubscriptionPrice } from '../config';
import type Stripe from 'stripe';

const env = {
  STRIPE_BILLING_ENABLED: 'true',
  STRIPE_MODE: 'test',
  STRIPE_SECRET_KEY: 'sk_test_example',
  STRIPE_WEBHOOK_SECRET: 'whsec_example',
  STRIPE_PORTAL_CONFIGURATION_ID: 'bpc_example',
  STRIPE_TEAM_STARTER_PRICE_ID: 'price_starter',
  STRIPE_TEAM_PRO_PRICE_ID: 'price_pro',
  STRIPE_TEAM_ALL_STAR_PRICE_ID: 'price_all_star',
  NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
};
const price = {
  id: 'price_pro', livemode: false, currency: 'usd', unit_amount: 599,
  recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
} as Stripe.Price;

describe('Stripe configuration', () => {
  test('requires deliberate activation', () => {
    expect(stripeBillingConfig({})).toBeNull();
  });
  test('refuses a sandbox connected to an unapproved remote database', () => {
    expect(() => stripeBillingConfig({ ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://production.supabase.co' })).toThrow('test Supabase');
  });
  test('refuses live credentials in sandbox mode', () => {
    expect(() => stripeBillingConfig({ ...env, STRIPE_SECRET_KEY: 'sk_live_example' })).toThrow('wrong mode');
  });
  test('validates Stripe prices against the InningLink catalog', () => {
    const config = stripeBillingConfig(env)!;
    expect(tierForPrice(config, price)).toBe(SubscriptionTier.PRO);
    expect(() => tierForPrice(config, { ...price, unit_amount: 799 })).toThrow('Unexpected Stripe team price');
    expect(() => tierForPrice(config, { ...price, id: 'price_unrelated' })).toThrow('Unexpected Stripe team price');
  });
  test('recognizes retired prices for existing subscriptions but not new checkouts', () => {
    const config = stripeBillingConfig({ ...env, STRIPE_RETIRED_TEAM_PRICES: '{"price_old":"pro"}' })!;
    const old = { ...price, id: 'price_old', unit_amount: 499 };
    expect(tierForSubscriptionPrice(config, old)).toBe(SubscriptionTier.PRO);
    expect(() => tierForPrice(config, old)).toThrow('Unexpected Stripe team price');
    expect(() => stripeBillingConfig({ ...env, STRIPE_RETIRED_TEAM_PRICES: '{"price_pro":"starter"}' })).toThrow('Invalid retired');
  });
});
