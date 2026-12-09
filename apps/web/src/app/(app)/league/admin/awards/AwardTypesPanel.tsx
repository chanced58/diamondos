'use client';

import { useState, type JSX } from 'react';
import { COMMON_AWARD_NAMES, LEAGUE_CHAMPION_AWARD_NAME, MAX_LEAGUE_AWARDS, type AwardRecipient } from '@baseball/shared';
import type { LeagueAwardType } from '@/lib/services/league-admin/league-awards';
import { deleteLeagueAwardAction, moveLeagueAwardAction, saveLeagueAwardAction } from './actions';
import { Card, primaryButton, RecipientBadge, secondaryButton, smallButton, textInput, type PerformAction } from './award-ui';

/** The league's award types: the built-in champion, then its own awards with add, edit, reorder and delete. */
export function AwardTypesPanel({
  leagueId,
  awards,
  readOnly,
  perform,
}: {
  leagueId: string;
  awards: LeagueAwardType[];
  readOnly: boolean;
  perform: PerformAction;
}): JSX.Element {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const custom = awards.filter((a) => !a.isChampion);
  const suggestions = COMMON_AWARD_NAMES.filter((name) => !custom.some((a) => a.name.toLowerCase() === name.toLowerCase()));
  const locked = readOnly || busy || editing !== null;

  async function act(action: () => Promise<string | null>): Promise<void> {
    setBusy(true);
    await perform(action);
    setBusy(false);
  }

  function remove(award: LeagueAwardType): void {
    const count = award.winnerCount;
    const warn = count > 0 ? ` Its ${count} winner${count === 1 ? '' : 's'} will be removed too.` : '';
    if (!window.confirm(`Delete the ${award.name} award?${warn} This can't be undone.`)) return;
    void act(() => deleteLeagueAwardAction(leagueId, award.id));
  }

  const form = (award: LeagueAwardType | null) => (
    <AwardTypeForm
      leagueId={leagueId}
      award={award}
      others={custom.filter((a) => a.id !== award?.id)}
      suggestions={award ? [] : suggestions}
      perform={perform}
      onDone={() => setEditing(null)}
    />
  );

  return (
    <Card title="Award types" subtitle="The awards your league gives each season, in the order they're listed.">
      <ul className="divide-y divide-gray-100">
        <li className="flex flex-wrap items-center gap-2 py-2">
          <span className="font-medium text-gray-900">🏆 {LEAGUE_CHAMPION_AWARD_NAME}</span>
          <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-800">Built in</span>
          <RecipientBadge recipient="team" />
          <span className="text-sm text-gray-500">Every season</span>
        </li>
        {custom.map((award, index) =>
          editing === award.id ? (
            <li key={award.id} className="py-2">
              {form(award)}
            </li>
          ) : (
            <li key={award.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <span className="font-medium text-gray-900">{award.name}</span> <RecipientBadge recipient={award.recipient} />
                <span className="text-sm text-gray-500">
                  {' '}
                  ·{' '}
                  {award.winnerCount === 0
                    ? 'never awarded'
                    : `${award.winnerCount} winner${award.winnerCount === 1 ? '' : 's'}`}
                </span>
                {award.description ? <p className="text-sm text-gray-600">{award.description}</p> : null}
              </div>
              <div className="flex gap-1">
                <button
                  type="button"
                  aria-label={`Move up ${award.name}`}
                  className={smallButton}
                  disabled={locked || index === 0}
                  onClick={() => void act(() => moveLeagueAwardAction(leagueId, award.id, 'up'))}
                >
                  ▲
                </button>
                <button
                  type="button"
                  aria-label={`Move down ${award.name}`}
                  className={smallButton}
                  disabled={locked || index === custom.length - 1}
                  onClick={() => void act(() => moveLeagueAwardAction(leagueId, award.id, 'down'))}
                >
                  ▼
                </button>
                <button type="button" className={smallButton} disabled={locked} onClick={() => setEditing(award.id)}>
                  Edit
                </button>
                <button type="button" className={smallButton} disabled={locked} onClick={() => remove(award)}>
                  Delete
                </button>
              </div>
            </li>
          ),
        )}
      </ul>

      {editing === 'new' ? (
        form(null)
      ) : editing === null ? (
        <div className="space-y-1">
          <button
            type="button"
            className={primaryButton}
            disabled={readOnly || custom.length >= MAX_LEAGUE_AWARDS}
            onClick={() => setEditing('new')}
          >
            Add award
          </button>
          {custom.length >= MAX_LEAGUE_AWARDS ? (
            <p className="text-xs text-gray-500">A league can have at most {MAX_LEAGUE_AWARDS} awards.</p>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

function AwardTypeForm({
  leagueId,
  award,
  others,
  suggestions,
  perform,
  onDone,
}: {
  leagueId: string;
  award: LeagueAwardType | null;
  others: LeagueAwardType[];
  suggestions: readonly string[];
  perform: PerformAction;
  onDone: () => void;
}): JSX.Element {
  const [name, setName] = useState(award?.name ?? '');
  const [description, setDescription] = useState(award?.description ?? '');
  const [recipient, setRecipient] = useState<AwardRecipient>(award?.recipient ?? 'player');
  // The version the fields were filled from: a refresh while the form is open must not hide another admin's edit.
  const [openedVersion] = useState(award?.updatedAt);
  const [busy, setBusy] = useState(false);
  const hasWinners = (award?.winnerCount ?? 0) > 0;
  const trimmed = name.trim();
  const clash =
    trimmed.toLowerCase() === LEAGUE_CHAMPION_AWARD_NAME.toLowerCase() ||
    others.some((a) => a.name.toLowerCase() === trimmed.toLowerCase());

  async function save(): Promise<void> {
    if (!trimmed || clash) return;
    setBusy(true);
    const ok = await perform(() =>
      saveLeagueAwardAction({
        leagueId,
        name: trimmed,
        description: description.trim(),
        recipient,
        ...(award ? { id: award.id, expectedUpdatedAt: openedVersion } : {}),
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
      {suggestions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1 text-sm text-gray-600">
          Common:
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              className="rounded-full border border-gray-300 bg-white px-2 py-0.5 text-xs text-gray-700 hover:bg-gray-100"
              onClick={() => setName(s)}
            >
              {s}
            </button>
          ))}
        </div>
      ) : null}
      <label className="block text-sm font-medium text-gray-700">
        Award name
        <input
          autoFocus
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          placeholder="e.g. MVP"
          className={`mt-1 ${textInput}`}
        />
      </label>
      {clash ? <p className="text-sm text-red-700">The league already has an award called “{trimmed}”.</p> : null}
      <fieldset>
        <legend className="text-sm font-medium text-gray-700">Given to</legend>
        <div className="mt-1 flex flex-wrap gap-4">
          {(
            [
              ['player', 'A player', 'MVP, Cy Young, Gold Glove'],
              ['team', 'A team', 'Sportsmanship, Best Record'],
            ] as const
          ).map(([value, label, hint]) => (
            <label key={value} className="flex items-start gap-2 text-sm text-gray-700">
              <input
                type="radio"
                name="award-recipient"
                value={value}
                checked={recipient === value}
                disabled={hasWinners}
                onChange={() => setRecipient(value)}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium text-gray-900">{label}</span>
                <span className="block text-xs text-gray-500">e.g. {hint}</span>
              </span>
            </label>
          ))}
        </div>
        {hasWinners ? <p className="mt-1 text-xs text-gray-500">Can&apos;t change once the award has winners.</p> : null}
      </fieldset>
      <label className="block text-sm font-medium text-gray-700">
        Description <span className="font-normal text-gray-500">(optional)</span>
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={200}
          placeholder="e.g. Best pitcher of the regular season"
          className={`mt-1 ${textInput}`}
        />
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={!trimmed || clash || busy} className={primaryButton}>
          {award ? 'Save award' : 'Add award'}
        </button>
        <button type="button" className={secondaryButton} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
