'use client';

import type { JSX } from 'react';
import { useEffect, useState } from 'react';
import type { HistoricalLeaguePlayer } from '@baseball/shared';
import type { HistoricalLeaguePlayerDetails } from '@/lib/services/league-admin/league-players';
import { loadHistoryPlayer } from './actions';
import { ActivateTab } from './history-edit/ActivateTab';
import { CombineTab } from './history-edit/CombineTab';
import { DetailsTab } from './history-edit/DetailsTab';

type Team = { id: string; name: string };

type Props = {
  leagueId: string;
  /** The league's public site slug (links to a player's page); null when it has none. */
  leagueSlug: string | null;
  player: HistoricalLeaguePlayer;
  teams: Team[];
  onClose: () => void;
  onSuccess: () => void;
};

const HEADING_ID = 'edit-history-player-heading';

type Tab = 'details' | 'activate' | 'combine';

const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'details', label: 'Details' },
  { id: 'activate', label: 'Activate' },
  { id: 'combine', label: 'Combine' },
];

/** Edit dialog for a League history player: Details, Activate and Combine tabs. */
export function EditHistoryPlayerDialog({ leagueId, leagueSlug, player, teams, onClose, onSuccess }: Props): JSX.Element {
  const [tab, setTab] = useState<Tab>('details');
  const [details, setDetails] = useState<HistoricalLeaguePlayerDetails | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadHistoryPlayer(leagueId, player.playerId)
      .then((res) => {
        if (cancelled) return;
        if (res.ok) setDetails(res.data);
        else setLoadError(res.message);
      })
      .catch((error) => {
        console.error('EditHistoryPlayerDialog load failed', { leagueId, playerId: player.playerId, error });
        if (!cancelled) setLoadError('Unable to load this player right now. Please try again.');
      });
    return () => {
      cancelled = true;
    };
  }, [leagueId, player.playerId]);

  // A write with a follow-up note keeps the dialog open to show it.
  function onDone(doneNote: string | null) {
    if (doneNote) setNote(doneNote);
    else onSuccess();
  }

  // Every tab stays mounted (the inactive ones hidden), so unsaved edits
  // survive switching tabs.
  function renderTab(id: Tab, loaded: HistoricalLeaguePlayerDetails): JSX.Element {
    switch (id) {
      case 'details':
        return <DetailsTab leagueId={leagueId} details={loaded} onDone={onDone} />;
      case 'activate':
        return (
          <ActivateTab
            leagueId={leagueId}
            details={loaded}
            teams={teams}
            defaultJersey={player.jerseyNumber}
            onDone={onDone}
          />
        );
      case 'combine':
        return <CombineTab leagueId={leagueId} leagueSlug={leagueSlug} details={loaded} onDone={onDone} />;
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={HEADING_ID}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
    >
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4">
        <h2 id={HEADING_ID} className="text-lg font-semibold">
          Edit {player.firstName} {player.lastName}
        </h2>
        {note ? (
          <div className="space-y-4">
            <div className="bg-amber-50 border border-amber-200 text-amber-800 text-sm rounded px-3 py-2">{note}</div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onSuccess}
                className="text-sm font-medium bg-brand-700 text-white px-4 py-2 rounded-lg hover:bg-brand-800"
              >
                Close
              </button>
            </div>
          </div>
        ) : loadError ? (
          <div className="space-y-4">
            <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded px-3 py-2">{loadError}</div>
            <div className="flex justify-end">
              <button type="button" onClick={onClose} className="text-sm px-3 py-2 rounded-lg hover:bg-gray-100">
                Cancel
              </button>
            </div>
          </div>
        ) : !details ? (
          <div className="space-y-4">
            <p className="text-sm text-gray-500" role="status">Loading…</p>
            <div className="flex justify-end">
              <button type="button" onClick={onClose} className="text-sm px-3 py-2 rounded-lg hover:bg-gray-100">
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <>
            <div role="tablist" className="flex gap-1 border-b border-gray-200">
              {TABS.map(({ id, label }) => (
                <button
                  key={id}
                  id={`history-edit-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  aria-controls={`history-edit-panel-${id}`}
                  onClick={() => setTab(id)}
                  className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${
                    tab === id ? 'border-brand-700 text-brand-700' : 'border-transparent text-gray-600 hover:text-gray-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {TABS.map(({ id }) => (
              <div
                key={id}
                id={`history-edit-panel-${id}`}
                role="tabpanel"
                aria-labelledby={`history-edit-tab-${id}`}
                hidden={tab !== id}
              >
                {renderTab(id, details)}
              </div>
            ))}
            <div className="flex justify-end">
              <button type="button" onClick={onClose} className="text-sm px-3 py-2 rounded-lg hover:bg-gray-100">
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
