import type { JSX } from 'react';
import { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { OVERRIDE_ENTITY_TYPES, type OverrideEntityType } from '@baseball/shared';
import { AdminBreadcrumbs } from '@/components/admin/AdminBreadcrumbs';
import { loadEntityFeatures } from '@/lib/services/plan-features/entity-features';
import type { PlayerProState } from '@/lib/player-pro-status';
import { pageData, platformAdminSession } from '../../../platform-admin-page';
import { FeatureOverrideRow } from './FeatureOverrideRow';

export const metadata: Metadata = { title: 'Features — Platform Admin' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPE_LABELS: Record<OverrideEntityType, string> = {
  player: 'Player',
  team: 'Team',
  league: 'League',
  organization: 'Organization',
};

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function describePlayerPro(state: PlayerProState): string {
  switch (state.source) {
    case 'own':
      return 'Pro · own subscription';
    case 'roster':
      return `Pro · included with ${state.sourceName ?? 'a plan'}`;
    case 'grace':
      return `Pro · grace until ${state.graceUntil ? new Date(state.graceUntil).toLocaleDateString() : 'it ends'}`;
    case 'override':
      return state.isPro ? 'Pro · forced on by an override' : 'Not Pro · forced off by an override';
    default:
      return 'Not Pro';
  }
}

export default async function PlatformAdminFeaturesPage({
  params,
}: {
  params: { entityType: string; entityId: string };
}): Promise<JSX.Element> {
  const { entityType, entityId } = params;
  if (!(OVERRIDE_ENTITY_TYPES as readonly string[]).includes(entityType) || !UUID.test(entityId)) notFound();

  const { db, userId } = await platformAdminSession();
  const data = pageData(await loadEntityFeatures(db, userId, { entityType, entityId }), 'the features');
  const { entity, plan, playerPro, features } = data;
  const tierLabel = plan ? capitalize(plan.tier) : null;

  return (
    <div className="p-8 max-w-4xl">
      <AdminBreadcrumbs items={[{ label: 'Find a customer', href: '/admin/search' }, { label: entity.name }]} />
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{TYPE_LABELS[entity.type]}</p>
      <h1 className="text-2xl font-bold text-gray-900 mb-1">{entity.name}</h1>
      <div className="text-sm text-gray-700 mb-6 space-y-1">
        {plan && (
          <p>
            Plan: <span className="font-medium">{capitalize(plan.tier)}</span>
            {plan.status ? ` · ${plan.status}` : ''} · {plan.sourceLabel}
          </p>
        )}
        {playerPro && (
          <p>
            Player Pro: <span className="font-medium">{describePlayerPro(playerPro)}</span>
          </p>
        )}
        {entity.adminHref && (
          <Link href={entity.adminHref} className="text-brand-700 hover:underline">
            Open {entity.type === 'player' ? 'players' : 'its admin page'} →
          </Link>
        )}
      </div>

      <div className="bg-white border border-gray-200 rounded-xl">
        {features.map((row) => (
          <FeatureOverrideRow
            key={row.feature.key}
            entityType={entity.type}
            entityId={entity.id}
            tierLabel={tierLabel}
            row={{
              feature: row.feature.key,
              label: row.feature.label,
              description: row.feature.description,
              enabled: row.enabled,
              source: row.source,
              sourceName: row.sourceName,
              sourceEntityType: row.sourceEntityType,
              override: row.override,
            }}
          />
        ))}
      </div>
    </div>
  );
}
