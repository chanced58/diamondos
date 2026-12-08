import type { JSX } from 'react';
import type { OrganizationPromotionsAdminView } from '@/lib/services/organizations/organization-promotions';
import type { OrganizationHomeLeagueSetting } from '@/lib/services/organizations/organization-home';
import { OrganizationPromotionsManager } from './OrganizationPromotionsManager';
import { HiddenLeaguesCard } from './HiddenLeaguesCard';

/**
 * The organization home page's settings: a link to the public page, its
 * announcements and sponsor ads, and which leagues it shows. On the
 * organization Home page and the platform admin organization Home tab.
 */
export function OrganizationHomeAdmin({
  organizationId,
  slug,
  promotions,
  leagues,
}: {
  organizationId: string;
  slug: string;
  promotions: OrganizationPromotionsAdminView;
  leagues: OrganizationHomeLeagueSetting[];
}): JSX.Element {
  return (
    <div className="space-y-8">
      <a href={`/o/${slug}`} className="text-sm font-semibold text-brand-700 hover:underline">
        View public page →
      </a>
      <OrganizationPromotionsManager organizationId={organizationId} initial={promotions} />
      <HiddenLeaguesCard key={leagues.map((league) => `${league.id}:${league.hiddenOnHome}`).join(',')} organizationId={organizationId} leagues={leagues} />
    </div>
  );
}
