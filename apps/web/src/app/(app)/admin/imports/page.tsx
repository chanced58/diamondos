import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@/lib/supabase/server';
import { authorizePlatformAdmin } from '@/lib/services/organizations/authorize';
import { listImportLeagues, loadImportPortal } from '@/lib/services/historical-import/historical-import';
import { ImportWizardClient } from '../../league/admin/import/ImportWizardClient';

export const metadata: Metadata = { title: 'Import Data — Platform Admin' };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The platform admin's import portal: pick any league, then import its history
 * through the same wizard league admins use on /league/admin/import.
 */
export default async function PlatformImportPage({
  searchParams,
}: {
  searchParams: { leagueId?: string };
}): Promise<JSX.Element | null> {
  const auth = createServerClient();
  const {
    data: { user },
  } = await auth.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const admin = await authorizePlatformAdmin(db, user.id);
  if (!admin.ok) {
    if (admin.code === 'failed') throw new Error('Unable to load the import page. Please try again.');
    redirect('/admin');
  }

  // Only a well-formed id is looked up; anything else falls back to the picker.
  const requestedLeagueId = searchParams.leagueId;
  const leagueId = requestedLeagueId && UUID_PATTERN.test(requestedLeagueId) ? requestedLeagueId : undefined;
  if (leagueId) {
    const portal = await loadImportPortal(db, user.id, leagueId);
    if (portal.ok) {
      return (
        <ImportWizardClient
          key={leagueId}
          leagueId={leagueId}
          leagueName={portal.data.league.name}
          teams={portal.data.teams}
          historicalTeams={portal.data.historicalTeams}
          batches={portal.data.batches}
          setupComplete={portal.data.league.setupComplete}
          backHref="/admin/imports"
          backLabel="Choose another league"
        />
      );
    }
    if (portal.code === 'failed') throw new Error('Unable to load the import page. Please try again.');
  }

  const leagues = await listImportLeagues(db);
  if (!leagues.ok) throw new Error('Unable to load leagues. Please try again.');

  return (
    <div className="p-8 max-w-3xl">
      <Link href="/admin" className="text-sm text-brand-700 hover:underline">
        &larr; Admin
      </Link>
      <h1 className="text-2xl font-bold text-gray-900 mt-3 mb-1">Import data</h1>
      <p className="text-gray-500 mb-6">
        Bring a league&apos;s past seasons over from another platform. History goes only into a league that has
        finished setup: create the league and complete its setup first, then pick it here.
      </p>
      {requestedLeagueId && (
        <p role="alert" className="mb-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
          That league wasn&apos;t found.
        </p>
      )}
      {leagues.data.length === 0 ? (
        <p className="text-sm text-gray-400">
          No leagues yet. <Link href="/admin/leagues/create" className="text-brand-700 hover:underline">Create one</Link>.
        </p>
      ) : (
        <ul className="bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
          {leagues.data.map((league) => (
            <li key={league.id}>
              {league.setupComplete ? (
                <Link
                  href={`/admin/imports?leagueId=${league.id}`}
                  className="flex items-center justify-between px-5 py-3 hover:bg-gray-50"
                >
                  <span className="font-medium text-gray-900">{league.name}</span>
                  <span className="text-xs text-gray-400">Import &rarr;</span>
                </Link>
              ) : (
                <div className="flex items-center justify-between px-5 py-3">
                  <span className="font-medium text-gray-500">{league.name}</span>
                  <span className="text-xs text-gray-400">Not set up yet</span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
