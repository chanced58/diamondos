import type { JSX } from 'react';
import Link from 'next/link';

const PAGES = [
  { key: 'teams', label: 'Teams', href: '/pricing' },
  { key: 'leagues', label: 'Leagues', href: '/pricing/leagues' },
] as const;

/** Moves between the team and league pricing pages. */
export function PricingSwitch({ current }: { current: (typeof PAGES)[number]['key'] }): JSX.Element {
  return (
    <nav aria-label="Pricing" style={{ display: 'flex', justifyContent: 'center', gap: 8, marginBottom: 28 }}>
      {PAGES.map((page) => (
        <Link
          key={page.key}
          href={page.href}
          className={page.key === current ? 'btn btn-turf btn-sm' : 'btn btn-ghost btn-sm'}
          aria-current={page.key === current ? 'page' : undefined}
        >
          {page.label}
        </Link>
      ))}
    </nav>
  );
}
