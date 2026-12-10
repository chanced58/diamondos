import { Feature } from '@baseball/shared';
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
    });
    expect(result.data.warnings).toEqual([{ feature: Feature.SPRAY_CHARTS, lowerTier: 'starter', higherTier: 'pro' }]);
    expect(result.data.features.map((entry) => entry.key)).toContain(Feature.PLAYER_PRO);
  });

  it('should warn when Free has a feature Starter and Pro lack', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'plan_tier_features.select': { data: [{ tier: 'free', feature: Feature.DIRECT_MESSAGES }] },
      'plan_feature_audit.select': { data: [] },
    });

    const result = await loadPlanMatrix(db, ACTOR);

    expect(result.ok && result.data.warnings).toEqual([
      { feature: Feature.DIRECT_MESSAGES, lowerTier: 'free', higherTier: 'starter' },
      { feature: Feature.DIRECT_MESSAGES, lowerTier: 'free', higherTier: 'pro' },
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
    expect(planRead.filters).toMatchObject({ status: ['active', 'trial'], tier: ['pro', 'enterprise'] });
  });

  it('should count Player Pro coverage from plans on the tier and give their largest grace', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'subscriptions.select': {
        data: [
          { entity_type: 'league', team_id: null, league_id: LEAGUE_ID, organization_id: null, tier: 'pro', player_pro_grace_days: 30 },
          { entity_type: 'organization', team_id: null, league_id: null, organization_id: ORG_ID, tier: 'enterprise', player_pro_grace_days: 45 },
        ],
      },
      'leagues.select': leagues([{ id: LEAGUE_ID, organization_id: ORG_ID }]),
      'league_members.select': { data: [{ team_id: TEAM_ID }, { team_id: TEAM_2 }, { team_id: TEAM_3 }] },
      'rpc.resolve_entity_features': resolverByType({
        team: [
          featureRow(TEAM_ID, Feature.PLAYER_PRO, {
            enabled: true,
            tier: 'free',
            source: 'tier',
            source_entity_type: 'league',
            source_entity_id: LEAGUE_ID,
          }),
          // Covered by the add-on only: removing the feature from a tier changes nothing.
          featureRow(TEAM_2, Feature.PLAYER_PRO, {
            enabled: true,
            tier: 'pro',
            source: 'addon',
            source_entity_type: 'league',
            source_entity_id: LEAGUE_ID,
          }),
          // Covered by its own Starter plan: not a Pro plan.
          featureRow(TEAM_3, Feature.PLAYER_PRO, {
            enabled: true,
            tier: 'starter',
            source: 'tier',
            source_entity_type: 'team',
            source_entity_id: TEAM_3,
          }),
        ],
        league: [
          featureRow(LEAGUE_ID, Feature.PLAYER_PRO, {
            enabled: true,
            tier: 'pro',
            source: 'tier',
            source_entity_type: 'league',
            source_entity_id: LEAGUE_ID,
          }),
        ],
        organization: [
          featureRow(ORG_ID, Feature.PLAYER_PRO, {
            enabled: true,
            tier: 'pro',
            source: 'tier',
            source_entity_type: 'organization',
            source_entity_id: ORG_ID,
          }),
        ],
      }),
    });

    const result = await previewTierFeatureRemoval(db, ACTOR, { tier: 'pro', feature: Feature.PLAYER_PRO });

    expect(result).toEqual({ ok: true, data: { affected: 3, graceDays: 45 } });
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

  it('should resolve no more than 40 entities per call, so a response stays under the row cap', async () => {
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
    expect(calls.map((call) => call.p_entity_ids.length)).toEqual([40, 5]);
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

    const result = await setTierFeature(db, ACTOR, { tier: 'starter', feature: Feature.SPRAY_CHARTS, included: false });

    expect(result).toEqual({ ok: true, data: { changed: true } });
    expect(rpcCalls('set_tier_feature')).toEqual([
      { p_tier: 'starter', p_feature: Feature.SPRAY_CHARTS, p_included: false, p_actor: ACTOR },
    ]);
  });

  it('should answer invalid for a feature the database does not know', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.set_tier_feature': { error: { code: '22023', hint: 'unknown_feature', message: 'Unknown feature' } },
    });

    const result = await setTierFeature(db, ACTOR, { tier: 'starter', feature: Feature.SPRAY_CHARTS, included: true });

    expect(result).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('should refuse input that is not a tier cell', async () => {
    const { db, rpcCalls } = planDb({ 'user_profiles.select': profiles() });

    const result = await setTierFeature(db, ACTOR, { tier: 'starter', feature: 'nope', included: true });

    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpcCalls('set_tier_feature')).toEqual([]);
  });
});
