import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { getOrganizationBySlug } from '@baseball/database';
import { createServerClient } from '@/lib/supabase/server';
import { listOrganizationPromotions } from '@/lib/services/organizations/organization-promotions';
import { listOrganizationHomeLeagues } from '@/lib/services/organizations/organization-home';
import { OrganizationHomeAdmin } from './OrganizationHomeAdmin';

export const metadata: Metadata = { title: 'Organization home page' };

/** Organization admin: the public organization home page's news, sponsors and leagues. */
export default async function OrganizationHomeSettingsPage({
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

  const [promotions, leagues] = await Promise.all([
    listOrganizationPromotions(db, user.id, { organizationId: organization.id }),
    listOrganizationHomeLeagues(db, user.id, { organizationId: organization.id }),
  ]);
  for (const result of [promotions, leagues]) {
    // A non-admin gets the same 404 as an unknown slug, so slugs can't be probed.
    if (!result.ok) {
      if (result.code === 'not_found' || result.code === 'forbidden') notFound();
      throw new Error(result.error);
    }
  }
  if (!promotions.ok || !leagues.ok) notFound();
  const overviewHref = `/organization/${encodeURIComponent(params.orgSlug)}`;
  // An automatic (one-league) organization has no home page.
  if (promotions.data.autoCreated) redirect(overviewHref);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <Link href={overviewHref} className="text-sm text-brand-700 hover:underline">
          ← {organization.name}
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-gray-900">Home page</h1>
      </div>
      <OrganizationHomeAdmin
        organizationId={organization.id}
        slug={organization.slug}
        promotions={promotions.data}
        leagues={leagues.data.leagues}
      />
    </div>
  );
}
