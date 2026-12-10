import { Feature } from '@baseball/shared';
import { searchCustomers } from '../customer-search';
import {
  ACTOR,
  COACH_ID,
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

function hit(entityType: string, entityId: string, name: string, subtitle: string | null, total = 5) {
  return { entity_type: entityType, entity_id: entityId, name, subtitle, total_count: total };
}

describe('searchCustomers', () => {
  it('should answer forbidden for a non-platform-admin without searching', async () => {
    const { db, rpcCalls } = planDb(NOT_ADMIN);

    const result = await searchCustomers(db, ACTOR, { query: 'hawks' });

    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpcCalls('admin_search_entities')).toEqual([]);
  });

  it('should pass the query to the search unchanged, wildcards and filter characters included', async () => {
    const { db, rpcCalls } = planDb({ 'user_profiles.select': profiles(), 'rpc.admin_search_entities': { data: [] } });

    const result = await searchCustomers(db, ACTOR, { query: '50%,x)' });

    expect(result).toEqual({ ok: true, data: { rows: [], total: 0, page: 0, pageSize: 25 } });
    expect(rpcCalls('admin_search_entities')).toEqual([
      { p_query: '50%,x)', p_types: ['player', 'coach', 'team', 'league', 'organization'], p_limit: 25, p_offset: 0 },
    ]);
  });

  it('should ask for the requested page and types, and read a page past the end with no matches as none', async () => {
    const { db, rpcCalls } = planDb({ 'user_profiles.select': profiles(), 'rpc.admin_search_entities': { data: [] } });

    const result = await searchCustomers(db, ACTOR, { query: 'hawks', types: ['team'], page: 3 });

    expect(result).toEqual({ ok: true, data: { rows: [], total: 0, page: 3, pageSize: 25 } });
    expect(rpcCalls('admin_search_entities')[0]).toMatchObject({ p_types: ['team'], p_offset: 75 });
  });

  it('should keep the count of all matches on a page past the end', async () => {
    const { db, rpcCalls } = planDb({
      'user_profiles.select': profiles(),
      'rpc.admin_search_entities': [{ data: [] }, { data: [hit('team', TEAM_ID, 'Hawks', null, 30)] }],
    });

    const result = await searchCustomers(db, ACTOR, { query: 'hawks', types: ['team'], page: 3 });

    expect(result).toEqual({ ok: true, data: { rows: [], total: 30, page: 3, pageSize: 25 } });
    expect(rpcCalls('admin_search_entities')[1]).toMatchObject({ p_types: ['team'], p_limit: 1, p_offset: 0 });
  });

  it('should refuse a query under two characters', async () => {
    const { db, rpcCalls } = planDb({ 'user_profiles.select': profiles() });

    const result = await searchCustomers(db, ACTOR, { query: ' a ' });

    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpcCalls('admin_search_entities')).toEqual([]);
  });

  it('should describe each kind of match with its plan, Player Pro, coached teams, overrides and link', async () => {
    const { db, rpcCalls } = planDb({
      'user_profiles.select': profiles(),
      'rpc.admin_search_entities': {
        data: [
          hit('coach', COACH_ID, 'Dana Lee', 'Coach of 2 teams'),
          hit('player', USER_ID, 'Jamie Ortiz', '@jortiz'),
          hit('league', LEAGUE_ID, 'Metro Youth League', 'Metro Baseball'),
          hit('organization', ORG_ID, 'Metro Baseball', null),
          hit('team', TEAM_ID, 'Riverside Hawks 14U', 'Metro Youth League'),
        ],
      },
      'team_members.select': {
        data: [
          { user_id: COACH_ID, team_id: TEAM_3, teams: { name: 'Hawks 14U' } },
          { user_id: COACH_ID, team_id: TEAM_2, teams: { name: 'Hawks 12U' } },
          { user_id: COACH_ID, team_id: TEAM_2, teams: { name: 'Hawks 12U' } },
        ],
      },
      'rpc.resolve_entity_features': resolverByType({
        team: [
          featureRow(TEAM_ID, Feature.SPRAY_CHARTS, {
            enabled: true,
            tier: 'pro',
            source: 'tier',
            source_entity_type: 'team',
            source_entity_id: TEAM_ID,
            source_name: 'Riverside Hawks 14U',
          }),
          featureRow(TEAM_2, Feature.SPRAY_CHARTS, { tier: 'free' }),
          featureRow(TEAM_3, Feature.SPRAY_CHARTS, { enabled: true, tier: 'pro', source: 'tier', source_entity_type: 'league', source_entity_id: LEAGUE_ID }),
        ],
        league: [
          featureRow(LEAGUE_ID, Feature.SPRAY_CHARTS, {
            enabled: true,
            tier: 'starter',
            source: 'tier',
            source_entity_type: 'organization',
            source_entity_id: ORG_ID,
            source_name: 'Metro Baseball',
          }),
        ],
        organization: [
          featureRow(ORG_ID, Feature.SPRAY_CHARTS, {
            enabled: true,
            tier: 'starter',
            source: 'tier',
            source_entity_type: 'organization',
            source_entity_id: ORG_ID,
            source_name: 'Metro Baseball',
          }),
        ],
      }),
      'subscriptions.select': {
        data: [
          { entity_type: 'team', team_id: TEAM_ID, league_id: null, organization_id: null, tier: 'pro', status: 'active' },
          { entity_type: 'organization', team_id: null, league_id: null, organization_id: ORG_ID, tier: 'starter', status: 'active' },
        ],
      },
      'feature_overrides.select': {
        data: [
          { entity_type: 'team', entity_id: TEAM_ID },
          { entity_type: 'team', entity_id: TEAM_ID },
          { entity_type: 'organization', entity_id: ORG_ID },
          { entity_type: 'player', entity_id: USER_ID },
        ],
      },
      'rpc.player_pro_status': {
        data: [{ user_id: USER_ID, is_pro: true, source: 'roster', source_name: 'Riverside Hawks 14U', grace_until: null }],
      },
    });

    const result = await searchCustomers(db, ACTOR, { query: 'metro' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.total).toBe(5);
    const [coach, player, league, organization, team] = result.data.rows;
    expect(coach).toEqual({
      entityType: 'coach',
      entityId: COACH_ID,
      name: 'Dana Lee',
      subtitle: 'Coach of 2 teams',
      plan: null,
      playerPro: null,
      coachTeams: [
        { teamId: TEAM_2, name: 'Hawks 12U', tier: 'free' },
        { teamId: TEAM_3, name: 'Hawks 14U', tier: 'pro' },
      ],
      overrideCount: 0,
      href: `/admin/features/team/${TEAM_2}`,
    });
    expect(player).toEqual({
      entityType: 'player',
      entityId: USER_ID,
      name: 'Jamie Ortiz',
      subtitle: '@jortiz',
      plan: null,
      playerPro: { isPro: true, source: 'roster', sourceName: 'Riverside Hawks 14U', graceUntil: null },
      overrideCount: 1,
      href: `/admin/features/player/${USER_ID}`,
    });
    expect(league).toMatchObject({
      plan: { tier: 'starter', status: 'active', sourceLabel: 'from organization Metro Baseball' },
      overrideCount: 0,
      href: `/admin/features/league/${LEAGUE_ID}`,
    });
    expect(organization).toMatchObject({ plan: { tier: 'starter', status: 'active', sourceLabel: 'own plan' }, overrideCount: 1 });
    expect(team).toMatchObject({
      plan: { tier: 'pro', status: 'active', sourceLabel: 'own plan' },
      playerPro: null,
      overrideCount: 2,
      href: `/admin/features/team/${TEAM_ID}`,
    });
    // The page's teams and the coaches' teams resolve together.
    const teamCalls = (rpcCalls('resolve_entity_features') as Array<{ p_entity_type: string; p_entity_ids: string[] }>).filter(
      (call) => call.p_entity_type === 'team',
    );
    expect(teamCalls).toHaveLength(1);
    expect([...teamCalls[0].p_entity_ids].sort()).toEqual([TEAM_ID, TEAM_2, TEAM_3].sort());
  });

  it('should answer failed when the search fails', async () => {
    const { db } = planDb({ 'user_profiles.select': profiles(), 'rpc.admin_search_entities': { error: { message: 'boom' } } });

    const result = await searchCustomers(db, ACTOR, { query: 'hawks' });

    expect(result).toMatchObject({ ok: false, code: 'failed' });
  });
});
