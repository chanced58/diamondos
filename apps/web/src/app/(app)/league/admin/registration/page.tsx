import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAdminLeague } from '@/lib/league-admin/resolve-admin-league';
import { loadLeagueRegistrationAdmin } from '@/lib/services/registration/registration-review';
import {
  loadOrganizationRegistrationAdmin,
  type OrganizationRegistrationAdmin,
} from '@/lib/services/registration/registration-periods';
import { PERIOD_STATUS_LABEL } from '@/lib/registration/registration-labels';
import { RegistrationSetupClient } from '@/app/(app)/organization/[orgSlug]/registration/RegistrationSetupClient';
import { LeagueRegistrationClient } from './LeagueRegistrationClient';

export const metadata: Metadata = { title: 'Registration' };

/**
 * League admin: this league's part of a registration period (ages, fee,
 * payment instructions, capacity) and the review queue. A one-league
 * organization has no organization page to visit, so its period and question
 * editors are here too. Managers see the queue read-only.
 */
export default async function LeagueRegistrationPage({
  searchParams,
}: {
  searchParams: { leagueId?: string; periodId?: string; new?: string };
}): Promise<JSX.Element | null> {
  const supabase = createServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  // An admin-only page: land on a league the user administers, not a manager seat.
  const league = await resolveAdminLeague(supabase, db, user.id, searchParams.leagueId, { preferAdmin: true });
  if (!league) redirect('/dashboard');

  const leagueParam = encodeURIComponent(league.id);
  const adminHref = `/league/admin?leagueId=${leagueParam}`;
  const pageHref = `/league/admin/registration?leagueId=${leagueParam}`;
  const result = await loadLeagueRegistrationAdmin(db, user.id, {
    leagueId: league.id,
    ...(searchParams.periodId ? { periodId: searchParams.periodId } : {}),
  });
  if (!result.ok) {
    if (result.code !== 'failed') redirect(searchParams.periodId ? pageHref : adminHref);
    return (
      <div className="mx-auto max-w-3xl space-y-2">
        <h1 className="text-xl font-semibold text-gray-900">Registration</h1>
        <p className="text-sm text-gray-500">{league.name}</p>
        <p role="alert" className="text-sm text-red-600">
          Registration could not be loaded. Reload the page to try again.
        </p>
      </div>
    );
  }
  const view = result.data;

  // A one-league organization edits its periods here; the loader lets its admins (and platform admins) in.
  let setup: OrganizationRegistrationAdmin | null = null;
  let setupFailed = false;
  if (view.league.automaticOrganization) {
    const setupResult = await loadOrganizationRegistrationAdmin(db, user.id, { organizationId: view.league.organizationId });
    if (setupResult.ok) setup = setupResult.data;
    else setupFailed = setupResult.code === 'failed';
  }
  const creating = setup !== null && (searchParams.new === '1' || setup.periods.length === 0);
  const editingPeriod =
    setup && !creating ? (setup.periods.find((p) => p.id === view.periodId) ?? setup.periods[0] ?? null) : null;
  const publicHref = view.league.automaticOrganization && league.seat.slug ? `/l/${encodeURIComponent(league.seat.slug)}/register` : null;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <Link href={adminHref} className="text-sm text-brand-700 hover:underline">
          ← League Admin
        </Link>
        <h1 className="mt-1 text-xl font-semibold text-gray-900">Registration</h1>
        <p className="text-sm text-gray-500">{league.name}</p>
        {publicHref ? (
          <p className="text-sm text-gray-600">
            Families register at{' '}
            <a href={publicHref} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline">
              {publicHref}
            </a>{' '}
            while a published period is open.
          </p>
        ) : null}
      </div>

      {view.periods.length > 0 || setup ? (
        <div className="flex flex-wrap items-end gap-3">
          {view.periods.length > 0 ? (
            <form method="get" action="/league/admin/registration" className="flex items-end gap-2">
              <input type="hidden" name="leagueId" value={league.id} />
              <label className="flex flex-col text-xs font-medium text-gray-600">
                Registration period
                <select
                  name="periodId"
                  defaultValue={creating ? undefined : (view.periodId ?? undefined)}
                  className="mt-1 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900"
                >
                  {view.periods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.seasonName} · {PERIOD_STATUS_LABEL[p.status as keyof typeof PERIOD_STATUS_LABEL] ?? p.status}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Show
              </button>
            </form>
          ) : null}
          {setup ? (
            <Link href={`${pageHref}&new=1`} className="pb-1.5 text-sm font-medium text-brand-700 hover:underline">
              + New period
            </Link>
          ) : null}
        </div>
      ) : (
        <p className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-gray-600">
          No registration period includes this league yet. The organization&apos;s admins open one on the
          organization&apos;s Registration page.
        </p>
      )}

      {setupFailed ? (
        <p role="alert" className="text-sm text-red-600">
          The registration period settings could not be loaded. Reload the page to try again.
        </p>
      ) : null}
      {setup ? (
        <RegistrationSetupClient
          organizationId={setup.organization.id}
          leagues={setup.leagues}
          period={editingPeriod}
          customFormAllowed={setup.customFormAllowed}
          periodHrefPrefix={`${pageHref}&periodId=`}
        />
      ) : null}

      {creating ? null : (
        <LeagueRegistrationClient
          key={`${league.id}:${view.periodId ?? ''}`}
          view={view}
          showQuestions={!setup?.customFormAllowed}
        />
      )}
    </div>
  );
}
