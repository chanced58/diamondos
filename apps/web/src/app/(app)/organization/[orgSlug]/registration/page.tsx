import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { getOrganizationBySlug } from '@baseball/database';
import { createServerClient } from '@/lib/supabase/server';
import { loadOrganizationRegistrationAdmin } from '@/lib/services/registration/registration-periods';
import { PERIOD_STATUS_LABEL } from '@/lib/registration/registration-labels';
import { RegistrationSetupClient } from './RegistrationSetupClient';

export const metadata: Metadata = { title: 'Registration' };

const NEW_PERIOD = 'new';

/**
 * Organization admin: the registration periods, each with its leagues, waiver
 * and (on a paid plan) questions. A one-league organization has no page of its
 * own, so it goes to its league's Registration page, which shows the same.
 */
export default async function OrganizationRegistrationPage({
  params,
  searchParams,
}: {
  params: { orgSlug: string };
  searchParams: { period?: string };
}): Promise<JSX.Element> {
  const supabase = createServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const organization = await getOrganizationBySlug(db, params.orgSlug);
  if (!organization) notFound();

  const result = await loadOrganizationRegistrationAdmin(db, user.id, { organizationId: organization.id });
  // A non-admin gets the same 404 as an unknown slug, so slugs can't be probed.
  if (!result.ok) {
    if (result.code === 'not_found' || result.code === 'forbidden') notFound();
    throw new Error(result.error);
  }
  const view = result.data;
  const overviewHref = `/organization/${encodeURIComponent(params.orgSlug)}`;
  if (view.organization.autoCreated) {
    const league = view.leagues[0];
    redirect(league ? `/league/admin/registration?leagueId=${encodeURIComponent(league.id)}` : overviewHref);
  }

  const pageHref = `${overviewHref}/registration`;
  const creating = searchParams.period === NEW_PERIOD || view.periods.length === 0;
  const period = creating ? null : (view.periods.find((p) => p.id === searchParams.period) ?? view.periods[0]);
  const publicHref = `/o/${encodeURIComponent(view.organization.slug)}/register`;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <Link href={overviewHref} className="text-sm text-brand-700 hover:underline">
          ← {view.organization.name}
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-gray-900">Registration</h1>
        <p className="text-sm text-gray-600">
          Families register at{' '}
          <a href={publicHref} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline">
            {publicHref}
          </a>{' '}
          while a published period is open. Each league reviews its own registrations on League Admin → Registration.
        </p>
      </div>

      <nav aria-label="Registration periods" className="flex flex-wrap gap-2">
        {view.periods.map((p) => (
          <Link
            key={p.id}
            href={`${pageHref}?period=${encodeURIComponent(p.id)}`}
            aria-current={p.id === period?.id ? 'page' : undefined}
            className={`rounded-lg border px-3 py-1.5 text-sm ${
              p.id === period?.id ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-gray-300 text-gray-700 hover:bg-gray-50'
            }`}
          >
            {p.seasonName} · {PERIOD_STATUS_LABEL[p.status]}
          </Link>
        ))}
        <Link
          href={`${pageHref}?period=${NEW_PERIOD}`}
          aria-current={creating ? 'page' : undefined}
          className={`rounded-lg border px-3 py-1.5 text-sm ${
            creating ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-gray-300 text-gray-700 hover:bg-gray-50'
          }`}
        >
          + New period
        </Link>
      </nav>

      <RegistrationSetupClient
        organizationId={view.organization.id}
        leagues={view.leagues}
        period={period}
        customFormAllowed={view.customFormAllowed}
        periodHrefPrefix={`${pageHref}?period=`}
      />
    </div>
  );
}
