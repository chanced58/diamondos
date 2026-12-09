'use client';

import type { JSX } from 'react';
import { useEffect, useState } from 'react';
import { playerHref } from '@/lib/league-home/player-href';
import type { HistoryCombineCandidate } from '@/lib/services/league-admin/player-merges';
import { combineHistoryPlayerAction, searchHistoryCombineCandidates } from '../actions';
import type { HistoryTabProps } from './types';

const SEARCH_DELAY_MS = 300;
const ACCOUNT_NOTE =
  'This player has an app account. Activate them first, then combine the other record into them from their player page.';
const UNMANAGED_NOTE = "This player's record is managed outside this league, so their name can't be changed here.";

/** Team and seasons under a candidate's name, joining only the parts it has. */
function candidateLabel(candidate: HistoryCombineCandidate): string {
  return [candidate.teamLabel, candidate.seasons.join(', ')].filter(Boolean).join(' · ');
}

type Props = HistoryTabProps & {
  /** The league's public site slug, for the link to the kept player's page (where Undo is); null when it has none. */
  leagueSlug: string | null;
};

/** Combines the history player into another record of the league, for all seasons. */
export function CombineTab({ leagueId, leagueSlug, details, onDone }: Props): JSX.Element {
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<HistoryCombineCandidate[]>([]);
  const [kept, setKept] = useState<HistoryCombineCandidate | null>(null);
  const [useHistoryName, setUseHistoryName] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const historyName = `${details.firstName} ${details.lastName}`.trim();

  useEffect(() => {
    setCandidates([]);
    setErr(null);
    if (details.hasAccount || query.trim().length < 2) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await searchHistoryCombineCandidates(leagueId, details.playerId, query.trim());
        if (cancelled) return;
        if (res.ok) {
          setErr(null);
          setCandidates(res.data);
        } else {
          setErr(res.message);
          setCandidates([]);
        }
      } catch (error) {
        console.error('CombineTab search failed', { leagueId, playerId: details.playerId, error });
        if (!cancelled) setErr('Unable to search right now. Please try again.');
      }
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [leagueId, details.playerId, details.hasAccount, query]);

  if (details.hasAccount) {
    return <p className="text-sm text-gray-600">{ACCOUNT_NOTE}</p>;
  }

  function choose(candidate: HistoryCombineCandidate) {
    setKept(candidate);
    setUseHistoryName(false);
    setErr(null);
  }

  const keptHref = kept && leagueSlug ? playerHref(leagueSlug, kept.playerId) : null;

  async function submit() {
    if (!kept) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await combineHistoryPlayerAction({
        leagueId,
        historyPlayerId: details.playerId,
        keptPlayerId: kept.playerId,
        useHistoryName,
      });
      if (!res.ok) {
        setErr(res.message);
        return;
      }
      onDone(res.data.note);
    } catch (error) {
      console.error('CombineTab combine failed', { leagueId, playerId: details.playerId, error });
      setErr('Unable to combine right now. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {err && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded px-3 py-2">{err}</div>
      )}
      {kept ? (
        <div className="space-y-3">
          <fieldset className="space-y-2 text-sm">
            <legend className="text-xs font-medium text-gray-600">Name to keep</legend>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="combine-name"
                checked={!useHistoryName}
                onChange={() => setUseHistoryName(false)}
              />
              Use {kept.name}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="combine-name"
                checked={useHistoryName}
                disabled={!kept.nameManagedHere}
                onChange={() => setUseHistoryName(true)}
              />
              Use {historyName}
            </label>
            {!kept.nameManagedHere && <p className="text-xs text-gray-500">{UNMANAGED_NOTE}</p>}
          </fieldset>
          <p className="text-sm text-gray-700">
            {`Combine ${historyName} into ${kept.name} for all seasons. Undo it from `}
            {keptHref ? (
              <a href={keptHref} target="_blank" rel="noopener noreferrer" className="text-brand-700 underline">
                the kept player&apos;s page
              </a>
            ) : (
              "the kept player's page"
            )}
            {". Undo doesn't change the name back."}
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setKept(null)}
              disabled={saving}
              className="text-sm px-3 py-2 rounded-lg hover:bg-gray-100"
            >
              Back
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={saving}
              className="text-sm font-medium bg-brand-700 text-white px-4 py-2 rounded-lg hover:bg-brand-800 disabled:opacity-50"
            >
              {saving ? 'Combining…' : 'Combine'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search the league's players (2+ letters)"
            aria-label="Search players"
            className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2"
          />
          <ul className="space-y-1">
            {candidates.map((c) => (
              <li key={c.playerId}>
                <button
                  type="button"
                  onClick={() => choose(c)}
                  className="w-full text-left text-sm border border-gray-200 rounded-lg px-3 py-2 hover:bg-gray-50"
                >
                  <span className="font-medium">{c.name}</span>
                  <span className="block text-xs text-gray-500">
                    {candidateLabel(c)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
