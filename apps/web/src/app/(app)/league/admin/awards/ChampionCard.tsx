'use client';

import { useState, type JSX } from 'react';
import { LEAGUE_CHAMPION_AWARD_NAME } from '@baseball/shared';
import type { AwardTeamOption, LeagueAwardWinner } from '@/lib/services/league-admin/league-awards';
import { clearLeagueChampionAction, setLeagueChampionAction } from './actions';
import {
  Card,
  primaryButton,
  secondaryButton,
  smallButton,
  teamFromKey,
  teamKey,
  TeamOptions,
  textInput,
  type PerformAction,
} from './award-ui';

/** The season's League Champion: enter, change or clear it. */
export function ChampionCard({
  leagueId,
  season,
  isCurrent,
  champion,
  teams,
  readOnly,
  perform,
}: {
  leagueId: string;
  season: string;
  isCurrent: boolean;
  champion: LeagueAwardWinner | null;
  teams: AwardTeamOption[];
  readOnly: boolean;
  perform: PerformAction;
}): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [team, setTeam] = useState(teamKey(champion?.team ?? null));
  const [note, setNote] = useState(champion?.note ?? '');
  const [busy, setBusy] = useState(false);

  const badge = champion ? (
    <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">Entered</span>
  ) : isCurrent ? (
    <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-600">Season in progress</span>
  ) : (
    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Not entered</span>
  );

  async function save(): Promise<void> {
    const option = teamFromKey(teams, team);
    if (!option) return;
    setBusy(true);
    const ok = await perform(() =>
      setLeagueChampionAction({
        leagueId,
        season,
        team: option.ref,
        note: note.trim(),
        ...(champion ? { expectedUpdatedAt: champion.updatedAt } : {}),
      }),
    );
    setBusy(false);
    if (ok) setEditing(false);
  }

  async function clear(): Promise<void> {
    if (!champion) return;
    if (!window.confirm(`Clear the ${season} League Champion?`)) return;
    setBusy(true);
    await perform(() => clearLeagueChampionAction(leagueId, season, champion.updatedAt));
    setBusy(false);
  }

  return (
    <Card
      title={`🏆 ${LEAGUE_CHAMPION_AWARD_NAME}`}
      subtitle="Every season has one. Entered by hand — it isn't taken from the standings."
      badge={badge}
    >
      {editing ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="block text-sm font-medium text-gray-700">
            Champion team
            <select required value={team} onChange={(e) => setTeam(e.target.value)} className={`mt-1 ${textInput}`}>
              <TeamOptions teams={teams} />
            </select>
          </label>
          <label className="block text-sm font-medium text-gray-700">
            Note <span className="font-normal text-gray-500">(optional)</span>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
              placeholder="e.g. Beat the River Hawks 6–4 in the final"
              className={`mt-1 ${textInput}`}
            />
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={!team || busy} className={primaryButton}>
              Save champion
            </button>
            <button type="button" className={secondaryButton} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : champion ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-base font-semibold text-gray-900">{champion.teamName}</p>
            {champion.note ? <p className="text-sm text-gray-600">{champion.note}</p> : null}
          </div>
          <div className="flex gap-1">
            <button
              type="button"
              className={smallButton}
              disabled={readOnly || busy}
              onClick={() => {
                setTeam(teamKey(champion.team));
                setNote(champion.note);
                setEditing(true);
              }}
            >
              Change
            </button>
            <button type="button" className={smallButton} disabled={readOnly || busy} onClick={() => void clear()}>
              Clear
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={primaryButton} disabled={readOnly} onClick={() => setEditing(true)}>
          Enter champion
        </button>
      )}
    </Card>
  );
}
