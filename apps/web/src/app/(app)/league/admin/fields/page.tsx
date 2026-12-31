import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAdminLeague } from '@/lib/league-admin/resolve-admin-league';
import { listPlayingFields } from '@/lib/services/playing-fields/playing-fields';
import { FieldsClient } from './FieldsClient';

export const metadata: Metadata = { title: 'Fields' };

export default async function LeagueFieldsPage({
  searchParams,
}: {
  searchParams: { leagueId?: string };
}): Promise<JSX.Element | null> {
  const supabase = createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const league = await resolveAdminLeague(supabase, db, user.id, searchParams.leagueId);
  if (!league) redirect('/dashboard');

  const { data: settings, error: settingsError } = await db
    .from('leagues')
    .select('schedules_games, organizations(name)')
    .eq('id', league.id)
    .maybeSingle();

  if (settingsError) {
    console.error(`[league-fields] league settings read failed league=${league.id}`, settingsError);
    return <LoadError leagueName={league.name} />;
  }
  if (settings?.schedules_games !== true) {
    return (
      <div className="max-w-3xl mx-auto space-y-2">
        <h1 className="text-xl font-semibold text-gray-900">Fields</h1>
        <p className="text-sm text-gray-500">
          {league.name} does not schedule its own games. Turn on league scheduling in{' '}
          <Link href={`/league/admin?leagueId=${encodeURIComponent(league.id)}`} className="text-brand-700 hover:underline">League Admin</Link> to use this page.
        </p>
      </div>
    );
  }

  const result = await listPlayingFields(db, user.id, { leagueId: league.id, includeInactive: true });
  if (!result.ok) {
    if (result.code !== 'failed') redirect('/dashboard');
    return <LoadError leagueName={league.name} />;
  }

  const organization = settings?.organizations as { name: string } | { name: string }[] | null | undefined;
  const organizationName = (Array.isArray(organization) ? organization[0]?.name : organization?.name) ?? null;

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Fields</h1>
        <p className="text-sm text-gray-500">
          {result.data.sharedWithOrganization && organizationName
            ? `Shared with every league in ${organizationName}`
            : league.name}
        </p>
      </div>
      <FieldsClient
        key={league.id}
        leagueId={league.id}
        isLeagueAdmin={league.isLeagueAdmin}
        fields={result.data.fields}
      />
    </div>
  );
}

/** A failed read (not a refusal): say so on the page instead of leaving it. */
function LoadError({ leagueName }: { leagueName: string }): JSX.Element {
  return (
    <div className="max-w-3xl mx-auto space-y-2">
      <h1 className="text-xl font-semibold text-gray-900">Fields</h1>
      <p className="text-sm text-gray-500">{leagueName}</p>
      <p role="alert" className="text-sm text-red-600">
        The fields could not be loaded. Reload the page to try again.
      </p>
    </div>
  );
}
