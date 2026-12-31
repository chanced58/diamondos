'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Feature } from '@baseball/shared';
import { setFeatureOverrideAction } from '../../actions';

type OverrideState = 'follow' | 'on' | 'off';

export interface FeatureOverrideRowData {
  feature: Feature;
  label: string;
  description: string;
  /** False when the app doesn't check the feature yet: shown, but not editable. */
  enforced: boolean;
  enabled: boolean;
  /** `tier`, `league_plan`, `addon`, `override`, `inherited_override` or `none`. */
  source: string;
  sourceName: string | null;
  sourceEntityType: string | null;
  /** Player Pro's source in words for a player who has it; null otherwise. */
  playerProDetail: string | null;
  override: {
    state: 'on' | 'off';
    note: string | null;
    setByName: string | null;
    /** Exactly as Postgres sent it; sent back untouched as the version being edited. */
    updatedAt: string;
  } | null;
}

interface Props {
  entityType: string;
  entityId: string;
  /** The entity's plan tier, for "from Starter tier"; null when it has no plan (a player). */
  tierLabel: string | null;
  row: FeatureOverrideRowData;
}

const STATE_LABELS: Record<OverrideState, string> = { follow: 'Follow plan', on: 'Force on', off: 'Force off' };

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString();
}

function describeSource(row: FeatureOverrideRowData, tierLabel: string | null, entityType: string): string {
  const forced = row.enabled ? 'Force on' : 'Force off';
  switch (row.source) {
    case 'tier':
      // A tournament has no plan: it gives the team this tier itself.
      if (row.sourceEntityType === 'tournament') {
        return [tierLabel, `from tournament ${row.sourceName ?? ''}`.trimEnd()].filter(Boolean).join(', ');
      }
      // A team or league can get its tier from another entity's plan (its league, its organization).
      if (row.sourceEntityType && row.sourceEntityType !== entityType) {
        return row.sourceName
          ? `from ${row.sourceEntityType} ${row.sourceName}'s plan`
          : `from the ${row.sourceEntityType}'s plan`;
      }
      return tierLabel ? `from ${tierLabel} tier` : 'from the plan';
    case 'league_plan':
      return `with every league plan, from ${row.sourceEntityType ?? 'league'} ${row.sourceName ?? ''}`.trimEnd();
    case 'player_pro':
      return row.playerProDetail ?? 'Player Pro';
    case 'addon':
      return `Player Pro add-on on ${row.sourceName ?? 'a plan'}`;
    case 'override': {
      const parts = [`${forced} here`];
      if (row.override?.note) parts.push(`“${row.override.note}”`);
      const who = [row.override?.setByName, row.override ? formatDate(row.override.updatedAt) : '']
        .filter(Boolean)
        .join(', ');
      if (who) parts.push(who);
      return parts.join(' · ');
    }
    case 'inherited_override':
      return `${forced} inherited from ${row.sourceEntityType ?? 'a parent'} ${row.sourceName ?? ''}`.trim();
    default:
      return tierLabel ? `Not in ${tierLabel}` : 'Not in the plan';
  }
}

/** A key that changes whenever the server's override for the row does. */
function overrideVersion(override: FeatureOverrideRowData['override']): string {
  return override ? `${override.state}|${override.updatedAt}` : 'none';
}

const LOST_RESPONSE_MESSAGE =
  'Could not reach the server, so the save may or may not have gone through. The latest is loading; check it before saving again.';

/** One feature of an entity: its state and why, and a control to force it on or off. */
export function FeatureOverrideRow({ entityType, entityId, tierLabel, row }: Props): JSX.Element {
  const router = useRouter();
  const [savedOverride, setSavedOverride] = useState(row.override);
  const savedState: OverrideState = savedOverride?.state ?? 'follow';
  const [state, setState] = useState<OverrideState>(savedState);
  const [note, setNote] = useState(savedOverride?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [seenVersion, setSeenVersion] = useState(overrideVersion(row.override));

  const isDraftOf = (override: FeatureOverrideRowData['override']): boolean => {
    const overrideState: OverrideState = override?.state ?? 'follow';
    return state === overrideState && (state === 'follow' || note === (override?.note ?? ''));
  };
  const changed = !isDraftOf(savedOverride);

  // A refresh brought a different override (another admin, or a save whose response was lost).
  // A clean row, or one whose draft is exactly what the server now holds, takes it as its
  // baseline; a row with an unsaved draft keeps the draft and the version it was drafted
  // against, so its save is refused as stale instead of overwriting the newer change.
  const incomingVersion = overrideVersion(row.override);
  if (!pending && incomingVersion !== seenVersion) {
    setSeenVersion(incomingVersion);
    if (!changed || isDraftOf(row.override)) {
      setSavedOverride(row.override);
      setState(row.override?.state ?? 'follow');
      setNote(row.override?.note ?? '');
    }
  }

  async function save(): Promise<void> {
    setError(null);
    setPending(true);
    try {
      const result = await setFeatureOverrideAction({
        entityType,
        entityId,
        feature: row.feature,
        state,
        note: state === 'follow' ? undefined : note,
        // The version the draft started from, or that it started from no override,
        // so a change another admin saved meanwhile is refused instead of overwritten.
        ...(savedOverride ? { expectedUpdatedAt: savedOverride.updatedAt } : { expectAbsent: true }),
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      // The service returns no version only when the override was cleared (follow).
      const updatedAt = result.data.updatedAt;
      if (state !== 'follow' && !updatedAt) {
        setError('Saved, but the new version was not returned. Reload the page before editing again.');
        router.refresh();
        return;
      }
      setSavedOverride(
        state === 'follow' || !updatedAt
          ? null
          : { state, note: note || null, setByName: savedOverride?.setByName ?? null, updatedAt },
      );
      if (state === 'follow') setNote('');
      router.refresh();
    } catch {
      setError(LOST_RESPONSE_MESSAGE);
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  const sourceText = describeSource({ ...row, override: savedOverride ?? row.override }, tierLabel, entityType);

  return (
    <div className="flex flex-wrap items-start gap-x-6 gap-y-2 px-4 py-3 border-t border-gray-100 first:border-0">
      <div className="min-w-[14rem] flex-1">
        <p className="font-medium text-gray-900">
          {row.label}{' '}
          <span className={row.enabled ? 'text-green-700' : 'text-red-600'}>{row.enabled ? '✓ on' : '✗ off'}</span>
        </p>
        <p className="text-xs text-gray-500">{sourceText}</p>
        {!row.enforced && <p className="text-xs font-medium text-gray-600">Not enforced yet</p>}
        {error && (
          <p role="alert" className="text-xs text-red-600 mt-1">
            {error}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={`${row.label} override`}
          value={state}
          disabled={pending || !row.enforced}
          onChange={(event) => setState(event.target.value as OverrideState)}
          className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm bg-white text-gray-900"
        >
          {(Object.keys(STATE_LABELS) as OverrideState[]).map((key) => (
            <option key={key} value={key}>
              {STATE_LABELS[key]}
            </option>
          ))}
        </select>
        {state !== 'follow' && (
          <input
            type="text"
            aria-label={`${row.label} note`}
            placeholder="Note (optional)"
            maxLength={500}
            value={note}
            disabled={pending || !row.enforced}
            onChange={(event) => setNote(event.target.value)}
            className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm w-56 bg-white text-gray-900"
          />
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={pending || !changed || !row.enforced}
          className="bg-brand-700 text-white text-sm font-semibold px-3 py-1.5 rounded-lg hover:bg-brand-800 disabled:opacity-50 transition-colors"
        >
          {pending ? '…' : 'Save'}
        </button>
      </div>
    </div>
  );
}
