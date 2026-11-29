import type { JSX } from 'react';
import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAdminLeague } from '@/lib/league-admin/resolve-admin-league';
import {
  getLeagueTeamsAll,
  getImportBatches,
} from '@baseball/database';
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

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Import is admin-only: without a ?leagueId= it prefers a league the user
  // admins; a league manager of the resolved league goes back.
  const league = await resolveAdminLeague(supabase, db, user.id, searchParams.leagueId, {
    preferAdmin: true,
  });
  if (!league || !league.isLeagueAdmin) redirect('/dashboard');
  const leagueId = league.id;

  const [teams, batches] = await Promise.all([
    getLeagueTeamsAll(db, leagueId),
    getImportBatches(db, leagueId),
  ]);

  // League-owned opponent teams (existing, incl. historical) for subject-team choice.
  const { data: opponentTeams, error: opponentError } = await db
    .from('opponent_teams')
    .select('id, name, is_historical')
    .eq('league_id', leagueId)
    .order('name');
  if (opponentError) {
    console.error('Failed to load league opponent teams for import', { leagueId, error: opponentError });
    throw new Error('Unable to load league teams. Please try again.');
  }

  const platformTeams = (teams ?? [])
    .filter((m) => m.teams)
    .map((m) => ({ id: m.teams!.id, name: m.teams!.name }));

  return (
    <ImportWizardClient
      key={leagueId}
      leagueId={leagueId}
      teams={platformTeams}
      opponentTeams={(opponentTeams ?? []) as { id: string; name: string; is_historical: boolean }[]}
      batches={batches}
    />
  );
}
