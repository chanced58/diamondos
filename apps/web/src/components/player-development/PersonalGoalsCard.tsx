'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import Link from 'next/link';
import { formatDate, type GoalStatus, type PersonalGoal, type PlayerDevelopment } from '@baseball/shared';
import {
  createPersonalGoalAction,
  deletePersonalGoalAction,
  restorePersonalGoalAction,
  setPersonalGoalsHiddenAction,
  updatePersonalGoalAction,
} from '@/app/(app)/teams/[teamId]/roster/[playerId]/development-actions';
import { GoalForm, type GoalFormValues } from './GoalForm';
import { useUndo } from './use-undo';
import { CARD, LINK_BUTTON, PRIMARY_BUTTON, STATUS_LABELS, GENERIC_ERROR, attempt } from './ui';

export interface AccountTeam {
  teamId: string;
  teamName: string;
  hidden: boolean;
}

interface Props {
  firstName: string;
  playerUserId: string;
  /** The roster page this card sits on; null on the account page. */
  scope: { teamId: string; playerId: string } | null;
  data: PlayerDevelopment['personalGoals'];
  /** Account page only: every team of the player, each with its own hide switch. */
  teams?: AccountTeam[];
  onChanged: () => Promise<void> | void;
}

function Switch({ label, checked, disabled, onToggle }: { label: string; checked: boolean; disabled: boolean; onToggle: () => void }): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-brand-600' : 'bg-gray-300'}`}
    >
      <span className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${checked ? 'translate-x-4' : 'translate-x-0.5'}`} />
    </button>
  );
}

export function PersonalGoalsCard({ firstName, playerUserId, scope, data, teams, onChanged }: Props): JSX.Element | null {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { offerUndo, notice } = useUndo();
  const account = teams !== undefined;

  // Hidden from this team and the viewer is not the player: nothing to show.
  if (!account && data.state === 'hidden' && !data.canHide) return null;

  if (data.state === 'no_login') {
    return (
      <section className={CARD} aria-label="Personal goals">
        <h3 className="text-sm font-semibold text-gray-900 mb-1">Personal goals</h3>
        <p className="text-sm text-gray-500">{`Personal goals appear once ${firstName} accepts their invitation.`}</p>
      </section>
    );
  }

  const scopeIds = scope ?? {};

  async function run(action: () => Promise<string | null>): Promise<string | null> {
    setBusy(true);
    setError(null);
    try {
      const message = await action();
      if (!message) await onChanged();
      return message;
    } catch {
      return GENERIC_ERROR;
    } finally {
      setBusy(false);
    }
  }

  const create = (values: GoalFormValues) =>
    attempt(() => createPersonalGoalAction({ ...scopeIds, playerUserId, title: values.title, details: values.details, targetDate: values.targetDate }));

  async function add(values: GoalFormValues): Promise<string | null> {
    const message = await run(() => create(values));
    if (!message) setAdding(false);
    return message;
  }

  async function edit(goal: PersonalGoal, values: GoalFormValues): Promise<string | null> {
    const message = await run(() =>
      attempt(() =>
        updatePersonalGoalAction({
          ...scopeIds, playerUserId, goalId: goal.id, expectedUpdatedAt: goal.updatedAt,
          title: values.title, details: values.details, targetDate: values.targetDate,
        }),
      ),
    );
    if (!message) setEditingId(null);
    return message;
  }

  async function setStatus(goal: PersonalGoal, status: GoalStatus) {
    const message = await run(() =>
      attempt(() => updatePersonalGoalAction({ ...scopeIds, playerUserId, goalId: goal.id, expectedUpdatedAt: goal.updatedAt, status })),
    );
    if (message) setError(message);
  }

  async function remove(goal: PersonalGoal) {
    const message = await run(() => attempt(() => deletePersonalGoalAction({ ...scopeIds, playerUserId, goalId: goal.id })));
    if (message) {
      setError(message);
      return;
    }
    offerUndo({
      label: `Deleted “${goal.title}”.`,
      // Brings back the deleted goal itself: same id and status, its notes still on it.
      restore: () => run(() => attempt(() => restorePersonalGoalAction({ ...scopeIds, playerUserId, goalId: goal.id }))),
    });
  }

  async function setHidden(teamId: string, hidden: boolean) {
    const message = await run(() => attempt(() => setPersonalGoalsHiddenAction({ ...scopeIds, playerUserId, teamId, hidden })));
    if (message) setError(message);
  }

  const accountHref = !account && scope ? (data.canHide ? '/players/me/goals' : data.canAdd ? `/players/profile/${playerUserId}/goals` : null) : null;
  const title = data.canHide || account ? 'Personal goals' : `Personal goals (shared by ${firstName})`;

  return (
    <section className={CARD} aria-label="Personal goals">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {data.canAdd && !adding && (
          <button type="button" className={PRIMARY_BUTTON} onClick={() => setAdding(true)}>+ Add personal goal</button>
        )}
      </div>

      {!account && data.canHide && scope && (
        <label className="mb-3 flex items-center gap-2 text-sm text-gray-700">
          <Switch label="Hide from this team" checked={data.hidden} disabled={busy} onToggle={() => setHidden(scope.teamId, !data.hidden)} />
          Hide from this team
        </label>
      )}

      {adding && <div className="mb-3"><GoalForm mode="personal" onSubmit={add} onCancel={() => setAdding(false)} /></div>}

      {data.goals.length === 0 && !adding && <p className="text-sm text-gray-500">No personal goals yet.</p>}

      <ul className="space-y-3">
        {data.goals.map((goal) => (
          <li key={goal.id} className="border-b border-gray-100 last:border-0 pb-3 last:pb-0">
            {editingId === goal.id ? (
              <GoalForm
                mode="personal"
                initial={{ title: goal.title, details: goal.details, targetDate: goal.targetDate }}
                onSubmit={(values) => edit(goal, values)}
                onCancel={() => setEditingId(null)}
              />
            ) : (
              <>
                <p className="text-sm font-medium text-gray-900">{goal.title}</p>
                <p className="text-xs text-gray-500">
                  {STATUS_LABELS[goal.status]}
                  {goal.targetDate ? ` · by ${formatDate(goal.targetDate, 'UTC')}` : ''}
                </p>
                {goal.details && <p className="mt-1 text-sm text-gray-600 whitespace-pre-line">{goal.details}</p>}
                {goal.canEdit && (
                  <div className="mt-1.5 flex flex-wrap gap-3">
                    <button type="button" className={LINK_BUTTON} disabled={busy} onClick={() => setEditingId(goal.id)}>Edit</button>
                    {goal.status !== 'achieved' && <button type="button" className={LINK_BUTTON} disabled={busy} onClick={() => setStatus(goal, 'achieved')}>Mark achieved</button>}
                    {goal.status !== 'dropped' && <button type="button" className={LINK_BUTTON} disabled={busy} onClick={() => setStatus(goal, 'dropped')}>Drop</button>}
                    {goal.status !== 'active' && <button type="button" className={LINK_BUTTON} disabled={busy} onClick={() => setStatus(goal, 'active')}>Reactivate</button>}
                    <button type="button" className={LINK_BUTTON} disabled={busy} onClick={() => remove(goal)}>Delete</button>
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>

      {account && teams.length > 0 && data.canHide && (
        <div className="mt-4 border-t border-gray-100 pt-3">
          <h4 className="text-sm font-semibold text-gray-900 mb-1">Who sees these goals</h4>
          <p className="text-xs text-gray-500 mb-2">Your teams see your personal goals unless you hide them from a team.</p>
          <ul className="space-y-2">
            {teams.map((team) => (
              <li key={team.teamId} className="flex items-center justify-between gap-2 text-sm text-gray-700">
                <span>{team.teamName}</span>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-gray-500">{team.hidden ? 'Hidden' : 'Shared'}</span>
                  <Switch label={`Hide from ${team.teamName}`} checked={team.hidden} disabled={busy} onToggle={() => setHidden(team.teamId, !team.hidden)} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {accountHref && (
        <p className="mt-3 text-xs">
          <Link href={accountHref} className="text-brand-600 hover:underline">Manage on your goals page →</Link>
        </p>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
      {notice && <div className="mt-2">{notice}</div>}
    </section>
  );
}
