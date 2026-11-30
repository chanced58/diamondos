'use client';

import type { JSX } from 'react';
import type { ScheduleDraftView } from '@/lib/services/league-schedule/schedule-drafts';
import { BLOCKING_LABELS, FLAG_LABELS, type DateGroup, type DisplayGame } from './draft-display';
import { BLOCKING_BADGE, BUTTON, DANGER, FLAG_BADGE } from './schedule-styles';

interface DraftGameListProps {
  groups: DateGroup[];
  unplaced: ScheduleDraftView['unplaced'];
  teamNames: Map<string, string>;
  canEdit: boolean;
  /** Label unplaced matchups same- or cross-division (division-weighted settings). */
  showDivisions: boolean;
  busyGameId: string | null;
  /** Another action is running: every row's buttons wait. */
  disabled: boolean;
  onEdit: (game: DisplayGame) => void;
  onRemove: (game: DisplayGame) => void;
  onPlace: (teamA: string, teamB: string) => void;
}

function GameRow({
  display,
  teamNames,
  canEdit,
  busy,
  disabled,
  onEdit,
  onRemove,
}: {
  display: DisplayGame;
  teamNames: Map<string, string>;
  canEdit: boolean;
  /** This row is being removed. */
  busy: boolean;
  disabled: boolean;
  onEdit: () => void;
  onRemove: () => void;
}): JSX.Element {
  const { game } = display;
  const away = teamNames.get(game.awayTeamId) ?? 'Unknown team';
  const home = teamNames.get(game.homeTeamId) ?? 'Unknown team';
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm">
      <span className="w-24 shrink-0 tabular-nums text-gray-700">{display.timeLabel}</span>
      <span className="w-48 shrink-0 text-gray-600">{display.fieldLabel}</span>
      <span className="flex-1 min-w-[10rem] text-gray-900">
        {away} @ {home}
      </span>
      <span className="flex flex-wrap gap-1">
        {game.check.blocking ? (
          <span className={BLOCKING_BADGE}>{BLOCKING_LABELS[game.check.blocking]}</span>
        ) : null}
        {game.check.flags.map((flag) => (
          <span key={flag} className={FLAG_BADGE}>
            {FLAG_LABELS[flag]}
          </span>
        ))}
      </span>
      {canEdit ? (
        <span className="flex gap-2">
          <button type="button" onClick={onEdit} disabled={disabled} className={BUTTON}>
            Edit
          </button>
          <button type="button" onClick={onRemove} disabled={disabled} className={DANGER}>
            {busy ? 'Removing…' : 'Remove'}
          </button>
        </span>
      ) : null}
    </li>
  );
}

/** The draft's games by local date in each field's zone, then the matchups not placed. */
export function DraftGameList({
  groups,
  unplaced,
  teamNames,
  canEdit,
  showDivisions,
  busyGameId,
  disabled,
  onEdit,
  onRemove,
  onPlace,
}: DraftGameListProps): JSX.Element {
  return (
    <div className="space-y-4">
      {groups.length === 0 ? (
        <p className="text-sm text-gray-500">The draft has no games.</p>
      ) : (
        groups.map((group) => (
          <section key={group.date} className="rounded-lg border border-gray-200 bg-white">
            <h3 className="border-b border-gray-100 px-3 py-1.5 text-sm font-semibold text-gray-900">
              {group.heading}
            </h3>
            <ul className="divide-y divide-gray-100">
              {group.games.map((display) => (
                <GameRow
                  key={display.game.id}
                  display={display}
                  teamNames={teamNames}
                  canEdit={canEdit}
                  busy={busyGameId === display.game.id}
                  disabled={disabled}
                  onEdit={() => onEdit(display)}
                  onRemove={() => onRemove(display)}
                />
              ))}
            </ul>
          </section>
        ))
      )}

      {unplaced.length > 0 ? (
        <section className="rounded-lg border border-amber-200 bg-white">
          <h3 className="border-b border-amber-200 px-3 py-1.5 text-sm font-semibold text-amber-800">
            Not placed ({unplaced.length})
          </h3>
          <ul className="divide-y divide-gray-100">
            {unplaced.map((matchup, index) => (
              <li
                key={`${matchup.teamA}-${matchup.teamB}-${index}`}
                className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm"
              >
                <span className="flex-1 text-gray-900">
                  {teamNames.get(matchup.teamA) ?? 'Unknown team'} vs{' '}
                  {teamNames.get(matchup.teamB) ?? 'Unknown team'}
                  {showDivisions ? (
                    <span className="text-gray-500">
                      {' '}
                      ({matchup.sameDivision ? 'same division' : 'cross-division'})
                    </span>
                  ) : null}
                </span>
                {canEdit ? (
                  <button
                    type="button"
                    onClick={() => onPlace(matchup.teamA, matchup.teamB)}
                    disabled={disabled}
                    className={BUTTON}
                  >
                    Place
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
