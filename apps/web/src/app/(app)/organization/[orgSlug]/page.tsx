import type { JSX } from 'react';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { getOrganizationBySlug } from '@baseball/database';
import { createServerClient } from '@/lib/supabase/server';
import { loadOrganizationOverview } from '@/lib/services/organizations/organizations';
import { OrganizationOverviewClient } from './OrganizationOverviewClient';

export const metadata: Metadata = { title: 'Organization' };

export default async function OrganizationOverviewPage({
  params,
}: {
  params: { orgSlug: string };
}): Promise<JSX.Element> {
  const supabase = createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const organization = await getOrganizationBySlug(db, params.orgSlug);
  if (!organization) notFound();

  const result = await loadOrganizationOverview(db, user.id, { organizationId: organization.id });
  // A non-admin gets the same 404 as an unknown slug, so slugs can't be probed.
  if (!result.ok) {
    if (result.code === 'not_found' || result.code === 'forbidden') notFound();
    throw new Error(result.error);
  }

  return <OrganizationOverviewClient overview={result.data} />;
}
