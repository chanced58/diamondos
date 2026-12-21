import type { JSX } from 'react';

/** Names the players a file leaves out for want of a jersey number. */
export function MissingJerseys({ names }: { names: string[] }): JSX.Element | null {
  if (names.length === 0) return null;
  return (
    <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
      Left out, no jersey number: {names.join(', ')}. Add a number on the roster to include them.
    </p>
  );
}
