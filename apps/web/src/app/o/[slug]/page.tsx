import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getOrganizationHomeData, getOrganizationMeta } from '@/lib/organization-home/load';
import { createServerClient } from '@/lib/supabase/server';
import { Announcements } from '@/app/l/[slug]/_components/Announcements';
import { Sponsors } from '@/app/l/[slug]/_components/Sponsors';
import { PromotionRefresh } from '@/app/l/[slug]/_components/PromotionRefresh';
import { OrganizationHero } from './_components/OrganizationHero';
import { LeagueButtons } from './_components/LeagueButtons';
import { RegisterBanner } from '@/components/registration/RegisterBanner';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const meta = await getOrganizationMeta(params.slug);
  if (!meta) return { title: 'Organization not found' };
  return {
    title: `${meta.name} — Leagues`,
    description: `${meta.name} leagues, announcements and sponsors.`,
  };
}

/** The public organization home page: news, a button per league, sponsors. See OrganizationHome in CLAUDE.md. */
export default async function OrganizationHomePage({ params }: { params: { slug: string } }): Promise<JSX.Element> {
  const {
    data: { user },
  } = await createServerClient().auth.getUser();
  const data = await getOrganizationHomeData(params.slug, Boolean(user));
  if (!data) notFound();

  return (
    <main className="mx-auto max-w-5xl space-y-8 p-4 md:p-8">
      <OrganizationHero name={data.organization.name} logoUrl={data.organization.logoUrl} stateCode={data.organization.stateCode} />
      {data.registerSeasonName ? <RegisterBanner href={`/o/${params.slug}/register`} seasonName={data.registerSeasonName} /> : null}
      <Announcements block={data.announcements} />
      <section>
        <h2 className="display mb-3 text-xl font-bold">Leagues</h2>
        <LeagueButtons leagues={data.leagues} />
      </section>
      <Sponsors block={data.sponsorAds} />
      <PromotionRefresh changeAt={data.promotionsChangeAt} />
    </main>
  );
}
