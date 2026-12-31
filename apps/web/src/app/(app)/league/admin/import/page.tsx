import type { JSX } from 'react';
import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAdminLeague } from '@/lib/league-admin/resolve-admin-league';
import { listImportLeagues, loadImportPortal } from '@/lib/services/historical-import/historical-import';
import { ImportWizardClient } from './ImportWizardClient';

export const metadata: Metadata = { title: 'Import Historical Data' };

export default async function LeagueImportPage({
  searchParams,
}: {
  searchParams: { leagueId?: string };
}): Promise<JSX.Element | null> {
  const supabase = createServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

  // Import is admin-only: without a ?leagueId= it prefers a league the user
  // admins; a league manager of the resolved league goes back.
  const league = await resolveAdminLeague(supabase, db, user.id, searchParams.leagueId, {
    preferAdmin: true,
  });
  if (!league || !league.isLeagueAdmin) redirect('/dashboard');

  const [portal, leagues] = await Promise.all([
    loadImportPortal(db, user.id, league.id),
    listImportLeagues(db, user.id, { seatsOnly: true }),
  ]);
  if (!portal.ok) {
    if (portal.code === 'failed') throw new Error('Unable to load the import page. Please try again.');
    redirect('/dashboard');
  }
  if (!leagues.ok) throw new Error('Unable to load the import page. Please try again.');

  return (
    <ImportWizardClient
      key={league.id}
      leagueId={league.id}
      leagueName={portal.data.league.name}
      leagues={leagues.data}
      basePath="/league/admin/import"
      teams={portal.data.teams}
      historicalTeams={portal.data.historicalTeams}
      batches={portal.data.batches}
      setupComplete={portal.data.league.setupComplete}
      backHref={`/league/admin?leagueId=${league.id}`}
      backLabel="League admin"
    />
  );
}
