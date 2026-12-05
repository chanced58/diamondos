'use client';

import { useState, type JSX } from 'react';
import { useRouter } from 'next/navigation';
import { compareSeasonNames, seasonFor, SEASON_TERMS, type SeasonTerm, type StartLeagueSeasonResult } from '@baseball/shared';
import { startLeagueSeasonAction } from './actions';

const SEASON_NAME = new RegExp(`^(${SEASON_TERMS.join('|')}) (\\d{4})$`);

/** The term a calendar month falls in; January and February belong to the previous year's Winter. */
function termOf(date: Date): { term: SeasonTerm; year: number } {
  const month = date.getMonth() + 1;
  const year = date.getFullYear();
  if (month >= 3 && month <= 5) return { term: 'Spring', year };
  if (month >= 6 && month <= 8) return { term: 'Summer', year };
  if (month >= 9 && month <= 11) return { term: 'Fall', year };
  return { term: 'Winter', year: month === 12 ? year : year - 1 };
}

/** The season after the current one (Winter rolls into next year's Spring), else this calendar term. */
function nextSeasonAfter(current: string | null, today: Date): { term: SeasonTerm; year: number } {
  const match = current ? SEASON_NAME.exec(current.trim()) : null;
  if (!match) return termOf(today);
  const index = SEASON_TERMS.indexOf(match[1] as SeasonTerm);
  const year = Number(match[2]);
  return index === SEASON_TERMS.length - 1 ? { term: SEASON_TERMS[0], year: year + 1 } : { term: SEASON_TERMS[index + 1], year };
}

/**
 * League admin: the league's current season and Start new season, which moves
 * every team in the league onto the chosen season and switches the league
 * home to it. Read-only for managers.
 */
export function LeagueSeasonCard({
  leagueId,
  currentSeason,
  canEdit,
}: {
  leagueId: string;
  currentSeason: string | null;
  canEdit: boolean;
}): JSX.Element {
  const router = useRouter();
  const [choice, setChoice] = useState(() => nextSeasonAfter(currentSeason, new Date()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StartLeagueSeasonResult | null>(null);
  /** The season `result` is for, so Try again retries it even after the picker changed. */
  const [submitted, setSubmitted] = useState<{ term: SeasonTerm; year: number } | null>(null);

  const name = seasonFor(choice.term, choice.year).name;
  const thisYear = new Date().getFullYear();
  const years = Array.from(new Set([thisYear - 1, thisYear, thisYear + 1, thisYear + 2, choice.year])).sort();

  async function start(target: { term: SeasonTerm; year: number }): Promise<void> {
    const name = seasonFor(target.term, target.year).name;
    if (currentSeason && compareSeasonNames(name, currentSeason) > 0) {
      if (!window.confirm(`${name} is earlier than the current season ${currentSeason}. Make it current?`)) return;
    }
    if (
      !window.confirm(
        `Teams in this league will switch to ${name}. The league home will show ${name}; past seasons stay in the season list.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const outcome = await startLeagueSeasonAction(leagueId, target.term, target.year);
      if ('error' in outcome) {
        setError(outcome.error);
        return;
      }
      setResult(outcome.result);
      setSubmitted(target);
      router.refresh();
    } catch (err) {
      // The request itself failed (network, a deploy mid-request): nothing to report but a retry.
      console.error('[league-seasons] start season request failed:', err);
      setError('Could not start the season. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border border-gray-200 bg-white p-4">
      <h2 className="text-xl font-bold text-gray-900">Season</h2>
      <p className="mt-1 text-sm text-gray-600">
        Current season: <strong className="text-gray-900">{currentSeason ?? 'None yet'}</strong>
      </p>
      {canEdit ? (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-gray-500">Term</span>
            <select
              aria-label="Term"
              value={choice.term}
              onChange={(e) => setChoice((c) => ({ ...c, term: e.target.value as SeasonTerm }))}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              {SEASON_TERMS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-gray-500">Year</span>
            <select
              aria-label="Year"
              value={String(choice.year)}
              onChange={(e) => setChoice((c) => ({ ...c, year: Number(e.target.value) }))}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              {years.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => start(choice)}
            disabled={busy}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy ? 'Starting…' : `Start ${name}`}
          </button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {error}
        </p>
      ) : null}
      {result ? (
        <div className="mt-3 space-y-1 text-sm text-gray-700">
          <p>
            {result.season} started for {result.switched.length} {result.switched.length === 1 ? 'team' : 'teams'}.
          </p>
          {result.notSwitched.map((t) => (
            <p key={t.teamName}>
              {t.teamName} stayed on its {t.otherLeagueName} season; it has {result.season} too, for its coach to switch to.
            </p>
          ))}
          {result.failed.length > 0 ? (
            <p>
              Couldn’t start it for {result.failed.join(', ')}.{' '}
              <button type="button" onClick={() => submitted && start(submitted)} disabled={busy} className="font-semibold text-brand-700 underline">
                Try again
              </button>
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
