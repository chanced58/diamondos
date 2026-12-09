'use client';

import { useState, type JSX } from 'react';
import type {
  AwardPlayerOption,
  AwardTeamOption,
  LeagueAwardType,
  LeagueAwardWinner,
} from '@/lib/services/league-admin/league-awards';
import { saveAwardWinnerAction } from './actions';
import { primaryButton, secondaryButton, teamFromKey, teamKey, TeamOptions, textInput, type PerformAction } from './award-ui';
import { PlayerPicker } from './PlayerPicker';

/** Add or edit one winner of an award in a season. */
export function WinnerForm({
  leagueId,
  award,
  season,
  winner,
  taken,
  teams,
  players,
  perform,
  onDone,
}: {
  leagueId: string;
  award: LeagueAwardType;
  season: string;
  winner: LeagueAwardWinner | null;
  /** The award's other winners this season, for the duplicate check. */
  taken: LeagueAwardWinner[];
  teams: AwardTeamOption[];
  players: AwardPlayerOption[];
  perform: PerformAction;
  onDone: () => void;
}): JSX.Element {
  const forTeam = award.recipient === 'team';
  const [playerId, setPlayerId] = useState(winner?.playerId ?? '');
  const [team, setTeam] = useState(teamKey(winner?.team ?? null));
  const [note, setNote] = useState(winner?.note ?? '');
  // The version the fields were filled from: a refresh while the form is open must not hide another admin's edit.
  const [openedVersion] = useState(winner?.updatedAt);
  const [busy, setBusy] = useState(false);
  const duplicate = taken.some(
    (w) => w.id !== winner?.id && (forTeam ? team !== '' && teamKey(w.team) === team : playerId !== '' && w.playerId === playerId),
  );
  const ready = (forTeam || playerId !== '') && team !== '' && !duplicate;

  async function save(): Promise<void> {
    const option = teamFromKey(teams, team);
    if (!ready || !option) return;
    setBusy(true);
    const ok = await perform(() =>
      saveAwardWinnerAction({
        leagueId,
        awardId: award.id,
        season,
        playerId: forTeam ? null : playerId,
        team: option.ref,
        note: note.trim(),
        ...(winner ? { id: winner.id, expectedUpdatedAt: openedVersion } : {}),
      }),
    );
    setBusy(false);
    if (ok) onDone();
  }

  return (
    <form
      className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {forTeam ? null : (
        <PlayerPicker
          players={players}
          value={playerId}
          onChange={(p) => {
            setPlayerId(p.playerId);
            setTeam(teamKey(p.seasonTeams[season] ?? p.currentTeam));
          }}
        />
      )}
      {duplicate ? (
        <p className="text-sm text-red-700">
          That {forTeam ? 'team' : 'player'} already has this award for {season}.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-gray-700">
          {forTeam ? 'Team' : 'Team that season'}
          <select value={team} onChange={(e) => setTeam(e.target.value)} className={`mt-1 ${textInput}`}>
            <TeamOptions teams={teams} />
          </select>
        </label>
        <label className="block text-sm font-medium text-gray-700">
          Note <span className="font-normal text-gray-500">(optional)</span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={200}
            placeholder={forTeam ? 'e.g. No ejections all season' : 'e.g. .412, 9 HR, 31 RBI'}
            className={`mt-1 ${textInput}`}
          />
        </label>
      </div>
      <div className="flex gap-2">
        <button type="submit" disabled={!ready || busy} className={primaryButton}>
          Save
        </button>
        <button type="button" className={secondaryButton} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
