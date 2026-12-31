import type { JSX } from 'react';
import { planName } from '@baseball/shared';
import { Metadata } from 'next';
import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getLeagueDivisions, getLeagueStaff, getLeagueTeamsAll } from '@baseball/database';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { loadLeagueInOrganization } from '@/lib/services/platform-admin/platform-admin-tree';
import { LeagueAdminClient } from '@/app/(app)/league/admin/LeagueAdminClient';
import { LeagueSeasonCard } from '@/app/(app)/league/admin/LeagueSeasonCard';
import { LeaguePromotionsManager } from '@/app/(app)/league/admin/announcements/LeaguePromotionsManager';
import { listLeaguePromotions } from '@/lib/services/league-admin/league-promotions';
import { LeagueAwardsManager } from '@/app/(app)/league/admin/awards/LeagueAwardsManager';
import { loadLeagueAwardsAdmin } from '@/lib/services/league-admin/league-awards';
import { leagueHref, organizationHref, pageData, platformAdminSession, readCrumbNames } from '@/app/(app)/admin/platform-admin-page';
import { LeagueAdmins, type LeagueAdminLine } from './league-admins';
import { PlanControl } from '../../plan-control';

export const metadata: Metadata = { title: 'Manage League — Platform Admin' };

const TH = 'px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide';

export default async function PlatformAdminLeaguePage({
  params,
}: {
  params: { organizationId: string; leagueId: string };
}): Promise<JSX.Element> {
  const { organizationId, leagueId } = params;
  const { db, userId } = await platformAdminSession();
  const { league, teams: leagueTeams, plan } = pageData(
    await loadLeagueInOrganization(db, userId, organizationId, leagueId),
    'the league',
  );

  const [{ organizationName }, details, members, divisions, staff, allTeamsResult, allOpponentTeamsResult, promotions, awards] = await Promise.all([
    readCrumbNames(db, organizationId),
    db.from('leagues').select('description, state_code, current_season, players_may_be_minors').eq('id', leagueId).maybeSingle(),
    getLeagueTeamsAll(db, leagueId),
    getLeagueDivisions(db, leagueId),
    getLeagueStaff(db, leagueId),
    db.from('teams').select('id, name, organization').order('name'),
    db.from('opponent_teams').select('id, name, city').order('name'),
    listLeaguePromotions(db, userId, { leagueId }),
    loadLeagueAwardsAdmin(db, userId, { leagueId }),
  ]);
  if (details.error) {
    console.error(`[platform-admin] league details read failed league=${leagueId}:`, details.error);
    throw new Error('Could not load the league.');
  }
  const { description, state_code: stateCode } = (details.data ?? {}) as {
    description?: string | null;
    state_code?: string | null;
  };

  const staffLines = staff.map((seat) => {
    // Supabase may return joined relations as an object or array depending
    // on the relationship cardinality; normalize to a single profile.
    const profile = Array.isArray(seat.user_profiles) ? seat.user_profiles[0] : seat.user_profiles;
    return {
      id: seat.id,
      userId: seat.user_id,
      role: seat.role,
      orgGranted: seat.org_granted === true,
      name: profile
        ? `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim() || profile.email || 'Unknown'
        : 'Unknown',
    };
  });
  const leagueAdmins = await readLeagueAdmins(
    db,
    leagueId,
    staffLines.filter((seat) => seat.role === 'league_admin'),
  );

  const availableTeams = ((allTeamsResult.data ?? []) as Array<{ id: string; name: string; organization: string | null }>).map(
    (team) => ({ id: team.id, name: team.name, organization: team.organization }),
  );
  const availableOpponentTeams = ((allOpponentTeamsResult.data ?? []) as Array<{ id: string; name: string; city: string | null }>).map(
    (team) => ({ id: team.id, name: team.name, city: team.city }),
  );
  const baseUrl = leagueHref(organizationId, leagueId);

  return (
    <div className="p-8 max-w-4xl">
      <AdminBreadcrumbs
        items={[
          { label: 'Organizations', href: '/admin/organizations' },
          { label: organizationName, href: organizationHref(organizationId) },
          { label: league.name },
        ]}
      />
      <h1 className="text-2xl font-bold text-gray-900 mb-1">{league.name}</h1>
      <p className="text-gray-500 mb-1">{[description, stateCode].filter(Boolean).join(' · ') || 'League administration'}</p>
      <Link href={`/admin/features/league/${league.id}`} className="inline-block text-sm text-brand-700 hover:underline mb-6">
        Features
      </Link>

      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Plan</h2>
      <div className="bg-white border border-gray-200 rounded-xl p-5 mb-8 space-y-2">
        <p className="text-sm text-gray-700">
          Plan that applies: <span className="font-medium">{planName(plan.appliedTier)}</span>
          {!plan.singleLeague && (
            <span className="text-gray-500">
              {' '}(organization: <span className="capitalize">{plan.organization?.tier ?? 'none'}</span>)
            </span>
          )}
        </p>
        <PlanControl entityType="league" entityId={league.id} entityLabel={league.name} current={plan.own} />
        {plan.singleLeague && <p className="text-xs text-gray-500">This is also the organization&apos;s plan.</p>}
      </div>

      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">Teams</h2>
      {leagueTeams.length === 0 ? (
        <p className="text-gray-400 text-sm mb-8">No teams in this league yet.</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden mb-8">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className={`text-left ${TH}`}>Team</th>
                <th className={`text-right ${TH}`}>Players</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {leagueTeams.map((team) => (
                <tr key={`${team.kind}-${team.id}`} className="hover:bg-gray-50 transition-colors">
                  <td className="px-4 py-3">
                    <Link
                      href={team.kind === 'team' ? `${baseUrl}/teams/${team.id}` : `${baseUrl}/rosters/${team.id}`}
                      className="font-medium text-gray-900 hover:underline"
                    >
                      {team.name}
                    </Link>
                    {team.kind === 'league_roster' && (
                      <span className="ml-2 text-xs text-gray-500">League roster, not on the app</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right text-gray-600">{team.playerCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <LeagueAdmins admins={leagueAdmins} />

      <LeagueSeasonCard
        leagueId={leagueId}
        currentSeason={(details.data?.current_season as string | null | undefined)?.trim() || null}
        canEdit
      />

      <section className="space-y-3">
        <h2 className="text-xl font-bold text-gray-900">Announcements &amp; sponsors</h2>
        {promotions.ok ? (
          <LeaguePromotionsManager leagueId={leagueId} initial={promotions.data} />
        ) : (
          <p role="alert" className="text-sm text-red-600">
            The announcements and sponsor ads could not be loaded: {promotions.error}
          </p>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-xl font-bold text-gray-900">Awards</h2>
        {awards.ok ? (
          <LeagueAwardsManager view={awards.data} readOnly={!awards.data.setupComplete} />
        ) : (
          <p role="alert" className="text-sm text-red-600">
            The awards could not be loaded: {awards.error}
          </p>
        )}
      </section>

      <LeagueAdminClient
        leagueId={leagueId}
        schedulesGames={league.schedulesGames}
        canChangeScheduling
        playersMayBeMinors={(details.data as { players_may_be_minors?: boolean } | null)?.players_may_be_minors ?? true}
        leagueName={league.name}
        leagueDescription={description ?? null}
        teams={members.map((member) => ({
          id: member.id,
          teamId: member.team_id ?? member.opponent_team_id ?? '',
          teamName: member.teams?.name ?? member.opponent_teams?.name ?? 'Unknown',
          organization: member.teams?.organization ?? null,
          divisionId: member.division_id,
          isOpponentTeam: member.opponent_team_id !== null,
          isActive: member.is_active,
        }))}
        divisions={divisions}
        staff={staffLines}
        isAdmin={true}
        availableTeams={availableTeams}
        availableOpponentTeams={availableOpponentTeams}
      />
    </div>
  );
}

/** The league's active league admins with whether each has signed in (`has_set_password`). Throws on a read error. */
async function readLeagueAdmins(
  db: SupabaseClient,
  leagueId: string,
  admins: Array<{ userId: string; name: string }>,
): Promise<LeagueAdminLine[]> {
  if (admins.length === 0) return [];
  const { data, error } = await db
    .from('user_profiles')
    .select('id, has_set_password')
    .in('id', admins.map((admin) => admin.userId));
  if (error) {
    console.error(`[platform-admin] league admin profiles read failed league=${leagueId}:`, error);
    throw new Error('Could not load the league admins.');
  }
  const signedIn = new Set(
    ((data ?? []) as Array<{ id: string; has_set_password: boolean | null }>)
      .filter((profile) => profile.has_set_password === true)
      .map((profile) => profile.id),
  );
  return admins.map((admin) => ({ userId: admin.userId, name: admin.name, hasSignedIn: signedIn.has(admin.userId) }));
}
