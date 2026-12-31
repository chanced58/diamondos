import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAdminLeague } from '@/lib/league-admin/resolve-admin-league';
import { loadScheduleDraft } from '@/lib/services/league-schedule/schedule-drafts';
import { DiscardDraftButton } from './DiscardDraftButton';
import { ScheduleBuilderClient } from './ScheduleBuilderClient';

export const metadata: Metadata = { title: 'Schedule' };

export default async function LeagueSchedulePage({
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
  const league = await resolveAdminLeague(supabase, db, user.id, searchParams.leagueId);
  if (!league) redirect('/dashboard');

  const { data: settings, error: settingsError } = await db
    .from('leagues')
    .select('schedules_games, current_season')
    .eq('id', league.id)
    .maybeSingle();

  if (settingsError) {
    console.error(
      `[league-schedule] league settings read failed league=${league.id}`,
      settingsError,
    );
    return (
      <div className="max-w-3xl mx-auto space-y-2">
        <h1 className="text-xl font-semibold text-gray-900">Schedule</h1>
        <p className="text-sm text-gray-500">{league.name}</p>
        <p role="alert" className="text-sm text-red-600">
          The league&apos;s settings could not be loaded. Reload the page to try again.
        </p>
      </div>
    );
  }
  if (settings?.schedules_games !== true) {
    return (
      <div className="max-w-3xl mx-auto space-y-2">
        <h1 className="text-xl font-semibold text-gray-900">Schedule</h1>
        <p className="text-sm text-gray-500">
          {league.name} does not schedule its own games. Turn on league scheduling in{' '}
          <Link
            href={`/league/admin?leagueId=${encodeURIComponent(league.id)}`}
            className="text-brand-700 hover:underline"
          >
            League Admin
          </Link>{' '}
          to use this page.
        </p>
      </div>
    );
  }

  const result = await loadScheduleDraft(db, user.id, { leagueId: league.id });
  if (!result.ok) {
    if (result.code !== 'failed') redirect('/dashboard');
    // A failed read (not a refusal), such as a draft whose stored settings no longer load:
    // say so, and let an admin discard the draft to start again.
    return (
      <div className="max-w-3xl mx-auto space-y-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Schedule</h1>
          <p className="text-sm text-gray-500">{league.name}</p>
        </div>
        <p role="alert" className="text-sm text-red-600">
          The schedule draft could not be loaded. Reload the page to try again.
        </p>
        {league.isLeagueAdmin ? (
          <>
            <p className="text-sm text-gray-600">
              If it keeps failing, discard the draft and build a new one.
            </p>
            <DiscardDraftButton leagueId={league.id} />
          </>
        ) : null}
      </div>
    );
  }

  const currentSeason = (settings.current_season as string | null | undefined)?.trim() ?? '';

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <ScheduleBuilderClient
        key={league.id}
        leagueId={league.id}
        leagueName={league.name}
        isLeagueAdmin={league.isLeagueAdmin}
        currentSeason={currentSeason}
        view={result.data}
      />
    </div>
  );
}
