'use client';

import type { JSX } from 'react';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatInningsPitched } from '@baseball/shared';
import type { MergeCandidate, MergeCandidateSeason, PlayerMergeSummary } from '@/lib/services/league-admin/player-merges';
import { createPlayerMergeAction, searchMergeCandidatesAction, undoPlayerMergeAction } from '../actions';

const SEARCH_DELAY_MS = 300;
const BUTTON = 'rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
const QUIET_BUTTON = 'rounded-lg border border-app-border px-3 py-1.5 text-sm font-medium text-app-fg hover:bg-app-surface-2 disabled:opacity-50';

function seasonLabel(season: MergeCandidateSeason): string {
  const parts = [season.season, season.teamNames.join(', '), `${season.plateAppearances} PA`];
  if (season.inningsPitchedOuts > 0) parts.push(`${formatInningsPitched(season.inningsPitchedOuts)} IP`);
  return parts.join(' · ') + (season.source === 'import' ? ' (imported)' : '');
}

function undoQuestion(merge: PlayerMergeSummary): string {
  const name = merge.duplicateName;
  return merge.seasons
    ? `Put ${name}'s ${merge.seasons.join(', ')} back on ${name}'s own record?`
    : `Put all of ${name}'s seasons back on ${name}'s own record?`;
}

/**
 * League admins' tool on a league player page: combine a duplicate record
 * into this player for all or some seasons, and undo combines (CLAUDE.md
 * LeaguePlayerCombine). Stats only; the page reloads after each change.
 */
export function CombinePlayersPanel({
  slug,
  leagueId,
  playerId,
  playerName,
  merges,
}: {
  slug: string;
  leagueId: string;
  playerId: string;
  playerName: string;
  merges: PlayerMergeSummary[];
}): JSX.Element {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<MergeCandidate[]>([]);
  const [chosen, setChosen] = useState<MergeCandidate | null>(null);
  const [allSeasons, setAllSeasons] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setCandidates([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const result = await searchMergeCandidatesAction(leagueId, playerId, query.trim());
      if (cancelled) return;
      if ('error' in result) {
        setError(result.error);
        setCandidates([]);
      } else {
        setError(null);
        setCandidates(result.candidates);
      }
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, leagueId, playerId]);

  function reset() {
    setOpen(false);
    setQuery('');
    setCandidates([]);
    setChosen(null);
    setAllSeasons(true);
    setPicked(new Set());
    setError(null);
  }

  function choose(candidate: MergeCandidate) {
    setChosen(candidate);
    setAllSeasons(true);
    setPicked(new Set());
    setError(null);
  }

  function toggleSeason(season: string) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(season)) next.delete(season);
      else next.add(season);
      return next;
    });
  }

  async function combine() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const seasons = allSeasons ? 'all' : chosen.seasons.map((s) => s.season).filter((s) => picked.has(s));
      const result = await createPlayerMergeAction(slug, leagueId, chosen.playerId, playerId, seasons);
      if ('error' in result) {
        setError(result.error);
        return;
      }
      reset();
      setNote(result.note);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function undoMerge(merge: PlayerMergeSummary) {
    if (!window.confirm(undoQuestion(merge))) return;
    setBusy(true);
    setError(null);
    try {
      const result = await undoPlayerMergeAction(slug, leagueId, merge.id);
      if ('error' in result) {
        setError(result.error);
        return;
      }
      setNote(result.note);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const canCombine = !!chosen && (allSeasons || picked.size > 0) && !busy;

  return (
    <section className="rounded-2xl border border-app-border bg-app-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-app-fg">Combined records</h2>
        {!open ? (
          <button type="button" className={QUIET_BUTTON} onClick={() => { setOpen(true); setNote(null); }}>
            Combine a duplicate
          </button>
        ) : null}
      </div>

      {merges.length === 0 ? (
        <p className="mt-2 text-sm text-app-fg-subtle">No other records are combined into {playerName}.</p>
      ) : (
        <ul className="mt-3 divide-y divide-app-border">
          {merges.map((merge) => (
            <li key={merge.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
              <span className="text-app-fg">
                {merge.duplicateName}
                <span className="ml-2 text-app-fg-muted">{merge.seasons ? merge.seasons.join(', ') : 'All seasons'}</span>
                {merge.createdByName ? <span className="ml-2 text-app-fg-subtle">by {merge.createdByName}</span> : null}
              </span>
              <button type="button" className={QUIET_BUTTON} disabled={busy} onClick={() => undoMerge(merge)}>
                Undo
              </button>
            </li>
          ))}
        </ul>
      )}

      {note ? <p className="mt-3 text-sm text-app-fg-muted">{note}</p> : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      {open ? (
        <div className="mt-4 space-y-4 rounded-xl border border-app-border p-4">
          <p className="text-sm font-semibold text-app-fg">Combine into {playerName}</p>
          <label className="block text-sm text-app-fg">
            <span className="mb-1 block font-medium">Find the duplicate</span>
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setChosen(null);
              }}
              placeholder="Type a name"
              className="w-full rounded-lg border border-app-border bg-app-surface px-3 py-2 text-sm"
            />
          </label>

          {candidates.length > 0 ? (
            <fieldset className="space-y-1">
              <legend className="sr-only">Players</legend>
              {candidates.map((candidate) => (
                <label key={candidate.playerId} className="flex items-start gap-2 text-sm text-app-fg">
                  <input
                    type="radio"
                    name="combine-candidate"
                    checked={chosen?.playerId === candidate.playerId}
                    onChange={() => choose(candidate)}
                    className="mt-1"
                  />
                  <span>
                    <span className="font-medium">{candidate.name}</span>
                    {candidate.seasons.length > 0 ? (
                      <span className="text-app-fg-muted"> — {candidate.seasons.map((s) => s.season).join(', ')}</span>
                    ) : null}
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {chosen && chosen.seasons.length > 0 ? (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-app-fg">
                Which of {chosen.name}&apos;s seasons are {playerName}?
              </legend>
              <label className="flex items-start gap-2 text-sm text-app-fg">
                <input type="radio" name="combine-scope" checked={allSeasons} onChange={() => setAllSeasons(true)} className="mt-1" />
                <span>
                  All seasons — {chosen.name} and {playerName} are the same person, including any later seasons
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm text-app-fg">
                <input type="radio" name="combine-scope" checked={!allSeasons} onChange={() => setAllSeasons(false)} className="mt-1" />
                <span>Only these seasons</span>
              </label>
              {!allSeasons ? (
                <div className="ml-6 space-y-1">
                  {chosen.seasons.map((season) => (
                    <div key={season.season}>
                      <label className="flex items-start gap-2 text-sm text-app-fg">
                        <input
                          type="checkbox"
                          checked={picked.has(season.season)}
                          onChange={() => toggleSeason(season.season)}
                          className="mt-1"
                        />
                        <span>{seasonLabel(season)}</span>
                      </label>
                      {season.keptHasLine ? (
                        <p className="ml-6 text-xs text-app-fg-muted">
                          {playerName} also has a line this season — they&apos;ll be added together
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </fieldset>
          ) : null}

          <div className="flex gap-2">
            <button type="button" className={BUTTON} disabled={!canCombine} onClick={combine}>
              Combine
            </button>
            <button type="button" className={QUIET_BUTTON} disabled={busy} onClick={reset}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
