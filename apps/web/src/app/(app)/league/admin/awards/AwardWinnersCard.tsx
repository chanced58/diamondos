'use client';

import { useState, type JSX } from 'react';
import type {
  AwardPlayerOption,
  AwardTeamOption,
  LeagueAwardType,
  LeagueAwardWinner,
} from '@/lib/services/league-admin/league-awards';
import { removeAwardWinnerAction } from './actions';
import { Card, primaryButton, RecipientBadge, secondaryButton, smallButton, type PerformAction } from './award-ui';
import { WinnerForm } from './WinnerForm';

export function winnerLabel(w: LeagueAwardWinner): string {
  return w.playerName || w.teamName;
}

/** One award's winners in a season, with Add / Edit / Remove. */
export function AwardWinnersCard({
  leagueId,
  award,
  season,
  winners,
  teams,
  players,
  readOnly,
  perform,
}: {
  leagueId: string;
  award: LeagueAwardType;
  season: string;
  winners: LeagueAwardWinner[];
  teams: AwardTeamOption[];
  players: AwardPlayerOption[];
  readOnly: boolean;
  perform: PerformAction;
}): JSX.Element {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const form = (winner: LeagueAwardWinner | null) => (
    <WinnerForm
      leagueId={leagueId}
      award={award}
      season={season}
      winner={winner}
      taken={winners}
      teams={teams}
      players={players}
      perform={perform}
      onDone={() => setEditing(null)}
    />
  );

  async function remove(w: LeagueAwardWinner): Promise<void> {
    if (!window.confirm(`Remove ${winnerLabel(w)} as ${season} ${award.name}?`)) return;
    setBusy(true);
    await perform(() => removeAwardWinnerAction(leagueId, w.id, w.updatedAt));
    setBusy(false);
  }

  return (
    <Card title={award.name} subtitle={award.description || undefined} badge={<RecipientBadge recipient={award.recipient} />}>
      {winners.length > 0 ? (
        <ul className="divide-y divide-gray-100">
          {winners.map((w) =>
            editing === w.id ? (
              <li key={w.id} className="py-2">
                {form(w)}
              </li>
            ) : (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  {w.playerName ? (
                    <>
                      <span className="font-medium text-gray-900">{w.playerName}</span>
                      {w.jerseyNumber !== null ? <span className="text-gray-500"> #{w.jerseyNumber}</span> : null}
                      <span className="text-gray-600"> · {w.teamName}</span>
                    </>
                  ) : (
                    <span className="font-medium text-gray-900">{w.teamName}</span>
                  )}
                  {w.note ? <span className="text-sm text-gray-500"> — {w.note}</span> : null}
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    className={smallButton}
                    disabled={readOnly || busy || editing !== null}
                    onClick={() => setEditing(w.id)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className={smallButton}
                    disabled={readOnly || busy || editing !== null}
                    onClick={() => void remove(w)}
                  >
                    Remove
                  </button>
                </div>
              </li>
            ),
          )}
        </ul>
      ) : editing === null ? (
        <p className="text-sm text-gray-500">Not awarded for {season}.</p>
      ) : null}

      {editing === 'new' ? (
        form(null)
      ) : editing === null ? (
        <button
          type="button"
          className={winners.length > 0 ? secondaryButton : primaryButton}
          disabled={readOnly}
          onClick={() => setEditing('new')}
        >
          {winners.length > 0 ? 'Add another winner' : 'Add winner'}
        </button>
      ) : null}
    </Card>
  );
}
