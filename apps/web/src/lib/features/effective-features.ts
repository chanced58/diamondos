import 'server-only';
import * as React from 'react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_TIER_FEATURES, FEATURE_CATALOG, Feature, type SubscriptionTier } from '@baseball/shared';
import { reportError } from '@/lib/errors/report-error';
import { resolveTeamTier } from '@/lib/team-tier';
import { resolveLeagueTier, resolveOrganizationTier } from '@/lib/league-tier';

// Next's bundled React provides `cache`; the stock React types and Jest's React do not.
const cache: <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => R =
  (React as unknown as { cache?: <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => R })
    .cache ?? ((fn) => fn);

export type FeatureEntityType = 'team' | 'league' | 'organization';

/** PostgREST `max_rows` (supabase/config.toml); it applies to RPC results too. */
const POSTGREST_MAX_ROWS = 1000;
/** The RPC returns one row per entity and catalog feature, so a chunk must stay under the cap. */
const CHUNK_SIZE = Math.max(1, Math.floor(POSTGREST_MAX_ROWS / FEATURE_CATALOG.length));
const KNOWN_FEATURES: ReadonlySet<string> = new Set(Object.values(Feature));

const TIER_RESOLVERS: Record<
  FeatureEntityType,
  (db: SupabaseClient, id: string) => Promise<SubscriptionTier>
> = {
  team: resolveTeamTier,
  league: resolveLeagueTier,
  organization: resolveOrganizationTier,
};

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/** Default-map features for the entity's tier; used only when the database read fails. */
async function fallbackFeatures(
  db: SupabaseClient,
  entityType: FeatureEntityType,
  entityId: string,
): Promise<ReadonlySet<Feature>> {
  const tier = await TIER_RESOLVERS[entityType](db, entityId);
  return DEFAULT_TIER_FEATURES[tier] ?? new Set<Feature>();
}

/**
 * The features each entity has right now: plan tier, add-ons and overrides,
 * resolved by `resolve_entity_features`. The RPC returns one row per entity
 * and catalog feature, so ids go in chunks small enough to stay under the
 * PostgREST row cap. If a chunk's call fails, or its response lacks an
 * entity, that chunk's entities fall back to their tier's default features
 * (overrides ignored) and the failure is reported.
 */
export async function loadFeatures(
  db: SupabaseClient,
  entityType: FeatureEntityType,
  entityIds: string[],
): Promise<Map<string, ReadonlySet<Feature>>> {
  const result = new Map<string, ReadonlySet<Feature>>();
  const ids = [...new Set(entityIds)];

  for (const idChunk of chunk(ids, CHUNK_SIZE)) {
    const failure = await loadChunk(db, entityType, idChunk, result);
    if (!failure) continue;
    await reportError('features.resolve', failure, {
      teamId: entityType === 'team' ? idChunk[0] : undefined,
      details: { entityType, entityCount: idChunk.length },
    });
    await Promise.all(
      idChunk.map(async (id) => {
        result.set(id, await fallbackFeatures(db, entityType, id));
      }),
    );
  }
  return result;
}

/** Resolves one chunk into `result`; returns the failure, leaving `result` untouched, or null. */
async function loadChunk(
  db: SupabaseClient,
  entityType: FeatureEntityType,
  idChunk: string[],
  result: Map<string, ReadonlySet<Feature>>,
): Promise<unknown> {
  const { data, error } = await db.rpc('resolve_entity_features', {
    p_entity_type: entityType,
    p_entity_ids: idChunk,
  });
  if (error) return error;

  const seen = new Set<string>();
  const enabledByEntity = new Map<string, Set<Feature>>();
  for (const row of data ?? []) {
    seen.add(row.entity_id);
    const enabled = enabledByEntity.get(row.entity_id) ?? new Set<Feature>();
    enabledByEntity.set(row.entity_id, enabled);
    if (row.enabled && KNOWN_FEATURES.has(row.feature)) enabled.add(row.feature as Feature);
  }
  const missing = idChunk.filter((id) => !seen.has(id));
  if (missing.length > 0) {
    return new Error(
      `resolve_entity_features returned no rows for ${missing.length} of ${idChunk.length} ${entityType} entities (row cap or missing entity)`,
    );
  }
  for (const [id, enabled] of enabledByEntity) result.set(id, enabled);
  return null;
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
