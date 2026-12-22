import type { JSX } from 'react';
import { visibleHomeColumns, type OrganizationHomeSection } from '@baseball/shared';
import { Announcements } from '@/app/l/[slug]/_components/Announcements';
import { Sponsors } from '@/app/l/[slug]/_components/Sponsors';
import { RegisterBanner } from '@/components/registration/RegisterBanner';
import type { OrganizationHomeData } from '@/lib/organization-home/load';
import { LeagueButtons } from './LeagueButtons';

type SectionData = Pick<OrganizationHomeData, 'layout' | 'leagues' | 'announcements' | 'sponsorAds' | 'registerSeasonName'>;

/** The sections with something to show; Leagues always shows, saying so when there are none. */
function shownSections(data: SectionData): Set<OrganizationHomeSection> {
  const shown = new Set<OrganizationHomeSection>(['leagues']);
  if (data.registerSeasonName) shown.add('register');
  if (data.announcements?.items.length) shown.add('announcements');
  if (data.sponsorAds?.items.length) shown.add('sponsors');
  return shown;
}

/**
 * The organization home page's sections, in the main and side columns the
 * organization admin put them in. Below the `lg` width everything is one
 * column, main sections first; with nothing to show in one column, the other
 * takes the full width.
 */
export function OrganizationHomeSections({ data, registerHref }: { data: SectionData; registerHref: string }): JSX.Element {
  const { main, side } = visibleHomeColumns(data.layout, shownSections(data));

  function renderSection(section: OrganizationHomeSection, narrow: boolean): JSX.Element | null {
    switch (section) {
      case 'register':
        return data.registerSeasonName ? (
          <RegisterBanner key={section} href={registerHref} seasonName={data.registerSeasonName} />
        ) : null;
      case 'announcements':
        return <Announcements key={section} block={data.announcements} narrow={narrow} />;
      case 'leagues':
        return (
          <section key={section}>
            <h2 className="display mb-3 text-xl font-bold">Leagues</h2>
            <LeagueButtons leagues={data.leagues} narrow={narrow} />
          </section>
        );
      case 'sponsors':
        return <Sponsors key={section} block={data.sponsorAds} narrow={narrow} />;
    }
  }

  if (side.length === 0) return <>{main.map((section) => renderSection(section, false))}</>;
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="min-w-0 space-y-8">{main.map((section) => renderSection(section, false))}</div>
      <div className="min-w-0 space-y-8">{side.map((section) => renderSection(section, true))}</div>
    </div>
  );
}
