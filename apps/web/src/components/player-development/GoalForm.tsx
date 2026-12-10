'use client';

import type { JSX } from 'react';
import { useId, useState } from 'react';
import { GOAL_CATEGORIES, GOAL_STAT_METRICS, type GoalCategory, type GoalMetricKey } from '@baseball/shared';
import { BUTTON, FIELD, GENERIC_ERROR, PRIMARY_BUTTON } from './ui';

export interface GoalFormValues {
  title: string;
  details: string | null;
  category: GoalCategory;
  metric: GoalMetricKey | null;
  targetValue: number | null;
  targetDate: string | null;
}

interface Props {
  mode: 'season' | 'personal';
  initial?: Partial<GoalFormValues>;
  /** Saves the goal; resolves to an error message, or null when saved. */
  onSubmit: (values: GoalFormValues) => Promise<string | null>;
  onCancel: () => void;
}

const metricOf = (key: GoalMetricKey | '') => GOAL_STAT_METRICS.find((metric) => metric.key === key);

/** A percent metric is typed as a percent (20) and stored as a fraction (0.2). */
function targetToText(metric: GoalMetricKey | null | undefined, target: number | null | undefined): string {
  if (target === null || target === undefined) return '';
  return metricOf(metric ?? '')?.format === 'pct' ? String(Math.round(target * 10000) / 100) : String(target);
}

export function GoalForm({ mode, initial, onSubmit, onCancel }: Props): JSX.Element {
  const id = useId();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [details, setDetails] = useState(initial?.details ?? '');
  const [category, setCategory] = useState<GoalCategory>(initial?.category ?? 'hitting');
  const [metric, setMetric] = useState<GoalMetricKey | ''>(initial?.metric ?? '');
  const [target, setTarget] = useState(targetToText(initial?.metric, initial?.targetValue));
  const [targetDate, setTargetDate] = useState(initial?.targetDate ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    let targetValue: number | null = null;
    if (mode === 'season' && metric) {
      const typed = Number(target);
      if (target.trim() === '' || !Number.isFinite(typed)) {
        setError('A stat goal needs both a stat and a target.');
        return;
      }
      targetValue = metricOf(metric)?.format === 'pct' ? typed / 100 : typed;
    }
    setSaving(true);
    try {
      const message = await onSubmit({
        title: title.trim(),
        details: details.trim() === '' ? null : details,
        category,
        metric: mode === 'season' && metric ? metric : null,
        targetValue,
        targetDate: mode === 'personal' && targetDate ? targetDate : null,
      });
      if (message) setError(message);
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2 border border-gray-200 rounded-lg p-3 bg-gray-50">
      <div>
        <label htmlFor={`${id}-title`} className="block text-xs font-medium text-gray-600 mb-1">Goal</label>
        <input id={`${id}-title`} className={FIELD} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div>
        <label htmlFor={`${id}-details`} className="block text-xs font-medium text-gray-600 mb-1">Details (optional)</label>
        <textarea id={`${id}-details`} className={FIELD} rows={2} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
      </div>
      {mode === 'season' ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label htmlFor={`${id}-category`} className="block text-xs font-medium text-gray-600 mb-1">Category</label>
            <select id={`${id}-category`} className={FIELD} value={category} onChange={(e) => setCategory(e.target.value as GoalCategory)}>
              {GOAL_CATEGORIES.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-metric`} className="block text-xs font-medium text-gray-600 mb-1">Track a stat</label>
            <select id={`${id}-metric`} className={FIELD} value={metric} onChange={(e) => setMetric(e.target.value as GoalMetricKey | '')}>
              <option value="">No stat</option>
              {GOAL_STAT_METRICS.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
            </select>
          </div>
          {metric && (
            <div>
              <label htmlFor={`${id}-target`} className="block text-xs font-medium text-gray-600 mb-1">
                Target{metricOf(metric)?.format === 'pct' ? ' (%)' : ''}
              </label>
              <input id={`${id}-target`} className={FIELD} inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
            </div>
          )}
        </div>
      ) : (
        <div>
          <label htmlFor={`${id}-date`} className="block text-xs font-medium text-gray-600 mb-1">Target date (optional)</label>
          <input id={`${id}-date`} type="date" className={FIELD} value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className={PRIMARY_BUTTON} disabled={saving || title.trim() === ''}>{saving ? 'Saving…' : 'Save goal'}</button>
        <button type="button" className={BUTTON} onClick={onCancel} disabled={saving}>Cancel</button>
      </div>
    </form>
  );
}
