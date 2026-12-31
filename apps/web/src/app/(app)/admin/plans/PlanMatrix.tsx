'use client';

import type { JSX } from 'react';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { APP_TIERS, PLAN_NAMES, type Feature, type FeatureCatalogEntry } from '@baseball/shared';
import type { MatrixTier } from '@/lib/services/plan-features/entity-features';
import type { AuditEntry, PlanMatrix as PlanMatrixData } from '@/lib/services/plan-features/plan-matrix';
import { previewTierFeatureRemovalAction, setTierFeatureAction } from './actions';

type Tier = MatrixTier;

const TIERS: ReadonlyArray<{ key: Tier; label: string }> = APP_TIERS.map((key) => ({ key, label: PLAN_NAMES[key] }));
const CATEGORY_LABELS: Record<string, string> = {
  scoring: 'Scoring',
  stats: 'Stats',
  roster: 'Roster',
  communication: 'Communication',
  practice: 'Practices',
  compliance: 'Compliance',
  league: 'League',
  player: 'Player',
};
const TH = 'px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide';

interface PendingRemoval {
  tier: Tier;
  feature: Feature;
  label: string;
  affected: number;
  graceDays: number | null;
}

const cellKey = (tier: Tier, feature: string): string => `${tier}:${feature}`;

/** Each feature a lower tier has and a higher tier lacks, keyed by the higher tier's cell. */
function warningTitles(tiers: Record<Tier, Feature[]>): Map<string, string> {
  const titles = new Map<string, string>();
  TIERS.forEach((lower, index) => {
    for (const feature of tiers[lower.key]) {
      for (const higher of TIERS.slice(index + 1)) {
        if (tiers[higher.key].includes(feature)) continue;
        titles.set(cellKey(higher.key, feature), `Included in ${lower.label} but not in ${higher.label}`);
      }
    }
  });
  return titles;
}

function describeAudit(entry: AuditEntry): string {
  const tier = entry.tier ? PLAN_NAMES[entry.tier] : '';
  const target = entry.entityName ?? entry.entityType ?? 'an entity';
  switch (entry.action) {
    case 'tier_feature_added':
      return `Added ${entry.featureLabel} to ${tier}`;
    case 'tier_feature_removed':
      return `Removed ${entry.featureLabel} from ${tier}`;
    case 'override_set':
      return `Turned ${entry.featureLabel} ${entry.enabled ? 'on' : 'off'} for ${target}`;
    case 'override_cleared':
      return `Cleared the ${entry.featureLabel} override for ${target}`;
  }
}

const featureLabels = (matrix: PlanMatrixData, keys: Feature[]): string =>
  matrix.features
    .filter((entry) => keys.includes(entry.key))
    .map((entry) => entry.label)
    .join(', ');

const LOST_RESPONSE_MESSAGE = 'Could not reach the server. The latest is loading; check this box before trying again.';

/** A key that changes whenever the server's tier map does. */
const tiersVersion = (tiers: Record<Tier, Feature[]>): string =>
  JSON.stringify(TIERS.map((tier) => [...tiers[tier.key]].sort()));

/** The Plans & features matrix: a checkbox per feature and tier, saved as it is clicked. */
export function PlanMatrix({ matrix }: { matrix: PlanMatrixData }): JSX.Element {
  const router = useRouter();
  const [tiers, setTiers] = useState<Record<Tier, Feature[]>>(matrix.tiers);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<PendingRemoval | null>(null);
  // The cell whose request (a save or a removal preview) is out; one at a time.
  const [inFlight, setInFlight] = useState<string | null>(null);
  const [seenVersion, setSeenVersion] = useState(tiersVersion(matrix.tiers));

  // A refresh brought another tier map (another admin, or a save whose response was lost):
  // take it once no request or confirmation is open.
  const incomingVersion = tiersVersion(matrix.tiers);
  if (inFlight === null && pending === null && incomingVersion !== seenVersion) {
    setSeenVersion(incomingVersion);
    setTiers(matrix.tiers);
  }

  const warnings = warningTitles(tiers);
  const categories = [...new Set(matrix.features.map((entry) => entry.category))];
  const busy = inFlight !== null;

  function setError(key: string, message: string | null): void {
    setErrors((current) => {
      const next = { ...current };
      if (message) next[key] = message;
      else delete next[key];
      return next;
    });
  }

  /** Runs one cell's request, holding every cell until it ends, thrown requests included. */
  async function runRequest(key: string, request: () => Promise<void>): Promise<void> {
    setError(key, null);
    setInFlight(key);
    try {
      await request();
    } catch {
      // The save may have committed before its response was lost: reload before a retry.
      setError(key, LOST_RESPONSE_MESSAGE);
      router.refresh();
    } finally {
      setInFlight(null);
    }
  }

  function save(tier: Tier, feature: Feature, included: boolean): Promise<void> {
    const key = cellKey(tier, feature);
    return runRequest(key, async () => {
      const result = await setTierFeatureAction({ tier, feature, included });
      if (!result.ok) {
        setError(key, result.error);
        return;
      }
      setTiers((current) => ({
        ...current,
        [tier]: included ? [...current[tier], feature] : current[tier].filter((existing) => existing !== feature),
      }));
      router.refresh();
    });
  }

  function startRemoval(tier: Tier, feature: Feature, label: string): Promise<void> {
    const key = cellKey(tier, feature);
    return runRequest(key, async () => {
      const result = await previewTierFeatureRemovalAction({ tier, feature });
      if (!result.ok) {
        setError(key, result.error);
        return;
      }
      setPending({ tier, feature, label, ...result.data });
    });
  }

  function toggle(tier: Tier, entry: FeatureCatalogEntry, included: boolean): void {
    // A feature the app doesn't check yet can't be moved (the server refuses it too).
    if (busy || pending || !entry.enforced) return;
    const { key: feature, label } = entry;
    void (included ? startRemoval(tier, feature, label) : save(tier, feature, true));
  }

  function confirmRemoval(): void {
    if (!pending || busy) return;
    const { tier, feature } = pending;
    setPending(null);
    void save(tier, feature, false);
  }

  return (
    <div>
      {pending && (
        <div role="alertdialog" aria-label="Confirm removal" className="mb-6 bg-white border border-red-200 rounded-xl p-5">
          <p className="font-semibold text-gray-900">
            Remove {pending.label} from {PLAN_NAMES[pending.tier]}?
          </p>
          <p className="text-sm text-gray-700 mt-1">
            {pending.affected} {pending.affected === 1 ? 'customer loses' : 'customers lose'} it.
          </p>
          {pending.graceDays ? (
            <p className="text-sm text-gray-700 mt-1">
              Their players keep Player Pro for up to {pending.graceDays} days of grace.
            </p>
          ) : null}
          <div className="flex gap-2 mt-4">
            <button
              type="button"
              onClick={confirmRemoval}
              className="bg-red-600 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-red-700 transition-colors"
            >
              Remove
            </button>
            <button
              type="button"
              onClick={() => setPending(null)}
              className="bg-white border border-gray-300 text-gray-700 text-sm font-semibold px-4 py-2 rounded-lg hover:bg-gray-50 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {matrix.leaguePlanFeatures.length > 0 && (
        <p className="text-sm text-gray-600 mb-3">
          Every paid league and organization plan also includes: {featureLabels(matrix, matrix.leaguePlanFeatures)}.
        </p>
      )}

      <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left">
              <th className={TH}>Feature</th>
              {TIERS.map((tier) => (
                <th key={tier.key} className={`${TH} text-center`}>
                  {tier.label}
                </th>
              ))}
            </tr>
          </thead>
          {categories.map((category) => (
            <tbody key={category} className="border-b border-gray-100 last:border-0">
              <tr className="bg-gray-50">
                <th colSpan={TIERS.length + 1} className="px-4 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">
                  {CATEGORY_LABELS[category] ?? category}
                </th>
              </tr>
              {matrix.features
                .filter((entry) => entry.category === category)
                .map((entry) => (
                  <tr key={entry.key} className="border-t border-gray-100 align-top">
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-900">
                        {entry.label}
                        {!entry.enforced && (
                          <span className="ml-2 inline-block rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                            Not enforced yet
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-gray-500">{entry.description}</p>
                    </td>
                    {TIERS.map((tier) => {
                      const key = cellKey(tier.key, entry.key);
                      const included = tiers[tier.key].includes(entry.key);
                      const warning = warnings.get(key);
                      return (
                        <td key={tier.key} className="px-4 py-3 text-center">
                          <div className="inline-flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              aria-label={`${entry.label} on ${tier.label}`}
                              checked={included}
                              disabled={!entry.enforced || busy || pending !== null}
                              title={entry.enforced ? undefined : "The app doesn't check this feature yet"}
                              onChange={() => toggle(tier.key, entry, included)}
                              className="h-4 w-4 rounded border-gray-300 text-brand-700 focus:ring-brand-500"
                            />
                            {warning && (
                              <span title={warning} role="img" aria-label={warning} className="text-amber-600">
                                ⚠
                              </span>
                            )}
                          </div>
                          {errors[key] && <p className="text-xs text-red-600 mt-1">{errors[key]}</p>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
            </tbody>
          ))}
        </table>
      </div>

      <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mt-10 mb-3">Recent changes</h2>
      {matrix.audit.length === 0 ? (
        <p className="text-gray-400 text-sm">No changes yet.</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-left">
                <th className={TH}>When</th>
                <th className={TH}>Who</th>
                <th className={TH}>What</th>
              </tr>
            </thead>
            <tbody>
              {matrix.audit.map((entry) => (
                <tr key={entry.id} className="border-t border-gray-100">
                  <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{new Date(entry.occurredAt).toLocaleString()}</td>
                  <td className="px-4 py-3 text-gray-700">{entry.actorName ?? 'Unknown'}</td>
                  <td className="px-4 py-3 text-gray-900">
                    {describeAudit(entry)}
                    {entry.note && <span className="block text-xs text-gray-500">{entry.note}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
