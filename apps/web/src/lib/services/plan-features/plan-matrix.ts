import type { SupabaseClient } from '@supabase/supabase-js';
import {
  FEATURE_CATALOG,
  Feature,
  isFeatureEnforced,
  setTierFeatureInputSchema,
  type FeatureCatalogEntry,
  type OverrideEntityType,
} from '@baseball/shared';
import { RESOLVE_CHUNK_SIZE } from '@/lib/features/resolve-chunk-size';
import { authorizePlatformAdmin } from '../organizations/authorize';
import { invalidInput, serviceError, serviceOk, type ServiceResult } from '../result';
import {
  MATRIX_TIERS,
  NOT_ENFORCED_MESSAGE,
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
  /** What every paid league and organization plan includes on top of its tier. */
  leaguePlanFeatures: Feature[];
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
  const tiers = { free: [], starter: [], pro: [], all_star: [] } as Record<MatrixTier, Feature[]>;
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

/** The tier map, its warnings, what league plans add and the last 50 audit entries. */
export async function loadPlanMatrix(db: SupabaseClient, actorUserId: string): Promise<ServiceResult<PlanMatrix>> {
  const access = await authorizePlatformAdmin(db, actorUserId);
  if (!access.ok) return access;

  try {
    const [tierRead, leagueRead, auditRead] = await Promise.all([
      db.from('plan_tier_features').select('tier, feature'),
      db.from('plan_league_features').select('feature'),
      db
        .from('plan_feature_audit')
        .select('id, occurred_at, actor, action, tier, entity_type, entity_id, feature, enabled, note')
        .order('occurred_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(AUDIT_LIMIT),
    ]);
    if (tierRead.error) throw tierRead.error;
    if (leagueRead.error) throw leagueRead.error;
    if (auditRead.error) throw auditRead.error;

    const tierRows = ((tierRead.data ?? []) as Array<{ tier: string; feature: string }>).filter((row) =>
      CATALOG_KEYS.has(row.feature),
    );
    const tiers = groupTiers(tierRows);
    const inLeaguePlans = new Set(((leagueRead.data ?? []) as Array<{ feature: string }>).map((row) => row.feature));
    const leaguePlanFeatures = FEATURE_CATALOG.filter((entry) => inLeaguePlans.has(entry.key)).map((entry) => entry.key);
    const audit = await describeAudit(db, (auditRead.data ?? []) as AuditRow[]);
    return serviceOk({ features: FEATURE_CATALOG, tiers, leaguePlanFeatures, warnings: tierWarnings(tiers), audit });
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
 * those leagues. A superset of who such a plan can cover; the resolver decides.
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

/** Owners of the counting plans whose tier reads as `tier`. */
async function readTierPlanOwners(db: SupabaseClient, tier: MatrixTier): Promise<EntityIds> {
  const storedTiers = tier === 'all_star' ? ['all_star', 'enterprise'] : [tier];
  const records = await readAll<PlanRecordRow>((from, to) =>
    db
      .from('subscriptions')
      .select('entity_type, team_id, league_id, organization_id, tier')
      .in('entity_type', [...PLAN_OWNER_TYPES])
      .in('status', ['active', 'trial'])
      .in('tier', storedTiers)
      .order('id')
      .range(from, to),
  );
  const owners = emptyEntityIds();
  for (const record of records) {
    const ownerId = recordOwnerId(record);
    if (ownerId) owners[record.entity_type].add(ownerId);
  }
  return owners;
}

/**
 * Every team made for a tournament. Such a team is on Starter with no plan
 * record behind it (`private.entity_plan_tier`), so no plan owner leads to it.
 */
async function readTournamentOnlyTeams(db: SupabaseClient): Promise<string[]> {
  const rows = await readAll<{ team_id: string }>((from, to) =>
    db
      .from('tournament_teams')
      .select('team_id')
      .eq('is_tournament_only', true)
      .order('team_id')
      .order('tournament_id')
      .range(from, to),
  );
  return rows.map((row) => row.team_id);
}

/** Every team, league and organization that can be on `tier`; the resolver decides which are. */
async function tierCandidates(db: SupabaseClient, tier: MatrixTier): Promise<EntityIds> {
  if (tier === 'free') return allEntities(db);
  const candidates = await entitiesReachedBy(db, await readTierPlanOwners(db, tier));
  if (tier === 'starter') for (const id of await readTournamentOnlyTeams(db)) candidates.team.add(id);
  return candidates;
}

/** One row of `entity_feature_covering_plans`: an open plan covering a person-level feature for an entity. */
interface CoveringPlanRow {
  entity_id: string;
  tier: string;
  grace_days: number | null;
  by_tier: boolean;
  by_addon: boolean;
}

/** Every plan covering `feature` for each entity, keyed by entity id. Throws on error. */
async function readCoveringPlans(
  db: SupabaseClient,
  entityType: PlanOwnerType,
  entityIds: readonly string[],
  feature: Feature,
): Promise<Map<string, CoveringPlanRow[]>> {
  const ids = [...new Set(entityIds)];
  const plans = new Map<string, CoveringPlanRow[]>();
  for (let start = 0; start < ids.length; start += RESOLVE_CHUNK_SIZE) {
    const { data, error } = await db.rpc('entity_feature_covering_plans', {
      p_entity_type: entityType,
      p_entity_ids: ids.slice(start, start + RESOLVE_CHUNK_SIZE),
      p_feature: feature,
    });
    if (error) throw error;
    for (const row of (data ?? []) as CoveringPlanRow[]) plans.set(row.entity_id, [...(plans.get(row.entity_id) ?? []), row]);
  }
  return plans;
}

/**
 * Whether an entity whose plans give it a person-level feature loses it once
 * `tier` stops including it, and the largest grace of the plans that stop
 * covering it. It keeps the feature while any covering plan is left: an
 * add-on, or a plan on another tier that includes it.
 */
function personLevelLoss(plans: readonly CoveringPlanRow[], tier: MatrixTier): { lost: boolean; graceDays: number } {
  const stopping = plans.filter((plan) => plan.by_tier && !plan.by_addon && effectiveTier(plan.tier) === tier);
  const lost = stopping.length > 0 && stopping.length === plans.length;
  return { lost, graceDays: Math.max(0, ...stopping.map((plan) => plan.grace_days ?? 0)) };
}

/**
 * Exactly how many teams, leagues and organizations lose `feature` if it
 * comes off `tier`. A team-level feature: those on that tier that get the
 * feature from it today (an entity whose override decides it, or whose league
 * plan gives it whatever the tier says, is left out). A
 * person-level feature (Player Pro): those whose plans give it today and that
 * have no covering plan left once the tier stops including it (an add-on or
 * another tier's plan keeps it); `graceDays` is the largest grace of the plans
 * that stop covering them, since plan-earned grace keeps running after the
 * removal. A feature the app doesn't check yet is refused (`invalid`).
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
  if (!isFeatureEnforced(feature)) return serviceError('invalid', NOT_ENFORCED_MESSAGE);
  const personLevel = FEATURE_CATALOG.find((entry) => entry.key === feature)?.scope === 'user';

  try {
    const candidates = await tierCandidates(db, tier);

    let affected = 0;
    let graceDays: number | null = null;
    for (const type of PLAN_OWNER_TYPES) {
      const rows = (await resolveFeatureRows(db, type, [...candidates[type]])).filter((row) => row.feature === feature);
      if (!personLevel) {
        affected += rows.filter((row) => row.enabled && row.source === 'tier' && effectiveTier(row.tier) === tier).length;
        continue;
      }
      // Entities whose plans decide the feature today (no override does) and give it.
      const planCovered = rows
        .filter((row) => row.enabled && (row.source === 'tier' || row.source === 'addon'))
        .map((row) => row.entity_id);
      const coveringPlans = await readCoveringPlans(db, type, planCovered, feature);
      for (const entityId of planCovered) {
        const loss = personLevelLoss(coveringPlans.get(entityId) ?? [], tier);
        if (!loss.lost) continue;
        affected += 1;
        graceDays = Math.max(graceDays ?? 0, loss.graceDays);
      }
    }
    return serviceOk({ affected, graceDays });
  } catch (error) {
    return failed('previewTierFeatureRemoval', `tier=${tier} feature=${feature}`, actorUserId, error);
  }
}

/**
 * Add a feature to a tier or take it off; `changed` is false when the cell was
 * already so. A feature the app doesn't check yet is refused (`invalid`).
 */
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
  if (!isFeatureEnforced(input.feature)) return serviceError('invalid', NOT_ENFORCED_MESSAGE);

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
