import type { JSX } from 'react';
import Link from 'next/link';
import type { OrganizationHomeSettings } from '@/lib/services/organizations/organization-home-layout';
import { HiddenLeaguesCard } from './HiddenLeaguesCard';
import { HomeLayoutEditor } from './HomeLayoutEditor';

/**
 * The organization home page's settings: where its sections sit and which
 * leagues it shows, with links to the public page and to its announcements and
 * sponsors. On the organization Home page and the platform admin organization
 * Home tab.
 */
export function OrganizationHomeAdmin({
  organizationId,
  slug,
  settings,
  announcementsHref,
}: {
  organizationId: string;
  slug: string;
  settings: OrganizationHomeSettings;
  announcementsHref: string;
}): JSX.Element {
  const { leagues } = settings;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-semibold">
        <Link href={announcementsHref} className="text-brand-700 hover:underline">
          Announcements &amp; sponsors →
        </Link>
        <a href={`/o/${encodeURIComponent(slug)}`} className="text-brand-700 hover:underline">
          View public page →
        </a>
      </div>
      <HomeLayoutEditor organizationId={organizationId} initial={settings.layout} notes={settings.notes} />
      <HiddenLeaguesCard
        key={leagues.map((league) => `${league.id}:${league.hiddenOnHome}`).join(',')}
        organizationId={organizationId}
        leagues={leagues}
      />
    </div>
  );
}
