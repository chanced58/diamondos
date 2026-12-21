import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getOrganizationHomeData, getOrganizationMeta } from '@/lib/organization-home/load';
import { createServerClient } from '@/lib/supabase/server';
import { PromotionRefresh } from '@/app/l/[slug]/_components/PromotionRefresh';
import { OrganizationHero } from './_components/OrganizationHero';
import { OrganizationHomeSections } from './_components/OrganizationHomeSections';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const meta = await getOrganizationMeta(params.slug);
  if (!meta) return { title: 'Organization not found' };
  return {
    title: `${meta.name} — Leagues`,
    description: `${meta.name} leagues, announcements and sponsors.`,
  };
}

/** The public organization home page: its sections where the organization admin placed them. See OrganizationHome in CLAUDE.md. */
export default async function OrganizationHomePage({ params }: { params: { slug: string } }): Promise<JSX.Element> {
  const {
    data: { user },
  } = await createServerClient().auth.getUser();
  const data = await getOrganizationHomeData(params.slug, Boolean(user));
  if (!data) notFound();

  return (
    <main className="mx-auto max-w-5xl space-y-8 p-4 md:p-8">
      <OrganizationHero name={data.organization.name} logoUrl={data.organization.logoUrl} stateCode={data.organization.stateCode} />
      <OrganizationHomeSections data={data} registerHref={`/o/${params.slug}/register`} />
      <PromotionRefresh changeAt={data.promotionsChangeAt} />
    </main>
  );
}
