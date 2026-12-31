import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { FREE_GAME_LIMIT } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { PublicFooter, PublicNav } from '@/components/marketing/PublicNav';
import { loadPricingModel } from '@/lib/pricing/load-pricing';
import { PLAYER_PRO_PRICE } from '@/lib/pricing/prices';
import { ComparisonTable } from '@/components/pricing/ComparisonTable';
import { PlanCard } from '@/components/pricing/PlanCard';
import { PriceTag } from '@/components/pricing/PriceTag';
import { PricingSwitch } from '@/components/pricing/PricingSwitch';

export const metadata: Metadata = {
  title: 'Pricing — InningLink',
  description: `InningLink plans for baseball teams: Free for roster, scoring and stats for ${FREE_GAME_LIMIT} games a year; Starter for a full season with parents and tournaments; Pro for messaging, practices and compliance; All-Star for scouting and league management.`,
};

// The tier map can change at /admin/plans; re-read it every few minutes.
export const revalidate = 300;

export default async function PricingPage(): Promise<JSX.Element> {
  const supabase = createServerClient();
  const [{ data: { user } }, model] = await Promise.all([supabase.auth.getUser(), loadPricingModel()]);

  return (
    <div style={{ minHeight: '100vh', background: 'var(--app-bg)', display: 'flex', flexDirection: 'column' }}>
      <PublicNav isLoggedIn={Boolean(user)} />

      <section style={{ padding: '64px 24px 32px' }}>
        <div style={{ maxWidth: 760, margin: '0 auto', textAlign: 'center' }}>
          <PricingSwitch current="teams" />
          <div className="eyebrow" style={{ color: 'rgb(var(--dos-fg-turf-700))', marginBottom: 14 }}>Pricing</div>
          <h1 className="display" style={{ fontSize: 'clamp(40px, 6vw, 64px)', letterSpacing: '-0.02em', lineHeight: 1.05, margin: 0 }}>
            A plan for every <em className="display-it" style={{ color: 'rgb(var(--dos-fg-turf-700))' }}>dugout</em>
          </h1>
          <p style={{ fontSize: 18, color: 'var(--app-fg-muted)', lineHeight: 1.55, maxWidth: 580, margin: '20px auto 0' }}>
            Every team starts free with its roster, scoring and stats for {FREE_GAME_LIMIT} games a year. Upgrade for a
            full season with parents and tournaments, then for messaging, practice planning, compliance and scouting.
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
            <PlanCard key={plan.tier} plan={plan} prices={[plan.price]} featuredLabel="Most popular" />
          ))}
        </div>
      </section>

      <section style={{ padding: '0 24px 48px' }}>
        <div style={{ maxWidth: 1100, margin: '0 auto' }}>
          <h2 className="display" style={{ fontSize: 32, textAlign: 'center', margin: '0 0 20px' }}>Compare plans</h2>
          <ComparisonTable plans={model.plans} sections={model.sections} />
        </div>
      </section>

      <section id="player-pro" className="scroll-mt-24" style={{ padding: '0 24px 48px' }}>
        <div className="card" style={{ maxWidth: 1100, margin: '0 auto', padding: 28, display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ maxWidth: 640 }}>
            <div className="eyebrow" style={{ color: 'rgb(var(--dos-fg-turf-700))' }}>For players · Add-on</div>
            <div className="display" style={{ fontSize: 26, marginTop: 6 }}>Player Pro</div>
            <p style={{ fontSize: 15, color: 'var(--app-fg-muted)', lineHeight: 1.55, margin: '8px 0 0' }}>
              A recruiting profile with career stats, highlight videos and a photo gallery, on any plan. A team, league or
              organization on All-Star can include it for its whole roster.
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <PriceTag price={PLAYER_PRO_PRICE} justify="flex-end" />
            <Link href="/players/signup" className="btn btn-ghost btn-sm" style={{ marginTop: 10 }}>
              Create a player account
            </Link>
          </div>
        </div>
      </section>

      <section style={{ padding: '0 24px 64px' }}>
        <div style={{ maxWidth: 760, margin: '0 auto', textAlign: 'center' }}>
          <div className="display" style={{ fontSize: 26 }}>Running a league or a school program?</div>
          <p style={{ fontSize: 15, color: 'var(--app-fg-muted)', lineHeight: 1.55, margin: '8px 0 18px' }}>
            League and organization plans cover every team in them: a team without a plan of its own gets its league&apos;s.
            The schedule builder and the other league tools come with every league plan.
          </p>
          <Link href="/pricing/leagues" className="btn btn-turf">See league pricing</Link>
        </div>
      </section>

      <PublicFooter />
    </div>
  );
}
