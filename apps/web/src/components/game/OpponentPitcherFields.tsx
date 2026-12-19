'use client';
import type { JSX } from 'react';

import { useState } from 'react';
import { NEW_OPPONENT_PITCHER, type OpponentPitcherOption } from '@/lib/games/opponent-starting-pitcher';

/**
 * The start forms' required "their starting pitcher" pick: one of their
 * players, or someone not on their roster (jersey and name). Posts
 * `opponentPitcherId` (a player id or `NEW_OPPONENT_PITCHER`) and, for a new
 * pitcher, `opponentPitcherJersey` / `opponentPitcherFirstName` /
 * `opponentPitcherLastName`, which `opponentPitcherChoiceFromFormData` reads.
 */
export function OpponentPitcherFields({
  opponentName,
  options,
  selectedId,
  allowUnknownPlayer,
}: {
  opponentName: string;
  options: OpponentPitcherOption[];
  /** Their lineup's P, preselected. */
  selectedId: string | null;
  /** League games: a new pitcher may be left unnamed (an unknown player). */
  allowUnknownPlayer: boolean;
}): JSX.Element {
  const [picked, setPicked] = useState(selectedId ?? (options.length === 0 ? NEW_OPPONENT_PITCHER : ''));
  const isNew = picked === NEW_OPPONENT_PITCHER;
  const label = opponentName ? `${opponentName} starting pitcher` : 'Their starting pitcher';
  const input = 'rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900';

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-gray-900">
        {label} <span className="text-red-600">*</span>
      </legend>
      {options.length > 0 ? (
        <select
          name="opponentPitcherId"
          required
          value={picked}
          onChange={(event) => setPicked(event.target.value)}
          aria-label={label}
          className={`w-full ${input}`}
        >
          <option value="" disabled>
            Choose their pitcher…
          </option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
          <option value={NEW_OPPONENT_PITCHER}>Someone not on their roster…</option>
        </select>
      ) : (
        <input type="hidden" name="opponentPitcherId" value={NEW_OPPONENT_PITCHER} />
      )}
      {isNew && (
        <div className="flex gap-2">
          <input
            name="opponentPitcherJersey"
            placeholder="##"
            inputMode="numeric"
            maxLength={4}
            aria-label="Their pitcher's jersey number"
            className={`w-16 ${input}`}
          />
          <input
            name="opponentPitcherFirstName"
            placeholder="First"
            maxLength={60}
            aria-label="Their pitcher's first name"
            className={`min-w-0 flex-1 ${input}`}
          />
          <input
            name="opponentPitcherLastName"
            placeholder="Last"
            maxLength={60}
            aria-label="Their pitcher's last name"
            className={`min-w-0 flex-1 ${input}`}
          />
        </div>
      )}
      {isNew && (
        <p className="text-xs text-gray-500">
          {allowUnknownPlayer
            ? 'A jersey number is enough. Leave it all blank to add an unknown player and match them after the game.'
            : 'A jersey number on its own is enough — you can add the name later.'}
        </p>
      )}
    </fieldset>
  );
}
