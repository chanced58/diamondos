'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { MAX_PLAYER_PRO_GRACE_DAYS, PLAN_STATUSES, PLAN_TIERS, type PlanRecord } from '@baseball/shared';
import { setPlanAction } from '../actions';
import { planDraft, planSummary } from './plan-draft';

const SELECT = 'text-sm border border-gray-300 rounded-lg px-2 py-1';

function label(value: string): string {
  return (value.charAt(0).toUpperCase() + value.slice(1)).replace('_', ' ');
}

/** A league's or organization's plan, with Change (platform admin organization and league pages). */
export function PlanControl({
  entityType,
  entityId,
  entityLabel,
  current,
}: {
  entityType: 'league' | 'organization';
  entityId: string;
  entityLabel: string;
  current: PlanRecord | null;
}): JSX.Element {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [tier, setTier] = useState<string>(() => planDraft(current).tier);
  const [status, setStatus] = useState<string>(() => planDraft(current).status);
  const [includesPlayerPro, setIncludesPlayerPro] = useState<boolean>(() => planDraft(current).includesPlayerPro);
  const [graceDays, setGraceDays] = useState<string>(() => String(planDraft(current).playerProGraceDays));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const message = await setPlanAction({
        entityType,
        entityId,
        tier,
        status,
        includesPlayerPro,
        // A blank or non-number field is refused by the plan schema with a readable message.
        playerProGraceDays: graceDays.trim() === '' ? Number.NaN : Number(graceDays),
      });
      if (message) {
        setError(message);
        return;
      }
      setEditing(false);
      router.refresh();
    } catch (thrown) {
      console.error(`[admin-organizations] set plan failed ${entityType}=${entityId}:`, thrown);
      setError('Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <div className="flex items-center gap-3 text-sm">
        <span className="text-gray-900">
          {planSummary(current)}
        </span>
        <button
          type="button"
          onClick={() => {
            const draft = planDraft(current);
            setTier(draft.tier);
            setStatus(draft.status);
            setIncludesPlayerPro(draft.includesPlayerPro);
            setGraceDays(String(draft.playerProGraceDays));
            setEditing(true);
          }}
          className="text-brand-700 hover:underline"
          aria-label={`Change the plan of ${entityLabel}`}
        >
          Change
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Tier" value={tier} onChange={(event) => setTier(event.target.value)} className={SELECT}>
          {PLAN_TIERS.map((value) => (
            <option key={value} value={value}>{label(value)}</option>
          ))}
        </select>
        <select aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)} className={SELECT}>
          {PLAN_STATUSES.map((value) => (
            <option key={value} value={value}>{label(value)}</option>
          ))}
        </select>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-2 text-gray-700">
          <input
            type="checkbox"
            checked={includesPlayerPro}
            onChange={(event) => setIncludesPlayerPro(event.target.checked)}
          />
          Includes Player Pro for every rostered player
        </label>
        {includesPlayerPro && (
          <label className="flex items-center gap-2 text-gray-700">
            Grace days
            <input
              type="number"
              min={0}
              max={MAX_PLAYER_PRO_GRACE_DAYS}
              step={1}
              value={graceDays}
              onChange={(event) => setGraceDays(event.target.value)}
              className={`${SELECT} w-20`}
            />
          </label>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className="text-sm font-medium px-3 py-1 rounded-lg bg-brand-700 text-white hover:bg-brand-800 disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            setEditing(false);
            setError(null);
          }}
          className="text-sm text-gray-600 hover:underline"
        >
          Cancel
        </button>
      </div>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}
