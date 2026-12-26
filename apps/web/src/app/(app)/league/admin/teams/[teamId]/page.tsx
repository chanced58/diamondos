import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { POSITION_ABBREVIATIONS } from '@baseball/shared';
import { TeamSponsorsCard } from '@/components/promotions/TeamSponsorsCard';
import { createServerClient } from '@/lib/supabase/server';
import { loadActiveRoster, requireLeagueTeam, type SearchParams } from '@/lib/roster/roster-entry-pages';

export const metadata: Metadata = { title: 'Team Roster' };
export const dynamic = 'force-dynamic';

const HAND_LABELS: Record<string, string> = { left: 'Left', right: 'Right', switch: 'Switch' };
const handLabel = (hand: string | null): string => (hand ? HAND_LABELS[hand] ?? hand : '—');

/** A league team's roster for league admins. No /teams/* links: opening one changes the active team. */
export default async function LeagueTeamPage({
  params,
  searchParams,
}: {
  params: { teamId: string };
  searchParams: SearchParams;
}): Promise<JSX.Element> {
  const { teamId } = params;
  const { db, league, teamName, leagueAdminHref } = await requireLeagueTeam(teamId, searchParams);
  const players = await loadActiveRoster(db, teamId);
  const {
    data: { user },
  } = await createServerClient().auth.getUser();

  return (
    <div className="p-8 max-w-3xl">
      <Link href={leagueAdminHref} className="text-sm text-brand-700 hover:underline">
        &larr; Back to league admin
      </Link>
      <div className="flex items-center justify-between gap-3 mt-2 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{teamName}</h1>
          <p className="text-gray-500 text-sm">Roster ({players.length})</p>
        </div>
        <Link
          href={`/league/admin/teams/${teamId}/add?leagueId=${encodeURIComponent(league.id)}`}
          className="text-sm font-medium px-3 py-1.5 rounded-md bg-brand-700 text-white hover:bg-brand-600"
        >
          Add players
        </Link>
      </div>

      {players.length === 0 ? (
        <p className="text-sm text-gray-400 py-4">No players on the roster yet.</p>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr className="text-left text-gray-500">
                <th className="px-4 py-3 font-medium w-12">#</th>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Pos</th>
                <th className="px-4 py-3 font-medium">Bats</th>
                <th className="px-4 py-3 font-medium">Throws</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {players.map((player) => (
                <tr key={player.id} className="text-gray-600">
                  <td className="px-4 py-3 font-mono text-gray-500">{player.jersey ?? '—'}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">
                    {player.lastName}, {player.firstName}
                  </td>
                  <td className="px-4 py-3">
                    {player.primaryPosition ? POSITION_ABBREVIATIONS[player.primaryPosition] ?? player.primaryPosition : '—'}
                  </td>
                  <td className="px-4 py-3">{handLabel(player.bats)}</td>
                  <td className="px-4 py-3">{handLabel(player.throws)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {user ? <TeamSponsorsCard db={db} userId={user.id} owner={{ kind: 'team', id: teamId }} /> : null}
    </div>
  );
}
