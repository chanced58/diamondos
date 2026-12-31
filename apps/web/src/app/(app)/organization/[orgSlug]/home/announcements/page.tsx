import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { getOrganizationBySlug } from '@baseball/database';
import { createServerClient } from '@/lib/supabase/server';
import { listOrganizationPromotions } from '@/lib/services/organizations/organization-promotions';
import { OrganizationPromotionsManager } from '../OrganizationPromotionsManager';

export const metadata: Metadata = { title: 'Announcements & sponsors' };

/** Organization admin: the announcements and sponsor ads on the organization's public home page. */
export default async function OrganizationAnnouncementsPage({
  params,
}: {
  params: { orgSlug: string };
}): Promise<JSX.Element> {
  const supabase = createServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const organization = await getOrganizationBySlug(db, params.orgSlug);
  if (!organization) notFound();

  const promotions = await listOrganizationPromotions(db, user.id, { organizationId: organization.id });
  // A non-admin gets the same 404 as an unknown slug, so slugs can't be probed.
  if (!promotions.ok) {
    if (promotions.code === 'not_found' || promotions.code === 'forbidden') notFound();
    throw new Error(promotions.error);
  }
  const overviewHref = `/organization/${encodeURIComponent(params.orgSlug)}`;
  // An automatic (one-league) organization has no home page.
  if (promotions.data.autoCreated) redirect(overviewHref);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <Link href={`${overviewHref}/home`} className="text-sm text-brand-700 hover:underline">
          ← Home page
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-gray-900">Announcements &amp; sponsors</h1>
        <p className="text-sm text-gray-500">{organization.name}</p>
      </div>
      <OrganizationPromotionsManager organizationId={organization.id} initial={promotions.data} />
    </div>
  );
}
