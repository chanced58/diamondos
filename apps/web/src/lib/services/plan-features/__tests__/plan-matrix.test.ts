import { Feature } from '@baseball/shared';
import { RESOLVE_CHUNK_SIZE } from '@/lib/features/resolve-chunk-size';
import { loadPlanMatrix, previewTierFeatureRemoval, setTierFeature } from '../plan-matrix';
import type { FakeCall, FakeResult } from '../../__tests__/fake-db';
import {
  ACTOR,
  LEAGUE_ID,
  NOT_ADMIN,
  ORG_ID,
  TEAM_2,
  TEAM_3,
  TEAM_ID,
  USER_ID,
  featureRow,
  planDb,
  profiles,
  resolverByType,
} from './helpers';

// Every catalog feature is enforced today; the refusal is still tested on a stand-in.
jest.mock('@baseball/shared', () => {
  const actual = jest.requireActual('@baseball/shared');
  return { ...actual, isFeatureEnforced: (feature: string) => feature !== actual.Feature.SPRAY_CHARTS };
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('plan matrix services refuse a non-platform-admin', () => {
  it('should answer forbidden for loadPlanMatrix without reading the map', async () => {
    const { db, reads } = planDb(NOT_ADMIN);

    const result = await loadPlanMatrix(db, ACTOR);

    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(reads('plan_tier_features')).toEqual([]);
  });

  it('should answer forbidden for previewTierFeatureRemoval without resolving anything', async () => {
    const { db, rpcCalls } = planDb(NOT_ADMIN);

    const result = await previewTierFeatureRemoval(db, ACTOR, { tier: 'pro', feature: Feature.OPPONENT_TRACKING });

    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpcCalls('resolve_entity_features')).toEqual([]);
  });

  it('should answer forbidden for setTierFeature without writing', async () => {
    const { db, rpcCalls } = planDb(NOT_ADMIN);

    const result = await setTierFeature(db, ACTOR, { tier: 'pro', feature: Feature.OPPONENT_TRACKING, included: false });

    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpcCalls('set_tier_feature')).toEqual([]);
  });
});

describe('loadPlanMatrix', () => {
  it('should group each tier in catalog order and warn when Starter has a feature Pro lacks', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'plan_tier_features.select': {
        data: [
          { tier: 'pro', feature: Feature.OPPONENT_TRACKING },
          { tier: 'starter', feature: Feature.SPRAY_CHARTS },
          { tier: 'starter', feature: Feature.PITCH_TYPE_LOCATION },
          { tier: 'pro', feature: Feature.PITCH_TYPE_LOCATION },
          { tier: 'all_star', feature: Feature.OPPONENT_TRACKING },
          { tier: 'all_star', feature: Feature.PITCH_TYPE_LOCATION },
          { tier: 'pro', feature: 'feature_from_a_newer_migration' },
        ],
      },
      'plan_feature_audit.select': { data: [] },
    });

    const result = await loadPlanMatrix(db, ACTOR);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.tiers).toEqual({
      free: [],
      starter: [Feature.PITCH_TYPE_LOCATION, Feature.SPRAY_CHARTS],
      pro: [Feature.PITCH_TYPE_LOCATION, Feature.OPPONENT_TRACKING],
      all_star: [Feature.PITCH_TYPE_LOCATION, Feature.OPPONENT_TRACKING],
    });
    expect(result.data.warnings).toEqual([
      { feature: Feature.SPRAY_CHARTS, lowerTier: 'starter', higherTier: 'pro' },
      { feature: Feature.SPRAY_CHARTS, lowerTier: 'starter', higherTier: 'all_star' },
    ]);
    expect(result.data.features.map((entry) => entry.key)).toContain(Feature.PLAYER_PRO);
  });

  it('should warn when Free has a feature every paid tier lacks', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'plan_tier_features.select': { data: [{ tier: 'free', feature: Feature.DIRECT_MESSAGES }] },
      'plan_feature_audit.select': { data: [] },
    });

    const result = await loadPlanMatrix(db, ACTOR);

    expect(result.ok && result.data.warnings).toEqual([
      { feature: Feature.DIRECT_MESSAGES, lowerTier: 'free', higherTier: 'starter' },
      { feature: Feature.DIRECT_MESSAGES, lowerTier: 'free', higherTier: 'pro' },
      { feature: Feature.DIRECT_MESSAGES, lowerTier: 'free', higherTier: 'all_star' },
    ]);
  });

  it('should name the actor, the feature and the entity of the latest 50 audit entries', async () => {
    const { db, reads } = planDb({
      'user_profiles.select': profiles({
        people: [
          { id: ACTOR, first_name: 'Chance', last_name: 'Admin' },
          { id: USER_ID, first_name: '', last_name: '', email: 'jamie@example.com' },
        ],
      }),
      'plan_tier_features.select': { data: [] },
      'plan_feature_audit.select': {
        data: [
          {
            id: 3,
            occurred_at: '2026-12-10T10:00:00.123456+00:00',
            actor: ACTOR,
            action: 'override_set',
            tier: null,
            entity_type: 'team',
            entity_id: TEAM_ID,
            feature: Feature.DIRECT_MESSAGES,
            enabled: false,
            note: 'Abuse report',
          },
          {
            id: 2,
            occurred_at: '2026-12-09T10:00:00+00:00',
            actor: ACTOR,
            action: 'override_cleared',
            tier: null,
            entity_type: 'player',
            entity_id: USER_ID,
            feature: Feature.PLAYER_PRO,
            enabled: null,
            note: null,
          },
          {
            id: 1,
            occurred_at: '2026-12-08T10:00:00+00:00',
            actor: null,
            action: 'tier_feature_removed',
            tier: 'starter',
            entity_type: null,
            entity_id: null,
            feature: Feature.SPRAY_CHARTS,
            enabled: null,
            note: null,
          },
        ],
      },
      'teams.select': { data: [{ id: TEAM_ID, name: 'Riverside Hawks 14U' }] },
    });

    const result = await loadPlanMatrix(db, ACTOR);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.audit).toEqual([
      {
        id: 3,
        occurredAt: '2026-12-10T10:00:00.123456+00:00',
        actorName: 'Chance Admin',
        action: 'override_set',
        tier: null,
        entityType: 'team',
        entityId: TEAM_ID,
        entityName: 'Riverside Hawks 14U',
        feature: Feature.DIRECT_MESSAGES,
        featureLabel: 'Direct messages',
        enabled: false,
        note: 'Abuse report',
      },
      expect.objectContaining({ id: 2, entityName: 'jamie@example.com', featureLabel: 'Player Pro' }),
      expect.objectContaining({ id: 1, actorName: null, tier: 'starter', entityName: null, featureLabel: 'Spray charts' }),
    ]);
    const auditRead = reads('plan_feature_audit')[0];
    expect(auditRead.orders).toEqual(['occurred_at', 'id']);
  });

  it('should list what every paid league plan adds', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'plan_tier_features.select': { data: [] },
      'plan_league_features.select': { data: [{ feature: Feature.LEAGUE_MANAGEMENT }] },
      'plan_feature_audit.select': { data: [] },
    });

    const result = await loadPlanMatrix(db, ACTOR);

    expect(result.ok && result.data.leaguePlanFeatures).toEqual([Feature.LEAGUE_MANAGEMENT]);
  });

  it('should answer failed when the map cannot be read', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'plan_tier_features.select': { error: { message: 'boom' } },
      'plan_feature_audit.select': { data: [] },
    });

    const result = await loadPlanMatrix(db, ACTOR);

    expect(result).toMatchObject({ ok: false, code: 'failed' });
  });
});

interface CoveringRow {
  entity_id: string;
  tier: string;
  grace_days: number;
  by_tier: boolean;
  by_addon: boolean;
}

/** One entity_feature_covering_plans row: a plan whose tier covers the feature, unless told otherwise. */
function covering(entityId: string, tier: string, graceDays: number, row: Partial<CoveringRow> = {}): CoveringRow {
  return { entity_id: entityId, tier, grace_days: graceDays, by_tier: true, by_addon: false, ...row };
}

/** entity_feature_covering_plans answered per entity type. */
function coveringByType(rows: Partial<Record<'team' | 'league' | 'organization', CoveringRow[]>>) {
  return (call: FakeCall): FakeResult => {
    const payload = call.payload as { p_entity_type: keyof typeof rows; p_entity_ids: string[] };
    return { data: (rows[payload.p_entity_type] ?? []).filter((row) => payload.p_entity_ids.includes(row.entity_id)) };
  };
}

/** leagues reads: an organization's leagues (by organization_id) and leagues' organizations (by id). */
function leagues(rows: Array<{ id: string; organization_id: string }>) {
  return (call: FakeCall): FakeResult => {
    const byOrganization = call.filters.organization_id as string[] | undefined;
    if (byOrganization) return { data: rows.filter((row) => byOrganization.includes(row.organization_id)) };
    const byId = call.filters.id as string[] | undefined;
    return { data: rows.filter((row) => byId?.includes(row.id)) };
  };
}

describe('previewTierFeatureRemoval', () => {
  it('should read enterprise plans with All-Star ones', async () => {
    const { db, reads } = planDb({ 'user_profiles.select': profiles() });

    await previewTierFeatureRemoval(db, ACTOR, { tier: 'all_star', feature: Feature.OPPONENT_TRACKING });

    expect(reads('subscriptions')[0].filters).toMatchObject({ tier: ['all_star', 'enterprise'] });
  });

  it('should count teams and leagues that get the feature from the tier, leaving out one whose override keeps it', async () => {
    const { db, reads } = planDb({
      'user_profiles.select': profiles(),
      'subscriptions.select': {
        data: [{ entity_type: 'league', team_id: null, league_id: LEAGUE_ID, organization_id: null, tier: 'pro', player_pro_grace_days: 30 }],
      },
      'leagues.select': leagues([{ id: LEAGUE_ID, organization_id: ORG_ID }]),
      'league_members.select': { data: [{ team_id: TEAM_ID }, { team_id: TEAM_2 }] },
      'rpc.resolve_entity_features': resolverByType({
        team: [
          featureRow(TEAM_ID, Feature.OPPONENT_TRACKING, {
            enabled: true,
            tier: 'pro',
            source: 'tier',
            source_entity_type: 'league',
            source_entity_id: LEAGUE_ID,
          }),
          // Its own force-on keeps the feature whatever the tier says.
          featureRow(TEAM_2, Feature.OPPONENT_TRACKING, {
            enabled: true,
            tier: 'pro',
            source: 'override',
            source_entity_type: 'team',
            source_entity_id: TEAM_2,
          }),
        ],
        league: [
          featureRow(LEAGUE_ID, Feature.OPPONENT_TRACKING, {
            enabled: true,
            tier: 'pro',
            source: 'tier',
            source_entity_type: 'league',
            source_entity_id: LEAGUE_ID,
          }),
        ],
        organization: [featureRow(ORG_ID, Feature.OPPONENT_TRACKING, { tier: 'free' })],
      }),
    });

    const result = await previewTierFeatureRemoval(db, ACTOR, { tier: 'pro', feature: Feature.OPPONENT_TRACKING });

    expect(result).toEqual({ ok: true, data: { affected: 2, graceDays: null } });
    const planRead = reads('subscriptions')[0];
    expect(planRead.filters).toMatchObject({ status: ['active', 'trial'], tier: ['pro'] });
  });

  it('should leave leagues that keep a feature through their league plan out of the removal count', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'subscriptions.select': {
        data: [
          { entity_type: 'team', team_id: TEAM_ID, league_id: null, organization_id: null, tier: 'all_star' },
          { entity_type: 'league', team_id: null, league_id: LEAGUE_ID, organization_id: null, tier: 'all_star' },
        ],
      },
      'leagues.select': leagues([{ id: LEAGUE_ID, organization_id: ORG_ID }]),
      'rpc.resolve_entity_features': resolverByType({
        team: [featureRow(TEAM_ID, Feature.LEAGUE_MANAGEMENT, { enabled: true, tier: 'all_star', source: 'tier' })],
        league: [featureRow(LEAGUE_ID, Feature.LEAGUE_MANAGEMENT, { enabled: true, tier: 'all_star', source: 'league_plan' })],
      }),
    });

    const result = await previewTierFeatureRemoval(db, ACTOR, { tier: 'all_star', feature: Feature.LEAGUE_MANAGEMENT });

    expect(result).toEqual({ ok: true, data: { affected: 1, graceDays: null } });
  });

  it('should count only Player Pro coverage that no other plan keeps, with the largest grace of the plans that stop', async () => {
    const tierRow = (entityId: string, ownerType: string, ownerId: string) =>
      featureRow(entityId, Feature.PLAYER_PRO, {
        enabled: true,
        tier: 'pro',
        source: 'tier',
        source_entity_type: ownerType,
        source_entity_id: ownerId,
      });
    const { db, rpcCalls } = planDb({
      'user_profiles.select': profiles(),
      'subscriptions.select': {
        data: [
          { entity_type: 'league', team_id: null, league_id: LEAGUE_ID, organization_id: null, tier: 'pro' },
          { entity_type: 'organization', team_id: null, league_id: null, organization_id: ORG_ID, tier: 'enterprise' },
        ],
      },
      'leagues.select': leagues([{ id: LEAGUE_ID, organization_id: ORG_ID }]),
      'league_members.select': { data: [{ team_id: TEAM_ID }, { team_id: TEAM_2 }, { team_id: TEAM_3 }] },
      'rpc.resolve_entity_features': resolverByType({
        team: [
          tierRow(TEAM_ID, 'league', LEAGUE_ID),
          // The resolver names the tier first, though this plan also has the add-on.
          tierRow(TEAM_2, 'league', LEAGUE_ID),
          tierRow(TEAM_3, 'league', LEAGUE_ID),
        ],
        league: [tierRow(LEAGUE_ID, 'league', LEAGUE_ID)],
        organization: [
          tierRow(ORG_ID, 'organization', ORG_ID),
        ],
      }),
      'rpc.entity_feature_covering_plans': coveringByType({
        team: [
          // Two Pro plans, both stop covering: loses it.
          covering(TEAM_ID, 'pro', 30),
          covering(TEAM_ID, 'pro', 45),
          // The same Pro plan carries the add-on: keeps it.
          covering(TEAM_2, 'pro', 30, { by_addon: true }),
          // Its own Starter plan still covers it: keeps it.
          covering(TEAM_3, 'starter', 10),
          covering(TEAM_3, 'pro', 30),
        ],
        league: [covering(LEAGUE_ID, 'pro', 30), covering(LEAGUE_ID, 'pro', 45)],
        organization: [covering(ORG_ID, 'pro', 45)],
      }),
    });

    const result = await previewTierFeatureRemoval(db, ACTOR, { tier: 'pro', feature: Feature.PLAYER_PRO });

    expect(result).toEqual({ ok: true, data: { affected: 3, graceDays: 45 } });
    const teamCall = (rpcCalls('entity_feature_covering_plans') as Array<{ p_entity_type: string; p_entity_ids: string[]; p_feature: string }>).find(
      (call) => call.p_entity_type === 'team',
    );
    expect(teamCall?.p_feature).toBe(Feature.PLAYER_PRO);
    expect([...(teamCall?.p_entity_ids ?? [])].sort()).toEqual([TEAM_ID, TEAM_2, TEAM_3].sort());
  });

  it('should leave out an entity whose override decides Player Pro', async () => {
    const { db, rpcCalls } = planDb({
      'user_profiles.select': profiles(),
      'subscriptions.select': {
        data: [{ entity_type: 'team', team_id: TEAM_ID, league_id: null, organization_id: null, tier: 'pro' }],
      },
      'rpc.resolve_entity_features': resolverByType({
        team: [
          featureRow(TEAM_ID, Feature.PLAYER_PRO, {
            enabled: true,
            tier: 'pro',
            source: 'override',
            source_entity_type: 'team',
            source_entity_id: TEAM_ID,
          }),
        ],
      }),
      'rpc.entity_feature_covering_plans': coveringByType({ team: [covering(TEAM_ID, 'pro', 30)] }),
    });

    const result = await previewTierFeatureRemoval(db, ACTOR, { tier: 'pro', feature: Feature.PLAYER_PRO });

    expect(result).toEqual({ ok: true, data: { affected: 0, graceDays: null } });
    expect(rpcCalls('entity_feature_covering_plans')).toEqual([]);
  });

  it('should answer failed when the covering plans cannot be read', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'subscriptions.select': {
        data: [{ entity_type: 'team', team_id: TEAM_ID, league_id: null, organization_id: null, tier: 'pro' }],
      },
      'rpc.resolve_entity_features': resolverByType({
        team: [featureRow(TEAM_ID, Feature.PLAYER_PRO, { enabled: true, tier: 'pro', source: 'tier' })],
      }),
      'rpc.entity_feature_covering_plans': { error: { message: 'boom' } },
    });

    const result = await previewTierFeatureRemoval(db, ACTOR, { tier: 'pro', feature: Feature.PLAYER_PRO });

    expect(result).toMatchObject({ ok: false, code: 'failed' });
  });

  it('should count tournament-only teams on Starter, which have no subscription, but not one on a higher plan', async () => {
    const { db, reads } = planDb({
      'user_profiles.select': profiles(),
      'subscriptions.select': { data: [] },
      'tournament_teams.select': { data: [{ team_id: TEAM_ID }, { team_id: TEAM_2 }] },
      'rpc.resolve_entity_features': resolverByType({
        team: [
          featureRow(TEAM_ID, Feature.TOURNAMENTS, { enabled: true, tier: 'starter', source: 'tier', source_entity_type: 'tournament' }),
          featureRow(TEAM_2, Feature.TOURNAMENTS, { enabled: true, tier: 'pro', source: 'tier', source_entity_type: 'team', source_entity_id: TEAM_2 }),
        ],
      }),
    });

    const result = await previewTierFeatureRemoval(db, ACTOR, { tier: 'starter', feature: Feature.TOURNAMENTS });

    expect(result).toEqual({ ok: true, data: { affected: 1, graceDays: null } });
    expect(reads('tournament_teams')[0].filters).toMatchObject({ is_tournament_only: true });
  });

  it('should look at every entity for the Free tier', async () => {
    const { db, rpcCalls } = planDb({
      'user_profiles.select': profiles(),
      'subscriptions.select': { data: [] },
      'teams.select': { data: [{ id: TEAM_ID }] },
      'leagues.select': { data: [{ id: LEAGUE_ID }] },
      'organizations.select': { data: [{ id: ORG_ID }] },
      'rpc.resolve_entity_features': resolverByType({
        team: [featureRow(TEAM_ID, Feature.DIRECT_MESSAGES, { enabled: true, tier: 'free', source: 'tier' })],
        league: [featureRow(LEAGUE_ID, Feature.DIRECT_MESSAGES, { enabled: true, tier: 'starter', source: 'tier' })],
        organization: [featureRow(ORG_ID, Feature.DIRECT_MESSAGES, { enabled: true, tier: 'free', source: 'tier' })],
      }),
    });

    const result = await previewTierFeatureRemoval(db, ACTOR, { tier: 'free', feature: Feature.DIRECT_MESSAGES });

    expect(result).toEqual({ ok: true, data: { affected: 2, graceDays: null } });
    expect(rpcCalls('resolve_entity_features')).toHaveLength(3);
  });

  it('should resolve a limited number of entities per call, so a response stays under the row cap', async () => {
    const teamIds = Array.from({ length: 45 }, (_, index) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`);
    const { db, rpcCalls } = planDb({
      'user_profiles.select': profiles(),
      'subscriptions.select': {
        data: teamIds.map((id) => ({ entity_type: 'team', team_id: id, league_id: null, organization_id: null, tier: 'pro', player_pro_grace_days: 30 })),
      },
      'rpc.resolve_entity_features': { data: [] },
    });

    const result = await previewTierFeatureRemoval(db, ACTOR, { tier: 'pro', feature: Feature.OPPONENT_TRACKING });

    expect(result.ok).toBe(true);
    const calls = rpcCalls('resolve_entity_features') as Array<{ p_entity_type: string; p_entity_ids: string[] }>;
    expect(calls.map((call) => call.p_entity_ids.length)).toEqual([RESOLVE_CHUNK_SIZE, 45 - RESOLVE_CHUNK_SIZE]);
  });

  it('should refuse a feature the app does not check yet without resolving anything', async () => {
    const { db, rpcCalls } = planDb({ 'user_profiles.select': profiles() });

    const result = await previewTierFeatureRemoval(db, ACTOR, { tier: 'starter', feature: Feature.SPRAY_CHARTS });

    expect(result).toEqual({ ok: false, code: 'invalid', error: "This feature isn't enforced yet." });
    expect(rpcCalls('resolve_entity_features')).toEqual([]);
  });

  it('should refuse a tier it does not know', async () => {
    const { db } = planDb({ 'user_profiles.select': profiles() });

    const result = await previewTierFeatureRemoval(db, ACTOR, { tier: 'enterprise', feature: Feature.OPPONENT_TRACKING });

    expect(result).toMatchObject({ ok: false, code: 'invalid' });
  });
});

describe('setTierFeature', () => {
  it('should set one cell and say whether it changed', async () => {
    const { db, rpcCalls } = planDb({ 'user_profiles.select': profiles(), 'rpc.set_tier_feature': { data: true } });

    const result = await setTierFeature(db, ACTOR, { tier: 'starter', feature: Feature.PRACTICE_PLANNING, included: false });

    expect(result).toEqual({ ok: true, data: { changed: true } });
    expect(rpcCalls('set_tier_feature')).toEqual([
      { p_tier: 'starter', p_feature: Feature.PRACTICE_PLANNING, p_included: false, p_actor: ACTOR },
    ]);
  });

  it('should refuse a feature the app does not check yet without writing', async () => {
    const { db, rpcCalls } = planDb({ 'user_profiles.select': profiles() });

    const result = await setTierFeature(db, ACTOR, { tier: 'pro', feature: Feature.SPRAY_CHARTS, included: false });

    expect(result).toEqual({ ok: false, code: 'invalid', error: "This feature isn't enforced yet." });
    expect(rpcCalls('set_tier_feature')).toEqual([]);
  });

  it('should answer invalid for a feature the database does not know', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.set_tier_feature': { error: { code: '22023', hint: 'unknown_feature', message: 'Unknown feature' } },
    });

    const result = await setTierFeature(db, ACTOR, { tier: 'starter', feature: Feature.PRACTICE_PLANNING, included: true });

    expect(result).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('should refuse input that is not a tier cell', async () => {
    const { db, rpcCalls } = planDb({ 'user_profiles.select': profiles() });

    const result = await setTierFeature(db, ACTOR, { tier: 'starter', feature: 'nope', included: true });

    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpcCalls('set_tier_feature')).toEqual([]);
  });
});
