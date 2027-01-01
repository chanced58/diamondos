import type { SupabaseClient } from '@supabase/supabase-js';
import { Feature } from '@baseball/shared';
import { resolveFeatureRows, type PlanOwnerType } from '../plan-features/entity-features';
import { readOrganizationLeagueIds, type BillingPageData } from './load-billing';

/** Features an organization doesn't have through its teams: the app checks them on its leagues or on itself. */
export const NOT_TEAM_LEVEL: ReadonlySet<string> = new Set([
  Feature.CUSTOM_REGISTRATION_FORM,
  Feature.LEAGUE_MANAGEMENT,
]);

export interface FeatureChange {
  gained: ReadonlySet<string>;
  lost: ReadonlySet<string>;
  /** What an override gives the owner after the change (`preview_plan_change`). */
  overridden: readonly string[];
}

/**
 * What the owner has now and keeps through the change, and what its leagues
 * have now, as read for that. A failed read throws:
 * a customer isn't told they keep something on a guess, so this doesn't use
 * `loadFeatures`, which falls back to the plan's default features.
 */
export async function keptFeatures(
  db: SupabaseClient,
  page: BillingPageData,
  change: FeatureChange,
): Promise<{ kept: ReadonlySet<string>; leagues: LeagueFeatures }> {
  const stays = (feature: string): boolean => !change.lost.has(feature) && !change.gained.has(feature);
  const { has, overridden, leagues } =
    page.owner.type === 'team' ? await teamHas(db, page, change) : await organizationHas(db, page, change);
  return { kept: new Set([...has, ...overridden].filter(stays)), leagues };
}

/** Each of an organization's leagues with its features; undefined for one that came back empty. */
export type LeagueFeatures = ReadonlyMap<string, ReadonlySet<string> | undefined>;

interface Kept {
  has: readonly string[];
  overridden: readonly string[];
  /** Empty for a team. */
  leagues: LeagueFeatures;
}

async function teamHas(db: SupabaseClient, { owner }: BillingPageData, change: FeatureChange): Promise<Kept> {
  const [features = new Set<string>()] = (await enabledFeatures(db, 'team', [owner.id])).values();
  return { has: [...features], overridden: change.overridden, leagues: new Map() };
}

/**
 * An organization has a team-level feature when every team on its bill has it,
 * the registration form when it does itself, and league management when it and
 * all of its leagues do. An override of its own is left out where one of its
 * teams, or for league management one of its leagues, is without the feature
 * all the same.
 */
async function organizationHas(
  db: SupabaseClient,
  { owner, teams }: BillingPageData,
  change: FeatureChange,
): Promise<Kept> {
  const counted = teams.list.filter((team) => team.counted).map((team) => team.id);
  const [own, [leagueIds, leagueSets], teamSets] = await Promise.all([
    enabledFeatures(db, 'organization', [owner.id]),
    readOrganizationLeagueIds(db, owner.id).then(async (ids) => [ids, await enabledFeatures(db, 'league', ids)] as const),
    enabledFeatures(db, 'team', counted),
  ]);
  const everyTeamHas = (feature: string): boolean => [...teamSets.values()].every((set) => set.has(feature));
  const everyLeagueHas = (feature: string): boolean => [...leagueSets.values()].every((set) => set.has(feature));

  const reachesAll = (feature: string): boolean => {
    if (feature === Feature.LEAGUE_MANAGEMENT) return everyLeagueHas(feature);
    return NOT_TEAM_LEVEL.has(feature) || everyTeamHas(feature);
  };

  const [firstTeam = new Set<string>()] = teamSets.values();
  const ofTeams = [...firstTeam].filter((feature) => !NOT_TEAM_LEVEL.has(feature) && everyTeamHas(feature));
  const ofItself = [...(own.get(owner.id) ?? [])].filter(
    (feature) =>
      feature === Feature.CUSTOM_REGISTRATION_FORM || (feature === Feature.LEAGUE_MANAGEMENT && everyLeagueHas(feature)),
  );
  return {
    has: [...ofTeams, ...ofItself],
    overridden: change.overridden.filter(reachesAll),
    leagues: new Map(leagueIds.map((id) => [id, leagueSets.get(id)])),
  };
}

/** The enabled features of each entity, by id. Throws when they can't be read. */
export async function enabledFeatures(
  db: SupabaseClient,
  type: PlanOwnerType,
  ids: readonly string[],
): Promise<Map<string, ReadonlySet<string>>> {
  const sets = new Map<string, Set<string>>();
  for (const { entity_id: id, feature, enabled } of await resolveFeatureRows(db, type, ids)) {
    const set = sets.get(id) ?? new Set<string>();
    sets.set(id, set);
    if (enabled) set.add(feature);
  }
  return sets;
}
