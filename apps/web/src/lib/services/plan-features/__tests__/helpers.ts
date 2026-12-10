import { fakeDb, type FakeCall, type FakeResult, type FakeResultFor } from '../../__tests__/fake-db';

export const ACTOR = 'actor-1';
export const TEAM_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
export const TEAM_2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
export const TEAM_3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
export const LEAGUE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
export const ORG_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
export const USER_ID = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';
export const COACH_ID = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2';

export interface Person {
  id: string;
  first_name: string;
  last_name: string;
  email?: string | null;
}

/**
 * user_profiles reads: the actor's platform-admin flag (`.eq('id', ACTOR)`),
 * and people's names (`.in('id', ids)`).
 */
export function profiles(options: { isPlatformAdmin?: boolean; people?: Person[] } = {}): FakeResultFor {
  const { isPlatformAdmin = true, people = [] } = options;
  return (call: FakeCall): FakeResult => {
    if (call.filters.id === ACTOR) return { data: { is_platform_admin: isPlatformAdmin } };
    const ids = call.filters.id;
    if (Array.isArray(ids)) return { data: people.filter((person) => ids.includes(person.id)) };
    return { data: null };
  };
}

export interface FeatureRow {
  entity_id: string;
  feature: string;
  enabled: boolean;
  tier: string;
  source: string;
  source_entity_type: string | null;
  source_entity_id: string | null;
  source_name: string | null;
}

/** One resolve_entity_features row; a tier row names its plan owner. */
export function featureRow(entityId: string, feature: string, row: Partial<FeatureRow> = {}): FeatureRow {
  return {
    entity_id: entityId,
    feature,
    enabled: false,
    tier: 'free',
    source: 'none',
    source_entity_type: null,
    source_entity_id: null,
    source_name: null,
    ...row,
  };
}

/** resolve_entity_features answered per entity type. */
export function resolverByType(rows: Partial<Record<'team' | 'league' | 'organization' | 'player', FeatureRow[]>>): FakeResultFor {
  return (call: FakeCall): FakeResult => {
    const payload = call.payload as { p_entity_type: keyof typeof rows; p_entity_ids: string[] };
    const ofType = rows[payload.p_entity_type] ?? [];
    return { data: ofType.filter((row) => payload.p_entity_ids.includes(row.entity_id)) };
  };
}

export interface PlanRow {
  entity_id: string;
  tier: string;
  status: string | null;
  source_entity_type: string | null;
  source_entity_id: string | null;
  source_name: string | null;
}

/** One entity_plans row; with no owner given, the entity has no counting plan (Free). */
export function planRow(entityId: string, row: Partial<PlanRow> = {}): PlanRow {
  return {
    entity_id: entityId,
    tier: 'free',
    status: null,
    source_entity_type: null,
    source_entity_id: null,
    source_name: null,
    ...row,
  };
}

/** entity_plans answered per entity type. */
export function plansByType(rows: Partial<Record<'team' | 'league' | 'organization', PlanRow[]>>): FakeResultFor {
  return (call: FakeCall): FakeResult => {
    const payload = call.payload as { p_entity_type: keyof typeof rows; p_entity_ids: string[] };
    const ofType = rows[payload.p_entity_type] ?? [];
    return { data: ofType.filter((row) => payload.p_entity_ids.includes(row.entity_id)) };
  };
}

export function planDb(results: Record<string, FakeResult | FakeResult[] | FakeResultFor> = {}) {
  const fake = fakeDb(results);
  return {
    ...fake,
    rpcCalls: (name: string) => fake.calls.filter((call) => call.table === `rpc.${name}`).map((call) => call.payload),
    reads: (table: string) => fake.calls.filter((call) => call.table === table && call.op === 'select'),
  };
}

export const NOT_ADMIN = { 'user_profiles.select': profiles({ isPlatformAdmin: false }) };
