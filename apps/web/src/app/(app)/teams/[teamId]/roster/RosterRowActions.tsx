'use client';
import type { JSX } from 'react';

import { useFormState, useFormStatus } from 'react-dom';
import Link from 'next/link';
import { removePlayerAction } from './actions';

function RemoveButton({ playerName }: { playerName: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="text-red-500 hover:text-red-700 disabled:opacity-50 transition-colors"
      title="Remove from roster"
      onClick={(e) => {
        if (!confirm(`Remove ${playerName} from the roster?`)) e.preventDefault();
      }}
    >
      {pending ? '…' : 'Remove'}
    </button>
  );
}

type Props = {
  teamId: string;
  playerId: string;
  playerName: string;
  /** The player's Goals & notes page; left out when the team's plan has no goals and notes. */
  notesHref?: string;
};

export function RosterRowActions({ teamId, playerId, playerName, notesHref }: Props): JSX.Element | null {
  const [error, formAction] = useFormState(removePlayerAction, null);

  return (
    <div className="flex items-center justify-end gap-3 whitespace-nowrap">
      {notesHref && (
        <>
          <Link
            href={notesHref}
            className="text-brand-700 hover:text-brand-800 transition-colors"
            title="Goals & notes"
          >
            Notes
          </Link>
          <span className="text-gray-200">|</span>
        </>
      )}
      <Link
        href={`/teams/${teamId}/roster/${playerId}`}
        className="text-brand-700 hover:text-brand-800 transition-colors"
      >
        Edit
      </Link>
      <span className="text-gray-200">|</span>
      <form action={formAction} className="inline">
        <input type="hidden" name="teamId" value={teamId} />
        <input type="hidden" name="playerId" value={playerId} />
        {error && <span className="text-xs text-red-600 mr-2">{error}</span>}
        <RemoveButton playerName={playerName} />
      </form>
    </div>
  );
}
