import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAdminLeague } from '@/lib/league-admin/resolve-admin-league';
import { loadScheduleDraft } from '@/lib/services/league-schedule/schedule-drafts';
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

  const { data: settings } = await db
    .from('leagues')
    .select('schedules_games, current_season')
    .eq('id', league.id)
    .maybeSingle();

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
  if (!result.ok) redirect('/dashboard');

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
