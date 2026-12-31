import 'server-only';

import Stripe from 'stripe';
import { SubscriptionTier } from '@baseball/shared';
import { BILLING_PRICES } from '../prices';

export const STRIPE_TEAM_TIERS = [SubscriptionTier.STARTER, SubscriptionTier.PRO, SubscriptionTier.ALL_STAR] as const;
export type StripeTeamTier = (typeof STRIPE_TEAM_TIERS)[number];

export interface StripeBillingConfig {
  secretKey: string;
  webhookSecret: string;
  live: boolean;
  prices: Record<StripeTeamTier, string>;
  retiredPrices?: Record<string, StripeTeamTier>;
  portalConfiguration: string;
}

export function isStripeTeamTier(tier: SubscriptionTier): tier is StripeTeamTier {
  return STRIPE_TEAM_TIERS.some((candidate) => candidate === tier);
}

/** Disabled unless the host has opted in and supplied an internally consistent environment. */
export function stripeBillingConfig(env: Readonly<Record<string, string | undefined>> = process.env): StripeBillingConfig | null {
  if (env.STRIPE_BILLING_ENABLED !== 'true') return null;
  const live = env.STRIPE_MODE === 'live';
  if (!live && env.STRIPE_MODE !== 'test') throw new Error('STRIPE_MODE must be test or live');
  const secretKey = env.STRIPE_SECRET_KEY;
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET;
  const portalConfiguration = env.STRIPE_PORTAL_CONFIGURATION_ID;
  const prices = {
    [SubscriptionTier.STARTER]: env.STRIPE_TEAM_STARTER_PRICE_ID,
    [SubscriptionTier.PRO]: env.STRIPE_TEAM_PRO_PRICE_ID,
    [SubscriptionTier.ALL_STAR]: env.STRIPE_TEAM_ALL_STAR_PRICE_ID,
  };
  const keyMode = live ? 'live' : 'test';
  if (!secretKey?.match(new RegExp(`^(sk|rk)_${keyMode}_`)) || !webhookSecret?.startsWith('whsec_') ||
      !portalConfiguration?.startsWith('bpc_') ||
      !Object.values(prices).every((price) => price?.startsWith('price_')) ||
      new Set(Object.values(prices)).size !== STRIPE_TEAM_TIERS.length) {
    throw new Error('Stripe billing environment is incomplete or uses the wrong mode');
  }
  // Test payments must never enable features in the production database.
  if (!live) {
    const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://invalid.local');
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (!local && (!env.STRIPE_TEST_SUPABASE_URL || env.STRIPE_TEST_SUPABASE_URL.replace(/\/$/, '') !== url.href.replace(/\/$/, ''))) {
      throw new Error('Stripe sandbox requires a local or explicitly configured test Supabase project');
    }
  }
  const retiredPrices: unknown = JSON.parse(env.STRIPE_RETIRED_TEAM_PRICES ?? '{}');
  if (!retiredPrices || typeof retiredPrices !== 'object' || Array.isArray(retiredPrices) ||
      Object.entries(retiredPrices).some(([id, tier]) => !id.startsWith('price_') ||
        Object.values(prices).includes(id) || !STRIPE_TEAM_TIERS.some((candidate) => candidate === tier))) {
    throw new Error('Invalid retired Stripe team prices');
  }
  return { secretKey, webhookSecret, live, portalConfiguration, prices: prices as Record<StripeTeamTier, string>, retiredPrices: retiredPrices as Record<string, StripeTeamTier> };
}

export function createStripeClient(config: StripeBillingConfig): Stripe {
  return new Stripe(config.secretKey, { maxNetworkRetries: 2, timeout: 15_000 });
}

export function tierForPriceId(config: StripeBillingConfig, id: string): StripeTeamTier | undefined {
  return STRIPE_TEAM_TIERS.find((candidate) => config.prices[candidate] === id) ?? config.retiredPrices?.[id];
}

/** Existing subscriptions can renew on a previously approved immutable price. */
export function tierForSubscriptionPrice(config: StripeBillingConfig, price: Stripe.Price): StripeTeamTier {
  const tier = tierForPriceId(config, price.id);
  if (!tier || price.livemode !== config.live || price.currency !== 'usd' ||
      !price.unit_amount || price.unit_amount <= 0 || price.recurring?.interval !== 'month' ||
      price.recurring.interval_count !== 1 || price.recurring.usage_type !== 'licensed') {
    throw new Error('Unexpected Stripe team price');
  }
  return tier;
}

export function tierForPrice(config: StripeBillingConfig, price: Stripe.Price): StripeTeamTier {
  const tier = tierForSubscriptionPrice(config, price);
  if (price.id !== config.prices[tier] || price.unit_amount !== BILLING_PRICES.perTeam[tier]) {
    throw new Error('Unexpected Stripe team price');
  }
  return tier;
}
