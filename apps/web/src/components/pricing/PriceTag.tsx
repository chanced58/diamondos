import type { JSX } from 'react';
import { PRICE_PLACEHOLDER_LABEL, type PlanPrice } from '@/lib/pricing/prices';

/** The period sits beside the amount when it fits, else whole on the next line. */
export function PriceTag({ price, justify }: { price: PlanPrice; justify?: 'flex-end' }): JSX.Element {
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
