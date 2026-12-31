import type { JSX } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { getLeagueTeams } from '@baseball/database';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAdminLeague } from '@/lib/league-admin/resolve-admin-league';
import { listLeagueGames, listLeagueGameSeasons } from '@/lib/services/league-games/league-games';
import { listPlayingFields } from '@/lib/services/playing-fields/playing-fields';
import { listUnmatchedPlaceholders } from '@/lib/services/league-games/placeholders';
import { LeagueGamesClient } from './LeagueGamesClient';
import { chooseGamesSeason } from './season-choice';

export const metadata: Metadata = { title: 'League Games' };

export default async function LeagueGamesPage({
  searchParams,
}: {
  searchParams: { leagueId?: string; season?: string };
}): Promise<JSX.Element | null> {
  const supabase = createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const league = await resolveAdminLeague(supabase, db, user.id, searchParams.leagueId);
  if (!league) redirect('/dashboard');

  const { data: settings, error: settingsError } = await db
    .from('leagues')
    .select('schedules_games')
    .eq('id', league.id)
    .maybeSingle();

  if (settingsError) {
    console.error(`[league-games] league settings read failed league=${league.id}`, settingsError);
    return <LoadError leagueName={league.name} />;
  }
  if (settings?.schedules_games !== true) {
    return (
      <div className="max-w-3xl mx-auto space-y-2">
        <h1 className="text-xl font-semibold text-gray-900">League games</h1>
        <p className="text-sm text-gray-500">
          {league.name} does not schedule its own games. Turn on league scheduling in{' '}
          <Link href={`/league/admin?leagueId=${encodeURIComponent(league.id)}`} className="text-brand-700 hover:underline">League Admin</Link> to use this page.
        </p>
      </div>
    );
  }

  const [seasonsResult, unmatched, members, fieldsResult] = await Promise.all([
    listLeagueGameSeasons(db, user.id, { leagueId: league.id }),
    listUnmatchedPlaceholders(db, user.id, { leagueId: league.id }),
    getLeagueTeams(db, league.id),
    listPlayingFields(db, user.id, { leagueId: league.id }),
  ]);
  if (!seasonsResult.ok) {
    if (seasonsResult.code === 'failed') return <LoadError leagueName={league.name} />;
    redirect('/dashboard');
  }
  // Without the fields the add and edit forms could not offer any: an error, not an empty list.
  if (!fieldsResult.ok) {
    if (fieldsResult.code === 'failed') return <LoadError leagueName={league.name} />;
    redirect('/dashboard');
  }

  const { seasons, currentSeason } = seasonsResult.data;
  const requestedSeason = searchParams.season?.trim() || null;
  const season = chooseGamesSeason(requestedSeason, currentSeason, seasons);
  const seasonOptions = season && !seasons.includes(season) ? [season, ...seasons] : seasons;

  const games = season ? await listLeagueGames(db, user.id, { leagueId: league.id, season }) : null;
  if (games && !games.ok) {
    if (games.code === 'failed') return <LoadError leagueName={league.name} />;
    redirect('/dashboard');
  }

  const teams = members
    .filter((member) => member.team_id !== null && member.teams?.name)
    .map((member) => ({ id: member.team_id as string, name: member.teams?.name as string }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">League games</h1>
        <p className="text-sm text-gray-500">
          {league.name}
          {season ? `, ${season}` : ''}
        </p>
      </div>
      <LeagueGamesClient
        key={league.id}
        leagueId={league.id}
        season={season}
        seasons={seasonOptions}
        fields={fieldsResult.data.fields.map((field) => ({
          id: field.id,
          name: field.displayName,
        }))}
        isLeagueAdmin={league.isLeagueAdmin}
        teams={teams}
        games={games?.ok ? games.data.games : []}
        unmatchedCount={unmatched.ok ? unmatched.data.placeholders.length : 0}
      />
    </div>
  );
}

/** A failed read (not a refusal): say so on the page instead of leaving it. */
function LoadError({ leagueName }: { leagueName: string }): JSX.Element {
  return (
    <div className="max-w-3xl mx-auto space-y-2">
      <h1 className="text-xl font-semibold text-gray-900">League games</h1>
      <p className="text-sm text-gray-500">{leagueName}</p>
      <p role="alert" className="text-sm text-red-600">
        The league&apos;s games could not be loaded. Reload the page to try again.
      </p>
    </div>
  );
}
