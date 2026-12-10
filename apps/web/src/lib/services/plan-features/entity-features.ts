import type { SupabaseClient } from '@supabase/supabase-js';
import {
  FEATURE_CATALOG,
  Feature,
  entityRefSchema,
  setFeatureOverrideInputSchema,
  type FeatureCatalogEntry,
  type OverrideEntityType,
  type PlanStatus,
} from '@baseball/shared';
import { readPlayerProStates, type PlayerProState } from '@/lib/player-pro-status';
import { authorizePlatformAdmin } from '../organizations/authorize';
import { STALE_EDIT_MESSAGE } from '../player-development/messages';
import { IN_CHUNK_SIZE, inChunks } from '../chunked-in';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import { concurrentWriteRefusal } from '../write-conflict';

/**
 * A platform admin's view of one entity's features (`/admin/features/...`)
 * and the force on / force off / follow-the-plan write behind it, plus the
 * reads the plan matrix and customer search share: the resolver in batches,
 * plan records, people's names and each entity's plan in words.
 */

export const MATRIX_TIERS = ['free', 'starter', 'pro'] as const;
export type MatrixTier = (typeof MATRIX_TIERS)[number];

/** An entity that holds plans: everything but a player. */
export type PlanOwnerType = 'team' | 'league' | 'organization';
export const PLAN_OWNER_TYPES: readonly PlanOwnerType[] = ['team', 'league', 'organization'];

/** One row of `resolve_entity_features`. */
export interface ResolvedFeatureRow {
  entity_id: string;
  feature: string;
  enabled: boolean;
  tier: string;
  source: string;
  source_entity_type: string | null;
  source_entity_id: string | null;
  source_name: string | null;
}

/** The plan an entity gets, in the words the admin pages show. */
export interface PlanSummary {
  tier: MatrixTier;
  /** The deciding plan record's status; null when there is no record. */
  status: PlanStatus | null;
  /** "own plan", "from league Metro Youth League", "no plan". */
  sourceLabel: string;
}

export interface EntityFeatureRow {
  feature: FeatureCatalogEntry;
  enabled: boolean;
  /** `tier`, `addon`, `override`, `inherited_override` or `none`. */
  source: string;
  /** The deciding override's owner or the plan's owner. */
  sourceName: string | null;
  /** What the deciding override or plan belongs to: `team`, `league`, `organization`. */
  sourceEntityType: string | null;
  /** Why a player has Player Pro (own subscription, covering plan, grace), in words; null otherwise. */
  playerProDetail: string | null;
  /** This entity's own override, if it has one. */
  override: {
    state: 'on' | 'off';
    note: string | null;
    setByName: string | null;
    /** Exactly as Postgres sent it (microseconds), the version to send back. */
    updatedAt: string;
  } | null;
}

export interface EntityFeatures {
  entity: { type: OverrideEntityType; id: string; name: string; adminHref: string | null };
  plan: PlanSummary | null;
  playerPro: PlayerProState | null;
  features: EntityFeatureRow[];
}

/**
 * Entities per `resolve_entity_features` call. Each entity returns one row per
 * catalog feature (18 today), and PostgREST caps a response at 1000 rows, so
 * 40 entities leave room for the catalog to grow to 25 features.
 */
export const RESOLVE_CHUNK_SIZE = 40;
/** PostgREST returns at most 1000 rows per request. */
const READ_PAGE_SIZE = 1000;
const COUNTING_STATUSES: ReadonlySet<string> = new Set(['active', 'trial']);
/** Statuses of an open record (one per entity); cancelled and expired ones are history. */
const OPEN_STATUSES = ['active', 'trial', 'past_due'];
const TEAM_SCOPED_FEATURES: ReadonlySet<string> = new Set(
  FEATURE_CATALOG.filter((entry) => entry.scope === 'team').map((entry) => entry.key),
);
const PLAN_OWNER_COLUMN: Record<PlanOwnerType, 'team_id' | 'league_id' | 'organization_id'> = {
  team: 'team_id',
  league: 'league_id',
  organization: 'organization_id',
};

export function failed<T>(action: string, subject: string, actorUserId: string, error: unknown): ServiceResult<T> {
  const ids = subject ? ` ${subject}` : '';
  console.error(`[plan-features] ${action} failed${ids} actor=${actorUserId}:`, error);
  return serviceError('failed', 'Something went wrong. Please try again.');
}

/** Every row of a read, a page at a time. Throws the query error. */
export async function readAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += READ_PAGE_SIZE) {
    const { data, error } = await page(from, from + READ_PAGE_SIZE - 1);
    if (error) throw error;
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < READ_PAGE_SIZE) return rows;
  }
}

/** `readAll` for each chunk of an id list, so neither the URL nor the row cap truncates it. */
export function readByIds<T>(
  ids: readonly string[],
  page: (chunk: string[], from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T[]> {
  return inChunks([...new Set(ids)], IN_CHUNK_SIZE, (chunk) => readAll<T>((from, to) => page(chunk, from, to)));
}

/** `resolve_entity_features` for many entities of one type, a chunk at a time. Throws on error. */
export async function resolveFeatureRows(
  db: SupabaseClient,
  entityType: OverrideEntityType,
  entityIds: readonly string[],
): Promise<ResolvedFeatureRow[]> {
  const ids = [...new Set(entityIds)];
  const rows: ResolvedFeatureRow[] = [];
  for (let start = 0; start < ids.length; start += RESOLVE_CHUNK_SIZE) {
    const { data, error } = await db.rpc('resolve_entity_features', {
      p_entity_type: entityType,
      p_entity_ids: ids.slice(start, start + RESOLVE_CHUNK_SIZE),
    });
    if (error) throw error;
    rows.push(...((data ?? []) as ResolvedFeatureRow[]));
  }
  return rows;
}

export function groupByEntity(rows: readonly ResolvedFeatureRow[]): Map<string, ResolvedFeatureRow[]> {
  const grouped = new Map<string, ResolvedFeatureRow[]>();
  for (const row of rows) {
    const list = grouped.get(row.entity_id) ?? [];
    list.push(row);
    grouped.set(row.entity_id, list);
  }
  return grouped;
}

/** enterprise reads as pro; anything unknown as free. */
export function effectiveTier(tier: string | null | undefined): MatrixTier {
  if (tier === 'enterprise') return 'pro';
  return (MATRIX_TIERS as readonly string[]).includes(tier ?? '') ? (tier as MatrixTier) : 'free';
}

export function entityKey(type: string, id: string): string {
  return `${type}:${id}`;
}

export interface PlanRecordRow {
  entity_type: PlanOwnerType;
  team_id: string | null;
  league_id: string | null;
  organization_id: string | null;
  tier: string;
  status: PlanStatus;
  player_pro_grace_days?: number | null;
}

export function recordOwnerId(record: PlanRecordRow): string | null {
  return record[PLAN_OWNER_COLUMN[record.entity_type]] ?? null;
}

/** Plan records with the given statuses of each entity, keyed `type:id`. Throws on error. */
export async function readPlanRecords(
  db: SupabaseClient,
  idsByType: Partial<Record<PlanOwnerType, Iterable<string>>>,
  statuses: readonly string[],
  columns = 'entity_type, team_id, league_id, organization_id, tier, status',
): Promise<Map<string, PlanRecordRow[]>> {
  const reads = PLAN_OWNER_TYPES.map((type) => {
    const ids = [...(idsByType[type] ?? [])];
    const column = PLAN_OWNER_COLUMN[type];
    return readByIds<PlanRecordRow>(ids, (chunk, from, to) =>
      db
        .from('subscriptions')
        .select(columns)
        .eq('entity_type', type)
        .in(column, chunk)
        .in('status', [...statuses])
        .order('id')
        .range(from, to),
    );
  });
  const records = new Map<string, PlanRecordRow[]>();
  for (const record of (await Promise.all(reads)).flat()) {
    const ownerId = recordOwnerId(record);
    if (!ownerId) continue;
    const key = entityKey(record.entity_type, ownerId);
    records.set(key, [...(records.get(key) ?? []), record]);
  }
  return records;
}

interface PlanOwner {
  type: PlanOwnerType;
  id: string;
  name: string | null;
}

/**
 * The owner of the plan that decides the entity's tier, as the resolver names
 * it on a team-level feature the tier gives. Null when no such row exists (a
 * tier with no features, Free by default, or every one overridden).
 */
function decidingPlanOwner(rows: readonly ResolvedFeatureRow[]): PlanOwner | null {
  const row = rows.find(
    (candidate) =>
      candidate.source === 'tier' &&
      TEAM_SCOPED_FEATURES.has(candidate.feature) &&
      candidate.source_entity_id !== null &&
      (PLAN_OWNER_TYPES as readonly string[]).includes(candidate.source_entity_type ?? ''),
  );
  if (!row) return null;
  return { type: row.source_entity_type as PlanOwnerType, id: row.source_entity_id as string, name: row.source_name };
}

export interface PlanSubject {
  type: PlanOwnerType;
  id: string;
  rows: readonly ResolvedFeatureRow[];
}

/**
 * Each entity's plan in words, keyed `type:id`. The tier is the resolver's;
 * the plan that decides it is the one the resolver names for a team-level
 * feature from the tier, and its record gives the status. With no such plan
 * named, the entity's own open record (if any) is shown. One read per entity
 * type, whatever the number of entities.
 */
export async function loadPlanSummaries(
  db: SupabaseClient,
  subjects: readonly PlanSubject[],
): Promise<Map<string, PlanSummary>> {
  const owners = subjects.map((subject) => ({ subject, owner: decidingPlanOwner(subject.rows) }));
  const idsByType: Record<PlanOwnerType, Set<string>> = { team: new Set(), league: new Set(), organization: new Set() };
  for (const { subject, owner } of owners) {
    idsByType[subject.type].add(subject.id);
    if (owner) idsByType[owner.type].add(owner.id);
  }
  const records = await readPlanRecords(db, idsByType, OPEN_STATUSES);

  const summaries = new Map<string, PlanSummary>();
  for (const { subject, owner } of owners) {
    const tier = effectiveTier(subject.rows[0]?.tier);
    summaries.set(entityKey(subject.type, subject.id), summarizePlan(subject, owner, tier, records));
  }
  return summaries;
}

function summarizePlan(
  subject: PlanSubject,
  owner: PlanOwner | null,
  tier: MatrixTier,
  records: Map<string, PlanRecordRow[]>,
): PlanSummary {
  if (owner) {
    const ownerRecords = (records.get(entityKey(owner.type, owner.id)) ?? []).filter((record) =>
      COUNTING_STATUSES.has(record.status),
    );
    const record = ownerRecords.find((candidate) => effectiveTier(candidate.tier) === tier) ?? ownerRecords[0];
    const isOwn = owner.type === subject.type && owner.id === subject.id;
    return {
      tier,
      status: record?.status ?? null,
      sourceLabel: isOwn ? 'own plan' : `from ${owner.type} ${owner.name ?? ''}`.trimEnd(),
    };
  }
  const own = records.get(entityKey(subject.type, subject.id))?.[0];
  return own ? { tier, status: own.status, sourceLabel: 'own plan' } : { tier, status: null, sourceLabel: 'no plan' };
}

interface ProfileRow {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email?: string | null;
}

/** A person's name: first and last, else their email, else null. */
function personName(profile: ProfileRow | undefined): string | null {
  if (!profile) return null;
  const name = `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim();
  return name || profile.email || null;
}

/** Names of people by user id. Throws on error. */
export async function readPeopleNames(db: SupabaseClient, userIds: readonly string[]): Promise<Map<string, string | null>> {
  const profiles = await readByIds<ProfileRow>(userIds, (chunk, from, to) =>
    db.from('user_profiles').select('id, first_name, last_name, email').in('id', chunk).order('id').range(from, to),
  );
  return new Map(profiles.map((profile) => [profile.id, personName(profile)]));
}

/** The platform admin page for the entity, null when there is none. */
async function adminHrefFor(
  db: SupabaseClient,
  type: OverrideEntityType,
  id: string,
  chain: readonly ChainRow[],
): Promise<string | null> {
  if (type === 'player') return '/admin/players';
  if (type === 'organization') return `/admin/organizations/${id}`;
  const leagueId = type === 'league' ? id : chain.find((row) => row.level === 1 && row.entity_type === 'league')?.entity_id;
  if (!leagueId) return `/admin/independent-teams/${id}`;
  const { data, error } = await db.from('leagues').select('organization_id').eq('id', leagueId).maybeSingle();
  if (error) throw error;
  const organizationId = (data as { organization_id: string | null } | null)?.organization_id;
  if (!organizationId) return null;
  const leaguePage = `/admin/organizations/${organizationId}/leagues/${leagueId}`;
  return type === 'league' ? leaguePage : `${leaguePage}/teams/${id}`;
}

interface ChainRow {
  level: number;
  entity_type: string;
  entity_id: string;
  name: string;
}

interface OverrideRow {
  feature: string;
  enabled: boolean;
  note: string | null;
  set_by: string | null;
  updated_at: string;
}

/**
 * One entity's features for the platform admin: every catalog feature that
 * applies (a player: person-level ones only) with its state and why, the
 * entity's own overrides, its plan and, for a player, Player Pro.
 */
export async function loadEntityFeatures(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<EntityFeatures>> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  const parsed = entityRefSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { entityType, entityId } = parsed.data;
  const subject = `${entityType}=${entityId}`;

  try {
    const { data: chainData, error: chainError } = await db.rpc('entity_override_chain', {
      p_entity_type: entityType,
      p_entity_id: entityId,
    });
    if (chainError) throw chainError;
    const chain = (chainData ?? []) as ChainRow[];
    const self = chain.find((row) => row.level === 0);
    if (!self) return serviceError('not_found', 'Not found.');

    const [rows, overrides, adminHref, playerPro] = await Promise.all([
      resolveFeatureRows(db, entityType, [entityId]),
      readAll<OverrideRow>((from, to) =>
        db
          .from('feature_overrides')
          .select('feature, enabled, note, set_by, updated_at')
          .eq('entity_type', entityType)
          .eq('entity_id', entityId)
          .order('feature')
          .range(from, to),
      ),
      adminHrefFor(db, entityType, entityId, chain),
      entityType === 'player'
        ? readPlayerProStates(db, [entityId]).then((states) => states.get(entityId) ?? null)
        : Promise.resolve(null),
    ]);

    const [setByNames, plans] = await Promise.all([
      readPeopleNames(
        db,
        overrides.map((row) => row.set_by).filter((id): id is string => id !== null),
      ),
      entityType === 'player'
        ? Promise.resolve(null)
        : loadPlanSummaries(db, [{ type: entityType, id: entityId, rows }]),
    ]);

    const rowsByFeature = new Map(rows.map((row) => [row.feature, row]));
    const overridesByFeature = new Map(overrides.map((row) => [row.feature, row]));
    const features = FEATURE_CATALOG.filter((entry) => entityType !== 'player' || entry.scope === 'user').flatMap(
      (entry): EntityFeatureRow[] => {
        const row = rowsByFeature.get(entry.key);
        if (!row) return [];
        const override = overridesByFeature.get(entry.key);
        // For a player the resolver knows only the override; Player Pro itself
        // (own subscription, covering plan, grace) comes from player_pro_status.
        const proDetail =
          entityType === 'player' && !override && entry.key === Feature.PLAYER_PRO && playerPro
            ? describePlayerProSource(playerPro)
            : null;
        return [
          {
            feature: entry,
            enabled: proDetail ? true : row.enabled,
            source: proDetail ? 'player_pro' : row.source,
            sourceName: row.source_name,
            sourceEntityType: row.source_entity_type,
            playerProDetail: proDetail,
            override: override
              ? {
                  state: override.enabled ? 'on' : 'off',
                  note: override.note,
                  setByName: override.set_by ? (setByNames.get(override.set_by) ?? null) : null,
                  updatedAt: override.updated_at,
                }
              : null,
          },
        ];
      },
    );

    return serviceOk({
      entity: { type: entityType, id: entityId, name: self.name, adminHref },
      plan: plans?.get(entityKey(entityType, entityId)) ?? null,
      playerPro,
      features,
    });
  } catch (error) {
    return failed('loadEntityFeatures', subject, actorUserId, error);
  }
}

/** Why the player has Player Pro, or null when they don't (or an override decides). */
function describePlayerProSource(state: PlayerProState): string | null {
  if (!state.isPro) return null;
  switch (state.source) {
    case 'own':
      return 'Own Player Pro subscription';
    case 'roster':
      return `Included with ${state.sourceName ?? 'a plan'}`;
    case 'grace':
      return `In grace until ${state.graceUntil ? new Date(state.graceUntil).toLocaleDateString() : 'it ends'}`;
    default:
      return null;
  }
}

function overrideRefusal(error: unknown): ServiceResult<never> | null {
  const hint = (error as { hint?: string } | null)?.hint;
  if (hint === 'override_changed') return serviceError('conflict', STALE_EDIT_MESSAGE);
  if (hint === 'override_entity_not_found') return serviceError('not_found', 'Not found.');
  if (hint === 'feature_not_user_scoped') return serviceError('invalid', 'A player can only get person-level features.');
  if (hint === 'unknown_feature') return serviceError('invalid', 'Unknown feature.');
  return concurrentWriteRefusal<never>(error);
}

/**
 * Force a feature on or off for one entity, or (`follow`) clear the override
 * so the plan decides. `expectedUpdatedAt` is the override's version the
 * editor showed; a changed or removed override answers conflict. Returns the
 * override's new version, null once cleared.
 */
export async function setFeatureOverride(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ updatedAt: string | null }>> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  const parsed = setFeatureOverrideInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const { data, error } = await db.rpc('set_feature_override', {
    p_entity_type: input.entityType,
    p_entity_id: input.entityId,
    p_feature: input.feature,
    p_enabled: input.state === 'follow' ? null : input.state === 'on',
    p_note: input.note ?? null,
    p_actor: actorUserId,
    p_expected_updated_at: input.expectedUpdatedAt ?? null,
  });
  if (error) {
    const refused = overrideRefusal(error);
    if (refused) return refused;
    return failed('setFeatureOverride', `${input.entityType}=${input.entityId} feature=${input.feature}`, actorUserId, error);
  }
  const saved = (Array.isArray(data) ? data[0] : data) as { updated_at: string | null } | null | undefined;
  return serviceOk({ updatedAt: saved?.updated_at ?? null });
}
