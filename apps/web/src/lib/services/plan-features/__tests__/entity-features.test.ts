import { Feature, FEATURE_CATALOG } from '@baseball/shared';
import { STALE_EDIT_MESSAGE } from '../../player-development/messages';
import { loadEntityFeatures, setFeatureOverride } from '../entity-features';
import {
  ACTOR,
  LEAGUE_ID,
  NOT_ADMIN,
  ORG_ID,
  TEAM_ID,
  USER_ID,
  featureRow,
  planDb,
  planRow,
  plansByType,
  profiles,
  resolverByType,
} from './helpers';

// Every catalog feature is enforced today; the refusal is still tested on a stand-in.
jest.mock('@baseball/shared', () => {
  const actual = jest.requireActual('@baseball/shared');
  return { ...actual, isFeatureEnforced: (feature: string) => feature !== actual.Feature.SPRAY_CHARTS };
});

/** Postgres keeps microseconds; the service must hand them back untouched. */
const UPDATED_AT = '2026-12-03T15:04:05.123456+00:00';

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('entity feature services refuse a non-platform-admin', () => {
  it('should answer forbidden for loadEntityFeatures', async () => {
    const { db, rpcCalls } = planDb(NOT_ADMIN);

    const result = await loadEntityFeatures(db, ACTOR, { entityType: 'team', entityId: TEAM_ID });

    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpcCalls('resolve_entity_features')).toEqual([]);
  });

  it('should answer forbidden for setFeatureOverride without writing', async () => {
    const { db, rpcCalls } = planDb(NOT_ADMIN);

    const result = await setFeatureOverride(db, ACTOR, {
      entityType: 'team',
      entityId: TEAM_ID,
      feature: Feature.DIRECT_MESSAGES,
      state: 'off',
    });

    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpcCalls('set_feature_override')).toEqual([]);
  });
});

describe('setFeatureOverride', () => {
  it('should force a feature off with the note and the version the editor showed', async () => {
    const { db, rpcCalls } = planDb({
      'user_profiles.select': profiles(),
      'rpc.set_feature_override': { data: [{ id: 'override-1', updated_at: UPDATED_AT }] },
    });

    const result = await setFeatureOverride(db, ACTOR, {
      entityType: 'team',
      entityId: TEAM_ID,
      feature: Feature.DIRECT_MESSAGES,
      state: 'off',
      note: 'Abuse report 12/2',
      expectedUpdatedAt: '2026-12-02T09:00:00.654321+00:00',
    });

    expect(result).toEqual({ ok: true, data: { updatedAt: UPDATED_AT } });
    expect(rpcCalls('set_feature_override')).toEqual([
      {
        p_entity_type: 'team',
        p_entity_id: TEAM_ID,
        p_feature: Feature.DIRECT_MESSAGES,
        p_enabled: false,
        p_note: 'Abuse report 12/2',
        p_actor: ACTOR,
        p_expected_updated_at: '2026-12-02T09:00:00.654321+00:00',
        p_expect_absent: false,
      },
    ]);
  });

  it('should pass on that the editor showed no override', async () => {
    const { db, rpcCalls } = planDb({
      'user_profiles.select': profiles(),
      'rpc.set_feature_override': { data: [{ id: 'override-1', updated_at: UPDATED_AT }] },
    });

    const result = await setFeatureOverride(db, ACTOR, {
      entityType: 'team',
      entityId: TEAM_ID,
      feature: Feature.DIRECT_MESSAGES,
      state: 'on',
      expectAbsent: true,
    });

    expect(result).toEqual({ ok: true, data: { updatedAt: UPDATED_AT } });
    expect(rpcCalls('set_feature_override')[0]).toMatchObject({ p_expected_updated_at: null, p_expect_absent: true });
  });

  it('should answer conflict when another admin added the first override meanwhile', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.set_feature_override': { error: { code: 'P0001', hint: 'override_changed', message: 'This override changed' } },
    });

    const result = await setFeatureOverride(db, ACTOR, {
      entityType: 'team',
      entityId: TEAM_ID,
      feature: Feature.DIRECT_MESSAGES,
      state: 'off',
      expectAbsent: true,
    });

    expect(result).toEqual({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
  });

  it('should refuse input that names both a version and no override', async () => {
    const { db, rpcCalls } = planDb({ 'user_profiles.select': profiles() });

    const result = await setFeatureOverride(db, ACTOR, {
      entityType: 'team',
      entityId: TEAM_ID,
      feature: Feature.DIRECT_MESSAGES,
      state: 'off',
      expectAbsent: true,
      expectedUpdatedAt: UPDATED_AT,
    });

    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpcCalls('set_feature_override')).toEqual([]);
  });

  it('should refuse a feature the app does not check yet without writing', async () => {
    const { db, rpcCalls } = planDb({ 'user_profiles.select': profiles() });

    const result = await setFeatureOverride(db, ACTOR, {
      entityType: 'team',
      entityId: TEAM_ID,
      feature: Feature.SPRAY_CHARTS,
      state: 'off',
    });

    expect(result).toEqual({ ok: false, code: 'invalid', error: "This feature isn't enforced yet." });
    expect(rpcCalls('set_feature_override')).toEqual([]);
  });

  it('should clear the override when the editor goes back to following the plan', async () => {
    const { db, rpcCalls } = planDb({
      'user_profiles.select': profiles(),
      'rpc.set_feature_override': { data: [{ id: null, updated_at: null }] },
    });

    const result = await setFeatureOverride(db, ACTOR, {
      entityType: 'league',
      entityId: LEAGUE_ID,
      feature: Feature.OPPONENT_TRACKING,
      state: 'follow',
    });

    expect(result).toEqual({ ok: true, data: { updatedAt: null } });
    expect(rpcCalls('set_feature_override')[0]).toMatchObject({ p_enabled: null, p_note: null, p_expected_updated_at: null });
  });

  it('should answer conflict with the stale-edit message when the override changed since it was opened', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.set_feature_override': { error: { code: 'P0001', hint: 'override_changed', message: 'This override changed' } },
    });

    const result = await setFeatureOverride(db, ACTOR, {
      entityType: 'team',
      entityId: TEAM_ID,
      feature: Feature.DIRECT_MESSAGES,
      state: 'on',
      expectedUpdatedAt: UPDATED_AT,
    });

    expect(result).toEqual({ ok: false, code: 'conflict', error: STALE_EDIT_MESSAGE });
  });

  it('should answer not_found for an entity that does not exist', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.set_feature_override': { error: { code: 'P0002', hint: 'override_entity_not_found', message: 'No team' } },
    });

    const result = await setFeatureOverride(db, ACTOR, {
      entityType: 'team',
      entityId: TEAM_ID,
      feature: Feature.DIRECT_MESSAGES,
      state: 'on',
    });

    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should answer invalid for a team feature on a player', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.set_feature_override': { error: { code: '22023', hint: 'feature_not_user_scoped', message: 'person-level' } },
    });

    const result = await setFeatureOverride(db, ACTOR, {
      entityType: 'player',
      entityId: USER_ID,
      feature: Feature.PRACTICE_PLANNING,
      state: 'on',
    });

    expect(result).toMatchObject({ ok: false, code: 'invalid', error: 'A player can only get person-level features.' });
  });

  it('should answer failed for anything else', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.set_feature_override': { error: { code: '57014', message: 'timeout' } },
    });

    const result = await setFeatureOverride(db, ACTOR, {
      entityType: 'team',
      entityId: TEAM_ID,
      feature: Feature.DIRECT_MESSAGES,
      state: 'on',
    });

    expect(result).toMatchObject({ ok: false, code: 'failed' });
  });
});

describe('loadEntityFeatures', () => {
  const teamChain = {
    data: [
      { level: 0, entity_type: 'team', entity_id: TEAM_ID, name: 'Riverside Hawks 14U' },
      { level: 1, entity_type: 'league', entity_id: LEAGUE_ID, name: 'Metro Youth League' },
      { level: 2, entity_type: 'organization', entity_id: ORG_ID, name: 'Metro Baseball' },
    ],
  };

  it('should list every feature of a team with why, its own overrides and the plan it gets', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles({ people: [{ id: ACTOR, first_name: 'Chance', last_name: 'Admin' }] }),
      'rpc.entity_override_chain': teamChain,
      'rpc.resolve_entity_features': resolverByType({
        team: [
          featureRow(TEAM_ID, Feature.PRACTICE_PLANNING, {
            enabled: true,
            tier: 'pro',
            source: 'tier',
            source_entity_type: 'league',
            source_entity_id: LEAGUE_ID,
            source_name: 'Metro Youth League',
          }),
          featureRow(TEAM_ID, Feature.DIRECT_MESSAGES, {
            enabled: false,
            tier: 'pro',
            source: 'override',
            source_entity_type: 'team',
            source_entity_id: TEAM_ID,
            source_name: 'Riverside Hawks 14U',
          }),
          featureRow(TEAM_ID, Feature.PLAYER_PRO, { tier: 'pro' }),
        ],
      }),
      'feature_overrides.select': {
        data: [{ feature: Feature.DIRECT_MESSAGES, enabled: false, note: 'Abuse report 12/2', set_by: ACTOR, updated_at: UPDATED_AT }],
      },
      'leagues.select': { data: { organization_id: ORG_ID } },
      'rpc.entity_plans': plansByType({
        team: [
          planRow(TEAM_ID, {
            tier: 'pro',
            status: 'trial',
            source_entity_type: 'league',
            source_entity_id: LEAGUE_ID,
            source_name: 'Metro Youth League',
          }),
        ],
      }),
      'subscriptions.select': { data: [] },
    });

    const result = await loadEntityFeatures(db, ACTOR, { entityType: 'team', entityId: TEAM_ID });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.entity).toEqual({
      type: 'team',
      id: TEAM_ID,
      name: 'Riverside Hawks 14U',
      adminHref: `/admin/organizations/${ORG_ID}/leagues/${LEAGUE_ID}/teams/${TEAM_ID}`,
    });
    expect(result.data.plan).toEqual({ tier: 'pro', status: 'trial', sourceLabel: 'from league Metro Youth League' });
    expect(result.data.playerPro).toBeNull();
    expect(result.data.features.map((row) => row.feature.key)).toEqual([
      Feature.DIRECT_MESSAGES,
      Feature.PRACTICE_PLANNING,
      Feature.PLAYER_PRO,
    ]);
    expect(result.data.features[0]).toEqual({
      feature: FEATURE_CATALOG.find((entry) => entry.key === Feature.DIRECT_MESSAGES),
      enabled: false,
      source: 'override',
      sourceName: 'Riverside Hawks 14U',
      sourceEntityType: 'team',
      playerProDetail: null,
      override: { state: 'off', note: 'Abuse report 12/2', setByName: 'Chance Admin', updatedAt: UPDATED_AT },
    });
    expect(result.data.features[1]).toMatchObject({ enabled: true, source: 'tier', sourceName: 'Metro Youth League', override: null });
  });

  it('should name the plan owner from SQL even when no feature comes from the tier', async () => {
    // Every feature of the inherited Pro plan is overridden or absent, so no
    // feature row names the plan; entity_plans still does.
    const { db, rpcCalls } = planDb({
      'user_profiles.select': profiles(),
      'rpc.entity_override_chain': teamChain,
      'rpc.resolve_entity_features': resolverByType({
        team: [
          featureRow(TEAM_ID, Feature.PRACTICE_PLANNING, {
            enabled: false,
            tier: 'pro',
            source: 'override',
            source_entity_type: 'team',
            source_entity_id: TEAM_ID,
            source_name: 'Riverside Hawks 14U',
          }),
          featureRow(TEAM_ID, Feature.PLAYER_PRO, { tier: 'pro' }),
        ],
      }),
      'feature_overrides.select': {
        data: [{ feature: Feature.PRACTICE_PLANNING, enabled: false, note: null, set_by: null, updated_at: UPDATED_AT }],
      },
      'leagues.select': { data: { organization_id: ORG_ID } },
      'rpc.entity_plans': plansByType({
        team: [
          planRow(TEAM_ID, {
            tier: 'pro',
            status: 'active',
            source_entity_type: 'league',
            source_entity_id: LEAGUE_ID,
            source_name: 'Metro Youth League',
          }),
        ],
      }),
      'subscriptions.select': { data: [] },
    });

    const result = await loadEntityFeatures(db, ACTOR, { entityType: 'team', entityId: TEAM_ID });

    expect(result.ok && result.data.plan).toEqual({ tier: 'pro', status: 'active', sourceLabel: 'from league Metro Youth League' });
    expect(rpcCalls('entity_plans')).toEqual([{ p_entity_type: 'team', p_entity_ids: [TEAM_ID] }]);
  });

  it('should show a past due plan of its own when no plan counts', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.entity_override_chain': { data: [{ level: 0, entity_type: 'team', entity_id: TEAM_ID, name: 'Hawks' }] },
      'rpc.resolve_entity_features': resolverByType({ team: [featureRow(TEAM_ID, Feature.PRACTICE_PLANNING)] }),
      'feature_overrides.select': { data: [] },
      'rpc.entity_plans': plansByType({ team: [planRow(TEAM_ID)] }),
      'subscriptions.select': {
        data: [{ entity_type: 'team', team_id: TEAM_ID, league_id: null, organization_id: null, tier: 'pro', status: 'past_due' }],
      },
    });

    const result = await loadEntityFeatures(db, ACTOR, { entityType: 'team', entityId: TEAM_ID });

    expect(result.ok && result.data.plan).toEqual({ tier: 'free', status: 'past_due', sourceLabel: 'own plan' });
  });

  it('should list only person-level features for a player, with their Player Pro', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.entity_override_chain': { data: [{ level: 0, entity_type: 'player', entity_id: USER_ID, name: 'Jamie Ortiz' }] },
      'rpc.resolve_entity_features': resolverByType({
        player: [
          featureRow(USER_ID, Feature.PLAYER_PRO, { source: 'none' }),
          featureRow(USER_ID, Feature.DIRECT_MESSAGES, { source: 'none' }),
        ],
      }),
      'feature_overrides.select': { data: [] },
      'rpc.player_pro_status': {
        data: [{ user_id: USER_ID, is_pro: true, source: 'roster', source_name: 'Riverside Hawks 14U', grace_until: null }],
      },
    });

    const result = await loadEntityFeatures(db, ACTOR, { entityType: 'player', entityId: USER_ID });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.entity).toEqual({ type: 'player', id: USER_ID, name: 'Jamie Ortiz', adminHref: '/admin/players' });
    expect(result.data.plan).toBeNull();
    expect(result.data.playerPro).toEqual({ isPro: true, source: 'roster', sourceName: 'Riverside Hawks 14U', graceUntil: null });
    expect(result.data.features.map((row) => row.feature.key)).toEqual([Feature.PLAYER_PRO]);
    // The resolver knows only overrides for a player; Player Pro comes from player_pro_status.
    expect(result.data.features[0]).toMatchObject({
      enabled: true,
      source: 'player_pro',
      playerProDetail: 'Included with Riverside Hawks 14U',
      override: null,
    });
  });

  it.each([
    ['own', null, 'Own Player Pro subscription'],
    ['roster', 'Metro League', 'Included with Metro League'],
    ['grace', null, expect.stringContaining('In grace until')],
  ])('should show Player Pro on for a player with %s coverage', async (source, sourceName, detail) => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.entity_override_chain': { data: [{ level: 0, entity_type: 'player', entity_id: USER_ID, name: 'Jamie Ortiz' }] },
      'rpc.resolve_entity_features': resolverByType({ player: [featureRow(USER_ID, Feature.PLAYER_PRO, { source: 'none' })] }),
      'feature_overrides.select': { data: [] },
      'rpc.player_pro_status': {
        data: [{ user_id: USER_ID, is_pro: true, source, source_name: sourceName, grace_until: '2027-01-15T12:00:00Z' }],
      },
    });

    const result = await loadEntityFeatures(db, ACTOR, { entityType: 'player', entityId: USER_ID });

    expect(result.ok && result.data.features[0]).toMatchObject({ enabled: true, source: 'player_pro', playerProDetail: detail });
  });

  it('should leave Player Pro off for a player without it', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.entity_override_chain': { data: [{ level: 0, entity_type: 'player', entity_id: USER_ID, name: 'Jamie Ortiz' }] },
      'rpc.resolve_entity_features': resolverByType({ player: [featureRow(USER_ID, Feature.PLAYER_PRO, { source: 'none' })] }),
      'feature_overrides.select': { data: [] },
      'rpc.player_pro_status': { data: [{ user_id: USER_ID, is_pro: false, source: 'none', source_name: null, grace_until: null }] },
    });

    const result = await loadEntityFeatures(db, ACTOR, { entityType: 'player', entityId: USER_ID });

    expect(result.ok && result.data.features[0]).toMatchObject({ enabled: false, source: 'none', playerProDetail: null });
  });

  it('should link a team in no league to its independent team page, with its own plan', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.entity_override_chain': { data: [{ level: 0, entity_type: 'team', entity_id: TEAM_ID, name: 'Hawks' }] },
      'rpc.resolve_entity_features': resolverByType({
        team: [
          featureRow(TEAM_ID, Feature.SPRAY_CHARTS, {
            enabled: true,
            tier: 'starter',
            source: 'tier',
            source_entity_type: 'team',
            source_entity_id: TEAM_ID,
            source_name: 'Hawks',
          }),
        ],
      }),
      'feature_overrides.select': { data: [] },
      'rpc.entity_plans': plansByType({
        team: [
          planRow(TEAM_ID, {
            tier: 'starter',
            status: 'active',
            source_entity_type: 'team',
            source_entity_id: TEAM_ID,
            source_name: 'Hawks',
          }),
        ],
      }),
      'subscriptions.select': {
        data: [{ entity_type: 'team', team_id: TEAM_ID, league_id: null, organization_id: null, tier: 'starter', status: 'active' }],
      },
    });

    const result = await loadEntityFeatures(db, ACTOR, { entityType: 'team', entityId: TEAM_ID });

    expect(result.ok && result.data.entity.adminHref).toBe(`/admin/independent-teams/${TEAM_ID}`);
    expect(result.ok && result.data.plan).toEqual({ tier: 'starter', status: 'active', sourceLabel: 'own plan' });
  });

  it('should show a Free organization with no plan record as having no plan', async () => {
    const { db } = planDb({
      'user_profiles.select': profiles(),
      'rpc.entity_override_chain': { data: [{ level: 0, entity_type: 'organization', entity_id: ORG_ID, name: 'Metro Baseball' }] },
      'rpc.resolve_entity_features': resolverByType({ organization: [featureRow(ORG_ID, Feature.SPRAY_CHARTS)] }),
      'feature_overrides.select': { data: [] },
      'rpc.entity_plans': plansByType({ organization: [planRow(ORG_ID)] }),
      'subscriptions.select': { data: [] },
    });

    const result = await loadEntityFeatures(db, ACTOR, { entityType: 'organization', entityId: ORG_ID });

    expect(result.ok && result.data.entity.adminHref).toBe(`/admin/organizations/${ORG_ID}`);
    expect(result.ok && result.data.plan).toEqual({ tier: 'free', status: null, sourceLabel: 'no plan' });
  });

  it('should answer not_found for an entity that does not exist', async () => {
    const { db } = planDb({ 'user_profiles.select': profiles(), 'rpc.entity_override_chain': { data: [] } });

    const result = await loadEntityFeatures(db, ACTOR, { entityType: 'league', entityId: LEAGUE_ID });

    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should refuse an entity type it does not know', async () => {
    const { db } = planDb({ 'user_profiles.select': profiles() });

    const result = await loadEntityFeatures(db, ACTOR, { entityType: 'coach', entityId: USER_ID });

    expect(result).toMatchObject({ ok: false, code: 'invalid' });
  });
});
