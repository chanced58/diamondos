'use client';

import { useState, type JSX } from 'react';
import { useRouter } from 'next/navigation';
import type { LeagueAwardsAdminView } from '@/lib/services/league-admin/league-awards';
import { removeAwardSeasonAction } from './actions';
import { AddSeasonForm } from './AddSeasonForm';
import { AwardHistoryTable } from './AwardHistoryTable';
import { AwardTypesPanel } from './AwardTypesPanel';
import { AwardWinnersCard } from './AwardWinnersCard';
import { ChampionCard } from './ChampionCard';
import { smallButton, type PerformAction } from './award-ui';

type Tab = 'season' | 'history' | 'types';
const TABS: ReadonlyArray<readonly [Tab, string]> = [
  ['season', 'By season'],
  ['history', 'History'],
  ['types', 'Award types'],
];

/** The season the By season tab opens on: the newest finished one, else the newest. */
function defaultSeason(view: LeagueAwardsAdminView): string {
  return view.seasons.find((s) => !s.isCurrent)?.season ?? view.seasons[0]?.season ?? '';
}

/**
 * League Admin → Awards: the League Champion and the league's own awards by
 * season, a history table and the award types. Rendered on the league admin
 * page and the platform admin league page.
 */
export function LeagueAwardsManager({
  view,
  readOnly,
}: {
  view: LeagueAwardsAdminView;
  readOnly: boolean;
}): JSX.Element {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('season');
  const [season, setSeason] = useState(() => defaultSeason(view));
  const [error, setError] = useState<string | null>(null);
  const leagueId = view.leagueId;

  const perform: PerformAction = async (action) => {
    setError(null);
    let message: string | null;
    try {
      message = await action();
    } catch {
      message = 'Something went wrong. Please try again.';
    }
    if (message) {
      setError(message);
      return false;
    }
    router.refresh();
    return true;
  };

  const openSeason = (name: string) => {
    setSeason(name);
    setTab('season');
  };

  const seasonInfo = view.seasons.find((s) => s.season === season);
  const champion = view.awards.find((a) => a.isChampion);
  const customAwards = view.awards.filter((a) => !a.isChampion);
  const seasonWinners = view.winners.filter((w) => w.season === season);
  const championWinner = seasonWinners.find((w) => w.awardId === champion?.id) ?? null;
  const missing = new Set(view.missingChampionSeasons);

  async function removeSeason(): Promise<void> {
    if (!window.confirm(`Remove the season ${season}?`)) return;
    const ok = await perform(() => removeAwardSeasonAction(leagueId, season));
    if (ok) setSeason(view.seasons.find((s) => s.season !== season)?.season ?? '');
  }

  return (
    <div className="space-y-4">
      {readOnly ? (
        <p className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
          Finish setting up the league to record awards.
        </p>
      ) : view.missingChampionSeasons.length > 0 ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          No League Champion entered for{' '}
          {view.missingChampionSeasons.map((name, i) => (
            <span key={name}>
              {i > 0 ? ', ' : ''}
              <button type="button" className="font-semibold underline" onClick={() => openSeason(name)}>
                {name}
              </button>
            </span>
          ))}
          .
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      <div role="tablist" className="flex gap-1 border-b border-gray-200">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${
              tab === key ? 'border-brand-600 text-brand-700' : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'season' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            {view.seasons.length > 0 ? (
              <div className="flex items-end gap-2">
                <label className="block text-sm font-medium text-gray-700">
                  Season
                  <select
                    value={season}
                    onChange={(e) => setSeason(e.target.value)}
                    className="mt-1 block rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900"
                  >
                    {view.seasons.map((s) => (
                      <option key={s.season} value={s.season}>
                        {s.season}
                        {s.isCurrent ? ' (current)' : ''}
                        {missing.has(s.season) ? ' — no champion' : ''}
                        {s.addedHere ? ' · Added here' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                {seasonInfo?.addedHere && !seasonInfo.hasWinners ? (
                  <button
                    type="button"
                    aria-label={`Remove the season ${season}`}
                    className={`${smallButton} mb-1.5`}
                    disabled={readOnly}
                    onClick={() => void removeSeason()}
                  >
                    ✕
                  </button>
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-gray-500">No seasons yet. Add one to record its champion.</p>
            )}
            <AddSeasonForm leagueId={leagueId} readOnly={readOnly} perform={perform} onAdded={setSeason} />
          </div>

          {season ? (
            <>
              <ChampionCard
                key={`champion-${season}-${championWinner?.updatedAt ?? ''}`}
                leagueId={leagueId}
                season={season}
                isCurrent={seasonInfo?.isCurrent ?? false}
                champion={championWinner}
                teams={view.teams}
                readOnly={readOnly}
                perform={perform}
              />
              {customAwards.length === 0 ? (
                <p className="text-sm text-gray-500">
                  No other awards yet.{' '}
                  <button
                    type="button"
                    className="font-semibold text-brand-700 hover:underline"
                    disabled={readOnly}
                    onClick={() => setTab('types')}
                  >
                    Add MVP, Cy Young and more under Award types →
                  </button>
                </p>
              ) : null}
              {customAwards.map((award) => (
                <AwardWinnersCard
                  key={`${award.id}-${season}`}
                  leagueId={leagueId}
                  award={award}
                  season={season}
                  winners={seasonWinners.filter((w) => w.awardId === award.id)}
                  teams={view.teams}
                  players={view.players}
                  readOnly={readOnly}
                  perform={perform}
                />
              ))}
            </>
          ) : null}
        </div>
      ) : null}

      {tab === 'history' ? (
        <AwardHistoryTable seasons={view.seasons} awards={view.awards} winners={view.winners} onOpenSeason={openSeason} />
      ) : null}

      {tab === 'types' ? (
        <AwardTypesPanel leagueId={leagueId} awards={view.awards} readOnly={readOnly} perform={perform} />
      ) : null}
    </div>
  );
}
