import 'server-only';
import * as React from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_TIER_FEATURES, Feature, LEAGUE_PLAN_FEATURES, SubscriptionTier } from '@baseball/shared';
import { createClient } from '@/lib/supabase/stateless-client';
import { reportError } from '@/lib/errors/report-error';
import { resolveTeamPlan, type TeamPlan } from '@/lib/team-tier';
import { resolveLeagueTier, resolveOrganizationTier } from '@/lib/league-tier';
import { RESOLVE_CHUNK_SIZE } from './resolve-chunk-size';

// Next's bundled React provides `cache`; the stock React types and Jest's React do not.
const cache: <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => R =
  (React as unknown as { cache?: <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => R })
    .cache ?? ((fn) => fn);

export type FeatureEntityType = 'team' | 'league' | 'organization';

const KNOWN_FEATURES: ReadonlySet<string> = new Set(Object.values(Feature));

const PLAN_RESOLVERS: Record<FeatureEntityType, (db: SupabaseClient, id: string) => Promise<TeamPlan>> = {
  team: resolveTeamPlan,
  league: async (db, id) => leaguePlan(await resolveLeagueTier(db, id)),
  organization: async (db, id) => leaguePlan(await resolveOrganizationTier(db, id)),
};

/** A league's or organization's own tier as a plan: paid, it adds the league tools. */
function leaguePlan(tier: SubscriptionTier): TeamPlan {
  return { tier, fromLeague: tier !== SubscriptionTier.FREE };
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/** Default features of the entity's plan; used only when the database read fails. */
async function fallbackFeatures(
  db: SupabaseClient,
  entityType: FeatureEntityType,
  entityId: string,
): Promise<ReadonlySet<Feature>> {
  const { tier, fromLeague } = await PLAN_RESOLVERS[entityType](db, entityId);
  const features = DEFAULT_TIER_FEATURES[tier] ?? new Set<Feature>();
  return fromLeague ? new Set([...features, ...LEAGUE_PLAN_FEATURES]) : features;
}

export interface ResolvedEntityFeatures {
  features: ReadonlySet<Feature>;
  /** The tier the resolver reports for the entity; null when the features came from the fallback. */
  tier: SubscriptionTier | null;
}

function toTier(value: unknown): SubscriptionTier {
  if (value === 'enterprise') return SubscriptionTier.ALL_STAR;
  return Object.values(SubscriptionTier).includes(value as SubscriptionTier)
    ? (value as SubscriptionTier)
    : SubscriptionTier.FREE;
}

/**
 * The features and tier each entity has right now: plan tier, add-ons and
 * overrides, resolved by `resolve_entity_features`. The RPC returns one row
 * per entity and catalog feature, so ids go in chunks small enough to stay
 * under the PostgREST row cap. If a chunk's call fails, its entities fall back
 * to their tier's default features (overrides ignored, `tier` null); if only
 * some entities are missing from a response, just those fall back and the
 * resolved ones stay exact. Failures are reported.
 */
export async function loadFeaturesWithTier(
  db: SupabaseClient,
  entityType: FeatureEntityType,
  entityIds: string[],
): Promise<Map<string, ResolvedEntityFeatures>> {
  const result = new Map<string, ResolvedEntityFeatures>();
  const ids = [...new Set(entityIds)];

  for (const idChunk of chunk(ids, RESOLVE_CHUNK_SIZE)) {
    const { failure, missing } = await loadChunk(db, entityType, idChunk, result);
    if (!failure) continue;
    await reportError('features.resolve', failure, {
      teamId: entityType === 'team' ? missing[0] : undefined,
      details: { entityType, entityCount: missing.length },
    });
    await Promise.all(
      missing.map(async (id) => {
        result.set(id, { features: await fallbackFeatures(db, entityType, id), tier: null });
      }),
    );
  }
  return result;
}

/** {@link loadFeaturesWithTier} for callers that need only the features. */
export async function loadFeatures(
  db: SupabaseClient,
  entityType: FeatureEntityType,
  entityIds: string[],
): Promise<Map<string, ReadonlySet<Feature>>> {
  const resolved = await loadFeaturesWithTier(db, entityType, entityIds);
  return new Map([...resolved].map(([id, value]) => [id, value.features]));
}

/**
 * Resolves one chunk into `result`. Returns the failure (null when none) and
 * the ids still unresolved: the whole chunk when the call failed, else the
 * entities the response lacked.
 */
async function loadChunk(
  db: SupabaseClient,
  entityType: FeatureEntityType,
  idChunk: string[],
  result: Map<string, ResolvedEntityFeatures>,
): Promise<{ failure: unknown; missing: string[] }> {
  const { data, error } = await db.rpc('resolve_entity_features', {
    p_entity_type: entityType,
    p_entity_ids: idChunk,
  });
  if (error) return { failure: error, missing: idChunk };

  const resolved = new Map<string, { features: Set<Feature>; tier: SubscriptionTier }>();
  for (const row of data ?? []) {
    const entry = resolved.get(row.entity_id) ?? { features: new Set<Feature>(), tier: toTier(row.tier) };
    resolved.set(row.entity_id, entry);
    if (row.enabled && KNOWN_FEATURES.has(row.feature)) entry.features.add(row.feature as Feature);
  }
  for (const [id, entry] of resolved) result.set(id, entry);

  const missing = idChunk.filter((id) => !resolved.has(id));
  if (missing.length === 0) return { failure: null, missing };
  return {
    failure: new Error(
      `resolve_entity_features returned no rows for ${missing.length} of ${idChunk.length} ${entityType} entities (row cap or missing entity)`,
    ),
    missing,
  };
}

async function loadOne(
  db: SupabaseClient,
  entityType: FeatureEntityType,
  entityId: string,
): Promise<ReadonlySet<Feature>> {
  const features = await loadFeatures(db, entityType, [entityId]);
  return features.get(entityId) ?? new Set<Feature>();
}

export function loadTeamFeatures(db: SupabaseClient, teamId: string): Promise<ReadonlySet<Feature>> {
  return loadOne(db, 'team', teamId);
}

export function loadLeagueFeatures(db: SupabaseClient, leagueId: string): Promise<ReadonlySet<Feature>> {
  return loadOne(db, 'league', leagueId);
}

export function loadOrganizationFeatures(
  db: SupabaseClient,
  organizationId: string,
): Promise<ReadonlySet<Feature>> {
  return loadOne(db, 'organization', organizationId);
}

/** Request-cached {@link loadTeamFeatures} with its own service-role client; empty without the key. */
export const getTeamFeatures = cache(async (teamId: string): Promise<ReadonlySet<Feature>> => {
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) return new Set<Feature>();
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceRoleKey);
  return loadTeamFeatures(db, teamId);
});
