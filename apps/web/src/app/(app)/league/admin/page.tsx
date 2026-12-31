import Link from 'next/link';
import type { JSX } from 'react';
import { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/stateless-client';
import { createServerClient } from '@/lib/supabase/server';
import { resolveAdminLeague } from '@/lib/league-admin/resolve-admin-league';
import { getLeagueTeamsAll, getLeagueDivisions, getLeagueStaff } from '@baseball/database';
import { pitchRuleOptionLabel } from '@baseball/shared';
import { canChangeLeagueScheduling } from '@/lib/services/league-admin/scheduling-control';
import { LeagueAdminClient } from './LeagueAdminClient';
import { HomePageSettingsForm } from './HomePageSettingsForm';
import { LeagueSeasonCard } from './LeagueSeasonCard';

export const metadata: Metadata = { title: 'League Admin' };

export default async function LeagueAdminPage({
  searchParams,
}: {
  searchParams: { leagueId?: string };
}): Promise<JSX.Element | null> {
  const supabase = createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const resolved = await resolveAdminLeague(supabase, db, user.id, searchParams.leagueId);
  if (!resolved) redirect('/dashboard');
  const league = resolved.seat;

  // Guard: redirect to setup wizard if league setup is not complete
  if (!league.setup_completed_at) redirect(`/league/setup?leagueId=${encodeURIComponent(league.id)}`);

  const [teams, divisions, staff] = await Promise.all([
    getLeagueTeamsAll(db, league.id),
    getLeagueDivisions(db, league.id),
    getLeagueStaff(db, league.id),
  ]);

  // Fetch all opponent teams on the platform so any can be added to the league
  const { data: availableOpponentTeams } = await db
    .from('opponent_teams')
    .select('id, name, city')
    .order('name');

  // Fetch the league's scoring settings JSON (validated/merged client-side).
  // We must distinguish "row exists with empty object" (which is the v1 default
  // for any league that hasn't opened the Settings panel yet) from "the query
  // failed". The latter is fatal — we throw rather than render the form seeded
  // with defaults, because the user might then click Save and overwrite real
  // league settings with the platform defaults.
  const { data: scoringRow, error: scoringErr } = await db
    .from('leagues')
    .select('scoring_settings, slug, visibility, home_theme, leader_config, schedules_games, current_season, players_may_be_minors')
    .eq('id', league.id)
    .maybeSingle();
  if (scoringErr) {
    console.error(
      `[league-admin] failed to load scoring_settings for league=${league.id}: ${scoringErr.message}`,
    );
    throw new Error('Failed to load league settings. Refresh to try again.');
  }
  const scoringSettings = scoringRow?.scoring_settings ?? {};

  // System pitch-count rule presets (NFHS / Little League / NCAA). League
  // admins can pick one as the default for new seasons in this league.
  const { data: systemPitchRules, error: pitchRulesErr } = await db
    .from('pitch_compliance_rules')
    .select('id, rule_name, age_min, age_max')
    .is('team_id', null)
    .eq('is_active', true)
    .order('rule_name');
  if (pitchRulesErr) {
    console.error(
      `[league-admin] failed to load pitch_compliance_rules for league=${league.id}: ${pitchRulesErr.message}`,
    );
  }
  const pitchRuleOptions = (systemPitchRules ?? []).map((r) => ({ id: r.id, label: pitchRuleOptionLabel(r) }));

  // A failed check leaves the switch locked; the service refuses the write anyway.
  const schedulingControl = await canChangeLeagueScheduling(db, user.id, league.id);
  const canChangeScheduling = schedulingControl.ok && schedulingControl.data;

  return (
    <div className="p-8 max-w-4xl">
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Manage League</h1>
      <p className="text-gray-500 mb-6">{league.name}</p>

      <LeagueAdminClient
        key={league.id}
        leagueId={league.id}
        leagueName={league.name}
        leagueDescription={league.description}
        teams={teams.map((t) => ({
          id: t.id,
          teamId: t.team_id ?? t.opponent_team_id ?? '',
          teamName: t.teams?.name ?? t.opponent_teams?.name ?? 'Unknown',
          organization: t.teams?.organization ?? null,
          divisionId: t.division_id,
          isOpponentTeam: t.opponent_team_id !== null,
          isActive: t.is_active,
        }))}
        divisions={divisions}
        staff={staff.map((s) => {
          const profile = Array.isArray(s.user_profiles) ? s.user_profiles[0] : s.user_profiles;
          return {
            id: s.id,
            userId: s.user_id,
            role: s.role,
            orgGranted: s.org_granted === true,
            name: profile
              ? `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim() || profile.email || 'Unknown'
              : 'Unknown',
          };
        })}
        isAdmin={resolved.isLeagueAdmin}
        scoringSettings={scoringSettings}
        schedulesGames={scoringRow?.schedules_games ?? false}
        canChangeScheduling={canChangeScheduling}
        playersMayBeMinors={scoringRow?.players_may_be_minors ?? true}
        pitchRuleOptions={pitchRuleOptions}
        availableOpponentTeams={(availableOpponentTeams ?? []).map((t) => ({
          id: t.id,
          name: t.name,
          city: t.city,
        }))}
      />

      <div className="mt-10">
        <LeagueSeasonCard
          key={league.id}
          leagueId={league.id}
          currentSeason={(scoringRow?.current_season as string | null | undefined)?.trim() || null}
          canEdit={resolved.isLeagueAdmin}
        />
      </div>

      <section className="mt-10 border-t slate-divider pt-8">
        <h2 className="text-xl font-bold text-gray-900">Home Page</h2>
        {resolved.isLeagueAdmin ? (
          <p className="mb-4 text-sm">
            <Link
              href={`/league/admin/announcements?leagueId=${encodeURIComponent(league.id)}`}
              className="font-semibold text-brand-700 hover:underline"
            >
              Announcements &amp; sponsors →
            </Link>
            <span className="mx-2 text-gray-400">·</span>
            <Link
              href={`/league/admin/awards?leagueId=${encodeURIComponent(league.id)}`}
              className="font-semibold text-brand-700 hover:underline"
            >
              Awards →
            </Link>
          </p>
        ) : null}
        {scoringRow?.slug ? (
          <p className="mb-4 text-sm slate-fg-muted">
            Public address:{' '}
            <a className="underline" href={`/l/${scoringRow.slug}`}>
              /l/{scoringRow.slug}
            </a>
          </p>
        ) : null}
        <HomePageSettingsForm
          key={league.id}
          leagueId={league.id}
          canEdit={resolved.isLeagueAdmin}
          initialVisibility={(scoringRow?.visibility ?? 'public') as 'public' | 'signed_in'}
          initialSlug={scoringRow?.slug ?? ''}
          initialTheme={scoringRow?.home_theme}
          initialLeaderConfig={scoringRow?.leader_config}
        />
      </section>
    </div>
  );
}
