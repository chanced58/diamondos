'use client';

import type { JSX } from 'react';
import { useMemo, useState } from 'react';
import type { HistoricalLeaguePlayer } from '@baseball/shared';
import { filterHistoryPlayers } from './history-player-search';

type Props = {
  players: HistoricalLeaguePlayer[];
  canEdit: boolean;
  onEdit: (playerId: string) => void;
};

/**
 * League Players' League history tab: imported players who aren't in the
 * league now, with an Edit button for league admins.
 */
export function LeagueHistoryList({ players, canEdit, onEdit }: Props): JSX.Element {
  const [search, setSearch] = useState('');
  const filtered = useMemo(() => filterHistoryPlayers(players, search), [players, search]);

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500">
        Players from the league&rsquo;s imported seasons who aren&rsquo;t in the league now. Edit one to fix their
        details, activate them, or combine them with another player.
      </p>
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search name or jersey…"
        aria-label="Search league history"
        className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
      />
      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs font-medium text-gray-500 uppercase tracking-wider border-b border-gray-100">
              <th className="px-4 py-2">Player</th>
              <th className="px-4 py-2">Jersey</th>
              <th className="px-4 py-2">Last team</th>
              <th className="px-4 py-2">Seasons</th>
              {canEdit && <th className="px-4 py-2 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={canEdit ? 5 : 4} className="px-4 py-6 text-center text-gray-400 text-sm">
                  {players.length === 0
                    ? 'No imported players are waiting to be added.'
                    : 'No players match this search.'}
                </td>
              </tr>
            ) : (
              filtered.map((player) => (
                <tr key={player.playerId}>
                  <td className="px-4 py-3 font-medium text-gray-900">
                    {player.firstName} {player.lastName}
                  </td>
                  <td className="px-4 py-3 text-gray-700">
                    {player.jerseyNumber != null ? `#${player.jerseyNumber}` : <span className="text-gray-400">—</span>}
                  </td>
                  <td className="px-4 py-3 text-gray-700">
                    {player.lastTeamName ?? <span className="text-gray-400">—</span>}
                  </td>
                  <td className="px-4 py-3 text-gray-700">{player.seasons.join(', ')}</td>
                  {canEdit && (
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => onEdit(player.playerId)}
                        className="text-xs font-medium text-gray-700 border border-gray-300 rounded-md px-2 py-1 hover:bg-gray-50"
                      >
                        Edit
                      </button>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
