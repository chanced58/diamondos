import type { JSX } from 'react';
import type { MaxPrepsGameFile } from '@baseball/shared';

type LeftOut = Pick<MaxPrepsGameFile, 'missingJersey' | 'reassignedJerseys'>;

/** Names the players a file leaves out because MaxPreps, which matches by jersey number, would miss or mistake them. */
export function LeftOutPlayers({ missingJersey, reassignedJerseys }: LeftOut): JSX.Element | null {
  if (missingJersey.length === 0 && reassignedJerseys.length === 0) return null;
  const reassigned = reassignedJerseys.map(({ name, jerseyNumber, wornBy }) => `${name} (#${jerseyNumber}, now ${wornBy})`);
  return (
    <div className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-1">
      {missingJersey.length > 0 && (
        <p>Left out, no jersey number: {missingJersey.join(', ')}. Add a number on the roster to include them.</p>
      )}
      {reassigned.length > 0 && (
        <p>
          Left out, someone else wears the number now: {reassigned.join(', ')}. MaxPreps matches players by number, so
          enter their stats there by hand.
        </p>
      )}
    </div>
  );
}
