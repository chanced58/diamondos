import type { JSX } from 'react';
import Link from 'next/link';
import type { PlanPrice } from '@/lib/pricing/prices';
import type { PricingPlanCard } from '@/lib/pricing/pricing-plans';
import { PriceTag } from './PriceTag';

type PlanCardContent = Pick<
  PricingPlanCard,
  'name' | 'tagline' | 'buildsOn' | 'highlights' | 'ctaLabel' | 'ctaHref' | 'featured'
>;

interface Props {
  plan: PlanCardContent;
  prices: PlanPrice[];
  /** What the featured plan's card says above its name. */
  featuredLabel: string;
}

/** A plan's card. A team plan has one price; a league plan, a base fee and a price per team. */
export function PlanCard({ plan, prices, featuredLabel }: Props): JSX.Element {
  const priceTags = prices.map((price) => <PriceTag key={price.period} price={price} />);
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
        <div className="eyebrow" style={{ color: 'rgb(var(--dos-fg-turf-700))' }}>{featuredLabel}</div>
      )}
      <div>
        <div className="display" style={{ fontSize: 28 }}>{plan.name}</div>
        <p style={{ fontSize: 14, color: 'var(--app-fg-muted)', lineHeight: 1.5, margin: '6px 0 0' }}>{plan.tagline}</p>
      </div>
      {priceTags.length > 1 ? <div>{priceTags}</div> : priceTags}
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
