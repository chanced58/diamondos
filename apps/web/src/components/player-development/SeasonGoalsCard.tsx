'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import Link from 'next/link';
import {
  GOAL_CATEGORIES,
  GOAL_STAT_METRICS,
  formatGoalMetric,
  type GoalStatus,
  type SeasonGoal,
} from '@baseball/shared';
import {
  createSeasonGoalAction,
  deleteSeasonGoalAction,
  moveSeasonGoalAction,
  updateSeasonGoalAction,
} from '@/app/(app)/teams/[teamId]/roster/[playerId]/development-actions';
import { GoalForm, type GoalFormValues } from './GoalForm';
import { useUndo } from './use-undo';
import { CARD, LINK_BUTTON, PRIMARY_BUTTON, STATUS_LABELS, attempt } from './ui';

interface Props {
  teamId: string;
  playerId: string;
  seasonId: string | null;
  goals: SeasonGoal[];
  canAdd: boolean;
  isCoach: boolean;
  onChanged: () => Promise<void>;
}

function ProgressLine({ goal }: { goal: SeasonGoal }): JSX.Element | null {
  const metric = GOAL_STAT_METRICS.find((candidate) => candidate.key === goal.metric);
  if (!goal.progress || !metric) return null;
  const { current, target, fraction, met } = goal.progress;
  const percent = Math.round((fraction ?? 0) * 100);
  return (
    <div className="mt-1.5">
      <p className="text-sm text-gray-700">
        <span className="text-gray-500">{metric.label}: </span>
        <span>{`${current === null ? '—' : formatGoalMetric(metric, current)} → ${formatGoalMetric(metric, target)}`}</span>
        <span className="text-xs text-gray-500"> · from live stats</span>
      </p>
      <div
        role="progressbar"
        aria-label={`${metric.label} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-1 h-1.5 w-full max-w-xs rounded-full bg-gray-200"
      >
        <div className={`h-1.5 rounded-full ${met ? 'bg-green-500' : 'bg-brand-500'}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export function SeasonGoalsCard({ teamId, playerId, seasonId, goals, canAdd, isCoach, onChanged }: Props): JSX.Element {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { offerUndo, notice } = useUndo();

  async function run(action: () => Promise<string | null>): Promise<string | null> {
    setBusy(true);
    setError(null);
    const message = await action();
    if (!message) await onChanged();
    setBusy(false);
    return message;
  }

  const create = (values: GoalFormValues) =>
    attempt(() =>
      createSeasonGoalAction({
        teamId, playerId, seasonId, title: values.title, details: values.details, category: values.category,
        metric: values.metric, targetValue: values.targetValue,
      }),
    );

  async function add(values: GoalFormValues): Promise<string | null> {
    const message = await run(() => create(values));
    if (!message) setAdding(false);
    return message;
  }

  async function edit(goal: SeasonGoal, values: GoalFormValues): Promise<string | null> {
    const message = await run(() =>
      attempt(() =>
        updateSeasonGoalAction({
          teamId, playerId, goalId: goal.id, expectedUpdatedAt: goal.updatedAt, title: values.title,
          details: values.details, category: values.category, metric: values.metric, targetValue: values.targetValue,
        }),
      ),
    );
    if (!message) setEditingId(null);
    return message;
  }

  async function setStatus(goal: SeasonGoal, status: GoalStatus) {
    const message = await run(() =>
      attempt(() => updateSeasonGoalAction({ teamId, playerId, goalId: goal.id, expectedUpdatedAt: goal.updatedAt, status })),
    );
    if (message) setError(message);
  }

  async function move(goal: SeasonGoal, direction: 'up' | 'down') {
    const message = await run(() => attempt(() => moveSeasonGoalAction({ teamId, playerId, goalId: goal.id, direction })));
    if (message) setError(message);
  }

  async function remove(goal: SeasonGoal) {
    // Undo re-creates the goal as whoever clicks it, so it's offered only when that keeps who set it:
    // a coach on a coach's goal, the player on their own. A coach deleting the player's goal confirms instead.
    const undoable = goal.createdByRole === (isCoach ? 'coach' : 'player');
    if (!undoable && !window.confirm(`Delete “${goal.title}”? This can’t be undone.`)) return;
    const message = await run(() => attempt(() => deleteSeasonGoalAction({ teamId, playerId, goalId: goal.id })));
    if (message) {
      setError(message);
      return;
    }
    if (!undoable) return;
    offerUndo({
      label: `Deleted “${goal.title}”.`,
      restore: () =>
        run(() =>
          create({
            title: goal.title, details: goal.details, category: goal.category, metric: goal.metric,
            targetValue: goal.targetValue, targetDate: null,
          }),
        ),
    });
  }

  return (
    <section className={CARD} aria-label="Season goals">
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="text-sm font-semibold text-gray-900">Season goals</h3>
        {seasonId && canAdd && !adding && (
          <button type="button" className={PRIMARY_BUTTON} onClick={() => setAdding(true)}>+ Add season goal</button>
        )}
      </div>

      {!seasonId && (
        <p className="text-sm text-gray-500">
          Season goals need a season.{' '}
          {isCoach && (
            <Link href={`/teams/${teamId}/admin/seasons`} className="text-brand-600 hover:underline">Set up seasons</Link>
          )}
        </p>
      )}

      {adding && <div className="mb-3"><GoalForm mode="season" onSubmit={add} onCancel={() => setAdding(false)} /></div>}

      {seasonId && goals.length === 0 && !adding && <p className="text-sm text-gray-500">No season goals yet.</p>}

      <ul className="space-y-3">
        {goals.map((goal, index) => {
          const category = GOAL_CATEGORIES.find((option) => option.key === goal.category)?.label ?? goal.category;
          return (
            <li key={goal.id} className="border-b border-gray-100 last:border-0 pb-3 last:pb-0">
              {editingId === goal.id ? (
                <GoalForm
                  mode="season"
                  initial={{ title: goal.title, details: goal.details, category: goal.category, metric: goal.metric, targetValue: goal.targetValue }}
                  onSubmit={(values) => edit(goal, values)}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900">{goal.title}</p>
                      <p className="text-xs text-gray-500">
                        {category} · {STATUS_LABELS[goal.status]}
                        {goal.createdByName ? ` · set by ${goal.createdByName}` : ''}
                      </p>
                    </div>
                  </div>
                  {goal.details && <p className="mt-1 text-sm text-gray-600 whitespace-pre-line">{goal.details}</p>}
                  <ProgressLine goal={goal} />
                  {(goal.canEdit || goal.canDelete) && (
                    <div className="mt-1.5 flex flex-wrap gap-3">
                      {goal.canEdit && (
                        <>
                          <button type="button" className={LINK_BUTTON} disabled={busy} onClick={() => setEditingId(goal.id)}>Edit</button>
                          {goal.status !== 'achieved' && <button type="button" className={LINK_BUTTON} disabled={busy} onClick={() => setStatus(goal, 'achieved')}>Mark achieved</button>}
                          {goal.status !== 'dropped' && <button type="button" className={LINK_BUTTON} disabled={busy} onClick={() => setStatus(goal, 'dropped')}>Drop</button>}
                          {goal.status !== 'active' && <button type="button" className={LINK_BUTTON} disabled={busy} onClick={() => setStatus(goal, 'active')}>Reactivate</button>}
                          <button type="button" className={LINK_BUTTON} disabled={busy || index === 0} aria-label={`Move ${goal.title} up`} onClick={() => move(goal, 'up')}>↑</button>
                          <button type="button" className={LINK_BUTTON} disabled={busy || index === goals.length - 1} aria-label={`Move ${goal.title} down`} onClick={() => move(goal, 'down')}>↓</button>
                        </>
                      )}
                      {goal.canDelete && <button type="button" className={LINK_BUTTON} disabled={busy} onClick={() => remove(goal)}>Delete</button>}
                    </div>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
      {notice && <div className="mt-2">{notice}</div>}
    </section>
  );
}
