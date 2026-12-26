import type { JSX, ReactNode } from 'react';
import { CARD, SECTION_HEADING } from './billing-styles';

/** A card with a heading that names it, on the Billing page and the review step. */
export function BillingSection({ id, title, children }: { id: string; title: string; children: ReactNode }): JSX.Element {
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-4`}>
      <h2 id={id} className={SECTION_HEADING}>
        {title}
      </h2>
      {children}
    </section>
  );
}
