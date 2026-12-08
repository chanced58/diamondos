import type { JSX } from 'react';
import Link from 'next/link';
import { organizationHref } from '@/app/(app)/admin/platform-admin-page';

/** Leagues | Players | Home page tabs on a platform admin organization page (no Home page for an automatic one). */
export function OrganizationTabs({
  organizationId,
  active,
  autoCreated,
}: {
  organizationId: string;
  active: 'leagues' | 'players' | 'home';
  autoCreated: boolean;
}): JSX.Element {
  const tabs = [
    { key: 'leagues', label: 'Leagues', href: organizationHref(organizationId) },
    { key: 'players', label: 'Players', href: `${organizationHref(organizationId)}/players` },
    ...(autoCreated ? [] : [{ key: 'home', label: 'Home page', href: `${organizationHref(organizationId)}/home` }]),
  ];
  return (
    <nav aria-label="Organization sections" className="flex gap-6 border-b border-gray-200 mb-6">
      {tabs.map((tab) => {
        const isActive = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={isActive ? 'page' : undefined}
            className={`-mb-px border-b-2 px-1 pb-2 text-sm font-medium transition-colors ${
              isActive ? 'border-brand-700 text-brand-700' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
