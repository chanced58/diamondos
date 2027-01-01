'use client';
import type { JSX } from 'react';

import { useFormState, useFormStatus } from 'react-dom';
import { sendPlayerInviteAction } from './actions';
import { PlayerAgeConfirmation } from '@/components/roster/PlayerAgeConfirmation';

function SendButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="shrink-0 text-sm font-medium text-brand-700 border border-brand-200 hover:bg-brand-50 px-3 py-1.5 rounded-lg disabled:opacity-50 transition-colors"
    >
      {pending ? 'Sending...' : label}
    </button>
  );
}

/**
 * The app invitation of a player with an email and no account, for roster
 * managers: whether one is waiting, and Send / Resend invitation at their
 * roster email (it replaces any invitation still waiting for them). `notSent`
 * is set when an edit just saved an email whose invitation didn't go out.
 */
export function PlayerInviteCard({
  teamId,
  playerId,
  email,
  pendingSince,
  notSent,
}: {
  teamId: string;
  playerId: string;
  email: string;
  /** When the waiting invitation was sent, formatted; null when none is waiting. */
  pendingSince: string | null;
  notSent: boolean;
}): JSX.Element {
  const [result, formAction] = useFormState(sendPlayerInviteAction, null);
  const succeeded = result === 'invited' || result === 'added';

  return (
    <div className="bg-white border border-gray-200 rounded-xl px-5 py-4 mb-8">
      {notSent && !succeeded && (
        <p className="text-sm text-yellow-900 bg-yellow-50 border border-yellow-200 rounded-lg px-3 py-2 mb-3">
          Changes saved, but the invitation to {email} wasn’t sent. Send it again below.
        </p>
      )}
      <form action={formAction} className="flex flex-wrap items-center justify-between gap-4">
        <input type="hidden" name="teamId" value={teamId} />
        <input type="hidden" name="playerId" value={playerId} />
        <PlayerAgeConfirmation />
        <div>
          <p className="text-sm font-medium text-gray-900">App invitation</p>
          <p className="text-xs text-gray-500 mt-0.5">
            {result === 'invited'
              ? `Invitation sent to ${email}.`
              : result === 'added'
                ? `Connected to the existing account at ${email}.`
                : pendingSince
                  ? `Sent to ${email} on ${pendingSince}. They haven’t joined yet.`
                  : `Not sent to ${email} yet.`}
          </p>
        </div>
        {result !== 'added' && <SendButton label={pendingSince || result === 'invited' ? 'Resend invitation' : 'Send invitation'} />}
      </form>
      {result && !succeeded && (
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mt-3">{result}</p>
      )}
    </div>
  );
}
