import type { JSX } from 'react';
import { LEAGUE_CHAMPION_AWARD_NAME } from '@baseball/shared';
import type { AwardSeason } from '@/lib/league-awards/seasons';
import type { LeagueAwardType, LeagueAwardWinner } from '@/lib/services/league-admin/league-awards';

/** Every season by row: its champion and each award's winners. A season name opens it on the By season tab. */
export function AwardHistoryTable({
  seasons,
  awards,
  winners,
  onOpenSeason,
}: {
  seasons: AwardSeason[];
  awards: LeagueAwardType[];
  winners: LeagueAwardWinner[];
  onOpenSeason: (season: string) => void;
}): JSX.Element {
  const champion = awards.find((a) => a.isChampion);
  const others = awards.filter((a) => !a.isChampion);
  if (seasons.length === 0) return <p className="text-sm text-gray-500">No seasons yet.</p>;

  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
      <table className="min-w-full text-sm">
        <thead className="bg-gray-50 text-left text-gray-600">
          <tr>
            <th className="px-3 py-2 font-semibold">Season</th>
            <th className="px-3 py-2 font-semibold">🏆 {LEAGUE_CHAMPION_AWARD_NAME}</th>
            {others.map((a) => (
              <th key={a.id} className="px-3 py-2 font-semibold">
                {a.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {seasons.map(({ season, isCurrent }) => {
            const champ = winners.find((w) => w.awardId === champion?.id && w.season === season);
            return (
              <tr key={season}>
                <td className="whitespace-nowrap px-3 py-2">
                  <button
                    type="button"
                    className="font-semibold text-brand-700 hover:underline"
                    onClick={() => onOpenSeason(season)}
                  >
                    {season}
                  </button>
                </td>
                <td className="px-3 py-2">
                  {champ ? (
                    <span className="font-medium text-gray-900">{champ.teamName}</span>
                  ) : isCurrent ? (
                    <span className="text-gray-400">In progress</span>
                  ) : (
                    <span className="font-semibold text-amber-700">Missing</span>
                  )}
                </td>
                {others.map((a) => {
                  const won = winners.filter((w) => w.season === season && w.awardId === a.id);
                  return (
                    <td key={a.id} className="px-3 py-2 align-top">
                      {won.length === 0 ? <span className="text-gray-400">—</span> : null}
                      {won.map((w) => (
                        <div key={w.id}>
                          {w.playerName ? (
                            <>
                              <span className="text-gray-900">{w.playerName}</span>
                              <span className="text-gray-500"> · {w.teamName}</span>
                            </>
                          ) : (
                            <span className="text-gray-900">{w.teamName}</span>
                          )}
                        </div>
                      ))}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
