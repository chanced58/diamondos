import type { JSX } from 'react';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { getOrganizationBySlug } from '@baseball/database';
import { createServerClient } from '@/lib/supabase/server';
import { isBillingPageOpen } from '@/lib/billing/billing-gate';
import { listPlayingFields } from '@/lib/services/playing-fields/playing-fields';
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

  // Fields are shared across the organization, so any of its leagues lists them all.
  const fieldsLeagueId = result.data.leagues[0]?.id ?? null;
  const fields = fieldsLeagueId
    ? await listPlayingFields(db, user.id, { leagueId: fieldsLeagueId, includeInactive: true })
    : null;
  if (fields && !fields.ok) throw new Error(fields.error);

  return (
    <OrganizationOverviewClient
      overview={result.data}
      fieldsLeagueId={fieldsLeagueId}
      fields={fields?.ok ? fields.data.fields : []}
      showBilling={isBillingPageOpen()}
    />
  );
}
