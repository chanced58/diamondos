import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { getActiveTeam } from '@/lib/active-team';
import { getActiveLeague } from '@/lib/active-league';
import { Feature, type StatTier } from '@baseball/shared';
import { getTeamFeatures } from '@/lib/features/effective-features';
import { loadLeaguePlayerStats } from '@/lib/stats/league-stats';
import { PitchingStatsTable } from '../PitchingStatsTable';
import { BattingStatsTable } from '../BattingStatsTable';
import { TierToggle } from '../TierToggle';

export const metadata: Metadata = { title: 'League Stats' };

export default async function LeagueStatsPage({
  searchParams,
}: {
  searchParams: { tab?: string; tier?: string };
}): Promise<JSX.Element | null> {
  const VALID_TABS = ['pitching', 'hitting'] as const;
  const tab = VALID_TABS.includes(searchParams.tab as typeof VALID_TABS[number])
    ? (searchParams.tab as typeof VALID_TABS[number])
    : 'hitting';

  const VALID_TIERS: StatTier[] = ['youth', 'high_school', 'college'];
  const tier: StatTier = VALID_TIERS.includes(searchParams.tier as StatTier)
    ? (searchParams.tier as StatTier)
    : 'high_school';

  const auth = createServerClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) redirect('/login');

  const activeTeam = await getActiveTeam(auth, user.id);
  if (!activeTeam) redirect('/dashboard');

  const [league, teamFeatures] = await Promise.all([getActiveLeague(activeTeam.id), getTeamFeatures(activeTeam.id)]);
  // In a league, on a plan with league-wide stats, as the Stats page's link.
  if (!league || !teamFeatures.has(Feature.LEAGUE_WIDE_STATS)) redirect('/compliance');

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const {
    teamCount,
    gameCount,
    pitching: allPitchingStats,
    batting: allBattingStats,
    statInnings,
  } = await loadLeaguePlayerStats(db, league.id);
  if (teamCount === 0) {
    return (
      <div className="p-8">
        <h1 className="text-2xl font-bold text-gray-900">{league.name} Stats</h1>
        <p className="text-gray-500 mt-2">No teams in this league yet.</p>
      </div>
    );
  }

  return (
    <div className="p-8">
      <div className="mb-6">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold text-gray-900">{league.name} Stats</h1>
          <Link
            href="/compliance"
            className="text-xs font-medium text-gray-600 bg-gray-100 border border-gray-200 px-3 py-1.5 rounded-lg hover:bg-gray-200 transition-colors"
          >
            Team Stats
          </Link>
          <Link
            href={`/compliance/league/teams?tier=${tier}`}
            className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg hover:bg-amber-100 transition-colors"
          >
            Team Comparison
          </Link>
        </div>
        <div className="flex items-center gap-3 mt-2">
          <p className="text-gray-500 text-sm">
            {teamCount} {teamCount === 1 ? 'team' : 'teams'} · {gameCount} {gameCount === 1 ? 'game' : 'games'}
          </p>
          <TierToggle currentTier={tier} baseUrl="/compliance/league" />
        </div>
      </div>

      {/* Tab strip */}
      <div className="flex gap-1 mb-6 bg-gray-100 rounded-lg p-1 w-fit">
        <Link
          href={`/compliance/league?tab=pitching&tier=${tier}`}
          className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
            tab === 'pitching'
              ? 'bg-white text-gray-900 shadow-sm'
              : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          Pitching
        </Link>
        <Link
          href={`/compliance/league?tab=hitting&tier=${tier}`}
          className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
            tab === 'hitting'
              ? 'bg-white text-gray-900 shadow-sm'
              : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          Hitting
        </Link>
      </div>

      {tab === 'pitching' && (
        allPitchingStats.length === 0 ? (
          <div className="bg-white border border-gray-200 rounded-xl px-5 py-12 text-center">
            <p className="text-gray-500 text-sm">No pitching data across league teams yet.</p>
          </div>
        ) : (
          <PitchingStatsTable
            stats={allPitchingStats}
            // Empty complianceMap is intentional — compliance rules are team-specific
            // and cannot be meaningfully aggregated across teams with different tiers/rules
            complianceMap={{}}
            now={new Date().toISOString()}
            tier={tier}
            statInnings={statInnings}
          />
        )
      )}

      {tab === 'hitting' && (
        allBattingStats.length === 0 ? (
          <div className="bg-white border border-gray-200 rounded-xl px-5 py-12 text-center">
            <p className="text-gray-500 text-sm">No hitting data across league teams yet.</p>
          </div>
        ) : (
          <BattingStatsTable stats={allBattingStats} tier={tier} />
        )
      )}
    </div>
  );
}
