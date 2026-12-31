import type { JSX } from 'react';
import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { authorizePlatformAdmin } from '@/lib/services/organizations/authorize';
import {
  listImportLeagues,
  loadImportPortal,
  type ImportPortalData,
} from '@/lib/services/historical-import/historical-import';
import { ImportWizardClient } from '../../league/admin/import/ImportWizardClient';

export const metadata: Metadata = { title: 'Import Data — Platform Admin' };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The platform admin's import portal: the wizard's first step asks which
 * league (any league that finished setup) and which season the history is
 * for; choosing a league reopens this page with ?leagueId=.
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

  const leagues = await listImportLeagues(db, user.id);
  if (!leagues.ok) throw new Error('Unable to load leagues. Please try again.');

  // Only a well-formed id is looked up; anything else leaves the league unchosen.
  const requested = searchParams.leagueId;
  let portal: ImportPortalData | null = null;
  let leagueError: string | null = null;
  if (requested) {
    const result = UUID_PATTERN.test(requested) ? await loadImportPortal(db, user.id, requested) : null;
    if (result?.ok) portal = result.data;
    else if (result && result.code === 'failed') throw new Error('Unable to load the import page. Please try again.');
    else leagueError = "That league wasn't found. Choose one below.";
  }

  return (
    <ImportWizardClient
      key={portal?.league.id ?? 'no-league'}
      leagueId={portal?.league.id ?? null}
      leagueName={portal?.league.name ?? null}
      leagues={leagues.data}
      basePath="/admin/imports"
      leagueError={leagueError}
      teams={portal?.teams ?? []}
      historicalTeams={portal?.historicalTeams ?? []}
      batches={portal?.batches ?? []}
      setupComplete={portal?.league.setupComplete ?? false}
      backHref="/admin"
      backLabel="Admin"
    />
  );
}
