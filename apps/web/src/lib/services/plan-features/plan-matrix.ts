import type { SupabaseClient } from '@supabase/supabase-js';
import {
  FEATURE_CATALOG,
  Feature,
  setTierFeatureInputSchema,
  type FeatureCatalogEntry,
  type OverrideEntityType,
} from '@baseball/shared';
import { authorizePlatformAdmin } from '../organizations/authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import {
  MATRIX_TIERS,
  PLAN_OWNER_TYPES,
  effectiveTier,
  entityKey,
  failed,
  readAll,
  readByIds,
  readPeopleNames,
  recordOwnerId,
  resolveFeatureRows,
  type MatrixTier,
  type PlanOwnerType,
  type PlanRecordRow,
} from './entity-features';

/**
 * The Plans & features matrix (`/admin/plans`): which features each tier
 * includes, the confirm count before a feature is taken off a tier, and the
 * audited write of one cell. Platform admins only.
 */

export interface TierWarning {
  feature: Feature;
  lowerTier: MatrixTier;
  higherTier: MatrixTier;
}

export type AuditAction = 'tier_feature_added' | 'tier_feature_removed' | 'override_set' | 'override_cleared';

export interface AuditEntry {
  id: number;
  occurredAt: string;
  actorName: string | null;
  action: AuditAction;
  tier: MatrixTier | null;
  entityType: OverrideEntityType | null;
  entityId: string | null;
  /** Null when the entity no longer exists. */
  entityName: string | null;
  feature: string;
  featureLabel: string;
  enabled: boolean | null;
  note: string | null;
}

export interface PlanMatrix {
  features: readonly FeatureCatalogEntry[];
  tiers: Record<MatrixTier, Feature[]>;
  warnings: TierWarning[];
  audit: AuditEntry[];
}

const AUDIT_LIMIT = 50;
const CATALOG_KEYS: ReadonlySet<string> = new Set(FEATURE_CATALOG.map((entry) => entry.key));
const FEATURE_LABELS = new Map<string, string>(FEATURE_CATALOG.map((entry) => [entry.key, entry.label]));
const ENTITY_NAME_TABLES: Record<PlanOwnerType, 'teams' | 'leagues' | 'organizations'> = {
  team: 'teams',
  league: 'leagues',
  organization: 'organizations',
};
const removalPreviewInputSchema = setTierFeatureInputSchema.pick({ tier: true, feature: true });

interface AuditRow {
  id: number;
  occurred_at: string;
  actor: string | null;
  action: AuditAction;
  tier: string | null;
  entity_type: OverrideEntityType | null;
  entity_id: string | null;
  feature: string;
  enabled: boolean | null;
  note: string | null;
}

/** Each tier's features in catalog order (features the app doesn't know are left out). */
function groupTiers(rows: ReadonlyArray<{ tier: string; feature: string }>): Record<MatrixTier, Feature[]> {
  const included = new Set(rows.map((row) => `${row.tier}:${row.feature}`));
  const tiers = { free: [], starter: [], pro: [] } as Record<MatrixTier, Feature[]>;
  for (const tier of MATRIX_TIERS) {
    tiers[tier] = FEATURE_CATALOG.filter((entry) => included.has(`${tier}:${entry.key}`)).map((entry) => entry.key);
  }
  return tiers;
}

/** Each feature a lower tier has and a higher tier lacks (tiers no longer include lower ones). */
function tierWarnings(tiers: Record<MatrixTier, Feature[]>): TierWarning[] {
  const sets = Object.fromEntries(MATRIX_TIERS.map((tier) => [tier, new Set(tiers[tier])])) as Record<MatrixTier, Set<Feature>>;
  const warnings: TierWarning[] = [];
  for (const entry of FEATURE_CATALOG) {
    MATRIX_TIERS.forEach((lowerTier, index) => {
      if (!sets[lowerTier].has(entry.key)) return;
      for (const higherTier of MATRIX_TIERS.slice(index + 1)) {
        if (!sets[higherTier].has(entry.key)) warnings.push({ feature: entry.key, lowerTier, higherTier });
      }
    });
  }
  return warnings;
}

/** Names of the teams, leagues and organizations of the audit entries, keyed `type:id`. */
async function readEntityNames(db: SupabaseClient, rows: readonly AuditRow[]): Promise<Map<string, string | null>> {
  const names = new Map<string, string | null>();
  const reads = PLAN_OWNER_TYPES.map(async (type) => {
    const ids = rows.filter((row) => row.entity_type === type && row.entity_id).map((row) => row.entity_id as string);
    const found = await readByIds<{ id: string; name: string }>(ids, (chunk, from, to) =>
      db.from(ENTITY_NAME_TABLES[type]).select('id, name').in('id', chunk).order('id').range(from, to),
    );
    for (const row of found) names.set(entityKey(type, row.id), row.name);
  });
  const playerIds = rows.filter((row) => row.entity_type === 'player' && row.entity_id).map((row) => row.entity_id as string);
  const actorIds = rows.map((row) => row.actor).filter((id): id is string => id !== null);
  const [people] = await Promise.all([readPeopleNames(db, [...actorIds, ...playerIds]), ...reads]);
  for (const id of playerIds) names.set(entityKey('player', id), people.get(id) ?? null);
  for (const id of actorIds) names.set(entityKey('actor', id), people.get(id) ?? null);
  return names;
}

async function describeAudit(db: SupabaseClient, rows: readonly AuditRow[]): Promise<AuditEntry[]> {
  const names = await readEntityNames(db, rows);
  return rows.map((row) => ({
    id: row.id,
    occurredAt: row.occurred_at,
    actorName: row.actor ? (names.get(entityKey('actor', row.actor)) ?? null) : null,
    action: row.action,
    tier: row.tier ? effectiveTier(row.tier) : null,
    entityType: row.entity_type,
    entityId: row.entity_id,
    entityName: row.entity_type && row.entity_id ? (names.get(entityKey(row.entity_type, row.entity_id)) ?? null) : null,
    feature: row.feature,
    featureLabel: FEATURE_LABELS.get(row.feature) ?? row.feature,
    enabled: row.enabled,
    note: row.note,
  }));
}

/** The tier map, its warnings and the last 50 audit entries. */
export async function loadPlanMatrix(db: SupabaseClient, actorUserId: string): Promise<ServiceResult<PlanMatrix>> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  try {
    const [tierRead, auditRead] = await Promise.all([
      db.from('plan_tier_features').select('tier, feature'),
      db
        .from('plan_feature_audit')
        .select('id, occurred_at, actor, action, tier, entity_type, entity_id, feature, enabled, note')
        .order('occurred_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(AUDIT_LIMIT),
    ]);
    if (tierRead.error) throw tierRead.error;
    if (auditRead.error) throw auditRead.error;

    const tierRows = ((tierRead.data ?? []) as Array<{ tier: string; feature: string }>).filter((row) =>
      CATALOG_KEYS.has(row.feature),
    );
    const tiers = groupTiers(tierRows);
    const audit = await describeAudit(db, (auditRead.data ?? []) as AuditRow[]);
    return serviceOk({ features: FEATURE_CATALOG, tiers, warnings: tierWarnings(tiers), audit });
  } catch (error) {
    return failed('loadPlanMatrix', '', actorUserId, error);
  }
}

type EntityIds = Record<PlanOwnerType, Set<string>>;

function emptyEntityIds(): EntityIds {
  return { team: new Set(), league: new Set(), organization: new Set() };
}

/** Every team, league and organization. */
async function allEntities(db: SupabaseClient): Promise<EntityIds> {
  const ids = emptyEntityIds();
  await Promise.all(
    PLAN_OWNER_TYPES.map(async (type) => {
      const rows = await readAll<{ id: string }>((from, to) =>
        db.from(ENTITY_NAME_TABLES[type]).select('id').order('id').range(from, to),
      );
      for (const row of rows) ids[type].add(row.id);
    }),
  );
  return ids;
}

/**
 * Every team, league and organization a plan of the given owners can reach:
 * the owners, a league's organization (a one-league organization's plan is
 * its league's), an organization's leagues and the active member teams of all
 * those leagues. A superset of who can be on such a plan; the resolver decides.
 */
async function entitiesReachedBy(db: SupabaseClient, owners: EntityIds): Promise<EntityIds> {
  const reached = emptyEntityIds();
  for (const type of PLAN_OWNER_TYPES) for (const id of owners[type]) reached[type].add(id);

  const [organizationLeagues, leagueOrganizations] = await Promise.all([
    readByIds<{ id: string }>([...owners.organization], (chunk, from, to) =>
      db.from('leagues').select('id').in('organization_id', chunk).order('id').range(from, to),
    ),
    readByIds<{ organization_id: string | null }>([...owners.league], (chunk, from, to) =>
      db.from('leagues').select('organization_id').in('id', chunk).order('id').range(from, to),
    ),
  ]);
  for (const row of organizationLeagues) reached.league.add(row.id);
  for (const row of leagueOrganizations) if (row.organization_id) reached.organization.add(row.organization_id);

  const memberTeams = await readByIds<{ team_id: string | null }>([...reached.league], (chunk, from, to) =>
    db
      .from('league_members')
      .select('team_id')
      .in('league_id', chunk)
      .eq('is_active', true)
      .not('team_id', 'is', null)
      .order('id')
      .range(from, to),
  );
  for (const row of memberTeams) if (row.team_id) reached.team.add(row.team_id);
  return reached;
}

/** Counting plans whose tier reads as `tier`, with each owner's largest grace days. */
async function readTierPlans(db: SupabaseClient, tier: MatrixTier): Promise<Map<string, number>> {
  const storedTiers = tier === 'pro' ? ['pro', 'enterprise'] : [tier];
  const records = await readAll<PlanRecordRow>((from, to) =>
    db
      .from('subscriptions')
      .select('entity_type, team_id, league_id, organization_id, tier, player_pro_grace_days')
      .in('entity_type', [...PLAN_OWNER_TYPES])
      .in('status', ['active', 'trial'])
      .in('tier', storedTiers)
      .order('id')
      .range(from, to),
  );
  const graceByOwner = new Map<string, number>();
  for (const record of records) {
    const ownerId = recordOwnerId(record);
    if (!ownerId) continue;
    const key = entityKey(record.entity_type, ownerId);
    graceByOwner.set(key, Math.max(graceByOwner.get(key) ?? 0, record.player_pro_grace_days ?? 0));
  }
  return graceByOwner;
}

/**
 * How many teams, leagues and organizations lose `feature` if it comes off
 * `tier`: those on that tier that get the feature from it today (an entity
 * whose override decides it is left out). For a person-level feature
 * (Player Pro) an entity counts when the plan covering it is on that tier, and
 * `graceDays` is the largest grace of those plans: plan-earned grace keeps
 * running after the removal.
 */
export async function previewTierFeatureRemoval(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ affected: number; graceDays: number | null }>> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  const parsed = removalPreviewInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const { tier, feature } = parsed.data;
  const personLevel = FEATURE_CATALOG.find((entry) => entry.key === feature)?.scope === 'user';

  try {
    const tierPlans = await readTierPlans(db, tier);
    const owners = emptyEntityIds();
    for (const key of tierPlans.keys()) {
      const [type, id] = key.split(':') as [PlanOwnerType, string];
      owners[type].add(id);
    }
    const candidates = tier === 'free' ? await allEntities(db) : await entitiesReachedBy(db, owners);

    let affected = 0;
    let graceDays: number | null = null;
    for (const type of PLAN_OWNER_TYPES) {
      const rows = await resolveFeatureRows(db, type, [...candidates[type]]);
      for (const row of rows) {
        if (row.feature !== feature || !row.enabled || row.source !== 'tier') continue;
        if (!personLevel) {
          if (effectiveTier(row.tier) === tier) affected += 1;
          continue;
        }
        const grace = row.source_entity_type && row.source_entity_id
          ? tierPlans.get(entityKey(row.source_entity_type, row.source_entity_id))
          : undefined;
        if (grace === undefined) continue;
        affected += 1;
        graceDays = Math.max(graceDays ?? 0, grace);
      }
    }
    return serviceOk({ affected, graceDays });
  } catch (error) {
    return failed('previewTierFeatureRemoval', `tier=${tier} feature=${feature}`, actorUserId, error);
  }
}

/** Add a feature to a tier or take it off; `changed` is false when the cell was already so. */
export async function setTierFeature(
  db: SupabaseClient,
  actorUserId: string,
  rawInput: unknown,
): Promise<ServiceResult<{ changed: boolean }>> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  const parsed = setTierFeatureInputSchema.safeParse(rawInput);
  if (!parsed.success) return invalidInput(parsed.error);
  const input = parsed.data;

  const { data, error } = await db.rpc('set_tier_feature', {
    p_tier: input.tier,
    p_feature: input.feature,
    p_included: input.included,
    p_actor: actorUserId,
  });
  if (error) {
    if ((error as { hint?: string }).hint === 'unknown_feature') return serviceError('invalid', 'Unknown feature.');
    return failed('setTierFeature', `tier=${input.tier} feature=${input.feature}`, actorUserId, error);
  }
  return serviceOk({ changed: data === true });
}
