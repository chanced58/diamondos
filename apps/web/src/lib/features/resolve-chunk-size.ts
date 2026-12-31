import { FEATURE_CATALOG } from '@baseball/shared';

/** PostgREST `max_rows` (supabase/config.toml); it applies to RPC results too. */
const POSTGREST_MAX_ROWS = 1000;

/**
 * Entities per `resolve_entity_features` call: it returns one row per entity
 * and catalog feature, and rows past the cap are dropped without an error.
 */
export const RESOLVE_CHUNK_SIZE = Math.max(1, Math.floor(POSTGREST_MAX_ROWS / FEATURE_CATALOG.length));
