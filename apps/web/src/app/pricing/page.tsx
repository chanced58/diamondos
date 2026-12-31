import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { FREE_GAME_LIMIT } from '@baseball/shared';
import { createServerClient } from '@/lib/supabase/server';
import { PublicFooter, PublicNav } from '@/components/marketing/PublicNav';
import { loadPricingModel } from '@/lib/pricing/load-pricing';
import { PLAYER_PRO_PRICE, PRICE_PLACEHOLDER_LABEL, type PlanPrice } from '@/lib/pricing/prices';
import type { PricingCell, PricingPlanCard, PricingSection } from '@/lib/pricing/pricing-plans';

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
            <PlanCard key={plan.tier} plan={plan} />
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
            League management, with the schedule builder, comes with All-Star.
          </p>
          <Link href="/contact?plan=league" className="btn btn-turf">Talk to us about leagues</Link>
        </div>
      </section>

      <PublicFooter />
    </div>
  );
}

/** The period sits beside the amount when it fits, else whole on the next line. */
function PriceTag({ price, justify }: { price: PlanPrice; justify?: 'flex-end' }): JSX.Element {
  if (!price.amount) {
    return (
      <div>
        <div className="display" style={{ fontSize: 28, color: 'var(--app-fg-muted)' }}>—</div>
        <div style={{ fontSize: 13, color: 'var(--app-fg-subtle)' }}>{PRICE_PLACEHOLDER_LABEL}</div>
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 6, justifyContent: justify }}>
      <span className="display" style={{ fontSize: 40 }}>{price.amount}</span>
      {price.period && <span style={{ fontSize: 13, color: 'var(--app-fg-subtle)', whiteSpace: 'nowrap' }}>{price.period}</span>}
    </div>
  );
}

function PlanCard({ plan }: { plan: PricingPlanCard }): JSX.Element {
  return (
    <div
      className="card"
      style={{
        padding: 28,
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        border: plan.featured ? '2px solid rgb(var(--dos-fg-turf-700))' : undefined,
        position: 'relative',
      }}
    >
      {plan.featured && (
        <div className="eyebrow" style={{ color: 'rgb(var(--dos-fg-turf-700))' }}>Most popular</div>
      )}
      <div>
        <div className="display" style={{ fontSize: 28 }}>{plan.name}</div>
        <p style={{ fontSize: 14, color: 'var(--app-fg-muted)', lineHeight: 1.5, margin: '6px 0 0' }}>{plan.tagline}</p>
      </div>
      <PriceTag price={plan.price} />
      <Link href={plan.ctaHref} className={plan.featured ? 'btn btn-turf' : 'btn btn-ghost'} style={{ justifyContent: 'center' }}>
        {plan.ctaLabel}
      </Link>
      <div>
        {plan.buildsOn && (
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Everything in {plan.buildsOn}, plus:</div>
        )}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
          {plan.highlights.map((highlight) => (
            <li key={highlight} style={{ display: 'flex', gap: 8, fontSize: 14, lineHeight: 1.4 }}>
              <span aria-hidden style={{ color: 'rgb(var(--dos-fg-turf-700))', fontWeight: 700 }}>✓</span>
              <span>{highlight}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Cell({ value }: { value: PricingCell }): JSX.Element {
  if (typeof value === 'string') return <span style={{ fontSize: 13, fontWeight: 600 }}>{value}</span>;
  if (value) {
    return (
      <span style={{ color: 'rgb(var(--dos-fg-turf-700))', fontWeight: 700 }}>
        <span aria-hidden>✓</span>
        <span className="sr-only">Included</span>
      </span>
    );
  }
  return (
    <span style={{ color: 'var(--app-fg-subtle)' }}>
      <span aria-hidden>—</span>
      <span className="sr-only">Not included</span>
    </span>
  );
}

function ComparisonTable({ plans, sections }: { plans: PricingPlanCard[]; sections: PricingSection[] }): JSX.Element {
  const cellStyle = { padding: '12px 16px', textAlign: 'center' as const, borderTop: '1px solid var(--app-border)' };
  return (
    <div className="card" style={{ padding: 0, overflowX: 'auto', position: 'relative' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 780 }}>
        <thead>
          <tr>
            <th scope="col" style={{ padding: '16px', textAlign: 'left', fontSize: 13, color: 'var(--app-fg-subtle)', fontWeight: 600 }}>
              Feature
            </th>
            {plans.map((plan) => (
              <th key={plan.tier} scope="col" className="display" style={{ padding: '16px', fontSize: 18, width: 140 }}>
                {plan.name}
              </th>
            ))}
          </tr>
        </thead>
        {sections.map((section) => (
          <tbody key={section.key}>
            <tr>
              <th
                scope="colgroup"
                colSpan={plans.length + 1}
                className="eyebrow"
                style={{ textAlign: 'left', padding: '20px 16px 8px', color: 'rgb(var(--dos-fg-turf-700))', borderTop: '1px solid var(--app-border)' }}
              >
                {section.title}
              </th>
            </tr>
            {section.rows.map((row) => (
              <tr key={row.key}>
                <th scope="row" style={{ ...cellStyle, textAlign: 'left', fontWeight: 400 }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>{row.label}</div>
                  <div style={{ fontSize: 12, color: 'var(--app-fg-muted)', marginTop: 2 }}>{row.description}</div>
                </th>
                {plans.map((plan) => (
                  <td key={plan.tier} style={cellStyle}>
                    <Cell value={row.cells[plan.tier]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
