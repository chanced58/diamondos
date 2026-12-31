import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PLAN_NAMES, PLAYER_PROFILES_TIER } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { PublicFooter, PublicNav } from '@/components/marketing/PublicNav';
import { ComparisonTable } from '@/components/pricing/ComparisonTable';
import { PlanCard } from '@/components/pricing/PlanCard';
import { PricingSwitch } from '@/components/pricing/PricingSwitch';
import { formatCents } from '@/lib/billing/format';
import { BILLING_PRICES } from '@/lib/billing/prices';
import { loadLeaguePricingModel } from '@/lib/pricing/load-pricing';
import { LeagueCostCalculator } from './LeagueCostCalculator';

export const metadata: Metadata = {
  title: 'League pricing — InningLink',
  description:
    'InningLink league plans: a base fee for your organization and a price per team. Every plan includes the league tools and a team plan for your teams.',
};

// The tier map can change at /admin/plans; re-read it every few minutes.
export const revalidate = 300;

export default async function LeaguePricingPage(): Promise<JSX.Element> {
  const supabase = createServerClient();
  const [{ data: { user } }, model] = await Promise.all([supabase.auth.getUser(), loadLeaguePricingModel()]);
  const { perPlayer } = BILLING_PRICES;

  return (
    <div style={{ minHeight: '100vh', background: 'var(--app-bg)', display: 'flex', flexDirection: 'column' }}>
      <PublicNav isLoggedIn={Boolean(user)} />

      <section style={{ padding: '64px 24px 32px' }}>
        <div style={{ maxWidth: 760, margin: '0 auto', textAlign: 'center' }}>
          <PricingSwitch current="leagues" />
          <div className="eyebrow" style={{ color: 'rgb(var(--dos-fg-turf-700))', marginBottom: 14 }}>League pricing</div>
          <h1 className="display" style={{ fontSize: 'clamp(40px, 6vw, 64px)', letterSpacing: '-0.02em', lineHeight: 1.05, margin: 0 }}>
            One plan for the whole <em className="display-it" style={{ color: 'rgb(var(--dos-fg-turf-700))' }}>league</em>
          </h1>
          <p style={{ fontSize: 18, color: 'var(--app-fg-muted)', lineHeight: 1.55, maxWidth: 580, margin: '20px auto 0' }}>
            A base fee for your organization and a price for each team. Every plan includes the league tools, and
            each team without a plan of its own gets the team plan of the same name.
          </p>
        </div>
      </section>

      <section style={{ padding: '8px 24px 48px' }}>
        <div
          style={{
            maxWidth: 1100,
            margin: '0 auto',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
            gap: 20,
            alignItems: 'stretch',
          }}
        >
          {model.plans.map((plan) => (
            <PlanCard key={plan.tier} plan={plan} prices={[plan.base, plan.perTeam]} featuredLabel="Recommended" />
          ))}
        </div>
      </section>

      <section style={{ padding: '0 24px 48px' }}>
        <div style={{ maxWidth: 760, margin: '0 auto' }}>
          <h2 className="display" style={{ fontSize: 32, textAlign: 'center', margin: '0 0 20px' }}>What would it cost?</h2>
          <LeagueCostCalculator />
          <ul style={{ fontSize: 14, color: 'var(--app-fg-muted)', lineHeight: 1.55, margin: '20px 0 0', paddingLeft: 20, listStyle: 'disc' }}>
            <li>The base fee is charged once, however many leagues your organization runs.</li>
            <li>A team that pays for its own plan isn&apos;t counted. At least one team is billed.</li>
            {perPlayer !== null && (
              <li>
                Player profiles can be added to {PLAN_NAMES[PLAYER_PROFILES_TIER]} for {formatCents(perPlayer)} a month for
                each player with a login.
              </li>
            )}
            <li>A league with no plan still has everything under Every league.</li>
          </ul>
        </div>
      </section>

      <section style={{ padding: '0 24px 48px' }}>
        <div style={{ maxWidth: 1100, margin: '0 auto' }}>
          <h2 className="display" style={{ fontSize: 32, textAlign: 'center', margin: '0 0 20px' }}>Compare league plans</h2>
          <ComparisonTable plans={model.plans} sections={model.sections} />
        </div>
      </section>

      <section style={{ padding: '0 24px 64px', textAlign: 'center' }}>
        <Link href="/contact?plan=league" className="btn btn-turf">Talk to us about leagues</Link>
      </section>

      <PublicFooter />
    </div>
  );
}
