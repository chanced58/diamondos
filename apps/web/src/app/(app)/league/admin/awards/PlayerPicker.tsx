'use client';

import { useMemo, useState, type JSX } from 'react';
import type { AwardPlayerOption } from '@/lib/services/league-admin/league-awards';
import { textInput } from './award-ui';

const MAX_MATCHES = 8;

function matches(player: AwardPlayerOption, query: string): boolean {
  if (!query) return true;
  return (
    player.name.toLowerCase().includes(query) ||
    (player.teamName ?? '').toLowerCase().includes(query) ||
    (player.jerseyNumber !== null && String(player.jerseyNumber) === query)
  );
}

/** Search the league's players by name, team or number. */
export function PlayerPicker({
  players,
  value,
  onChange,
}: {
  players: AwardPlayerOption[];
  value: string;
  onChange: (player: AwardPlayerOption) => void;
}): JSX.Element {
  const selected = value ? players.find((p) => p.playerId === value) : undefined;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(!selected);
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    return players.filter((p) => matches(p, q)).slice(0, MAX_MATCHES);
  }, [players, query]);

  if (selected && !open) {
    return (
      <div className="text-sm text-gray-700">
        <span className="block font-medium">Player</span>
        <div className="mt-1 flex items-center justify-between rounded-lg border border-gray-300 bg-white px-3 py-2">
          <span>
            <span className="font-medium text-gray-900">{selected.name}</span>
            {selected.jerseyNumber !== null ? ` #${selected.jerseyNumber}` : ''}
            {selected.teamName ? ` · ${selected.teamName}` : ''}
          </span>
          <button type="button" className="text-xs font-semibold text-brand-700 hover:underline" onClick={() => setOpen(true)}>
            Change
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="text-sm text-gray-700">
      <label className="block font-medium">
        Player
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search the league's players by name, team or number"
          className={`mt-1 ${textInput}`}
        />
      </label>
      <ul className="mt-1 max-h-56 overflow-auto rounded-lg border border-gray-200 bg-white">
        {found.length === 0 ? <li className="px-3 py-2 text-gray-500">No players match.</li> : null}
        {found.map((p) => (
          <li key={p.playerId}>
            <button
              type="button"
              className="flex w-full justify-between px-3 py-2 text-left hover:bg-gray-50"
              onClick={() => {
                onChange(p);
                setOpen(false);
              }}
            >
              <span>
                <span className="font-medium text-gray-900">{p.name}</span>
                {p.jerseyNumber !== null ? ` #${p.jerseyNumber}` : ''}
              </span>
              <span className="text-gray-500">{p.teamName ?? ''}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
