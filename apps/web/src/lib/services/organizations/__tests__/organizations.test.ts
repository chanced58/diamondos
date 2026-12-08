import { createOrganizationLeague, loadOrganizationOverview, updateOrganization } from '../organizations';
import type { FakeCall, FakeResult } from '../../__tests__/fake-db';
import { ACTOR, LEAGUE_ID, ORG_ID, orgDb, orgSeat } from './helpers';

/** organization_staff reads: the actor's own seat (by user_id), else the admin list. */
function staff(seat: FakeResult, admins: FakeResult = { data: [] }) {
  return (call: FakeCall): FakeResult => (call.filters.user_id ? seat : admins);
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('loadOrganizationOverview', () => {
  it('answers not_found to someone who is not an org admin', async () => {
    const { db, calls } = orgDb({ 'organization_staff.select': staff({ data: null }) });

    const result = await loadOrganizationOverview(db, ACTOR, { organizationId: ORG_ID });

    expect(result).toEqual({ ok: false, code: 'not_found', error: 'Organization not found.' });
    expect(calls[0].filters).toEqual({ organization_id: ORG_ID, user_id: ACTOR, is_active: true });
    expect(calls.some((c) => c.table === 'leagues')).toBe(false);
  });

  it('lists the leagues with their active teams and the admins', async () => {
    const { db } = orgDb({
      'organization_staff.select': staff(orgSeat, {
        data: [
          { id: 's2', user_id: 'u2', joined_at: '2026-01-02' },
          { id: 's1', user_id: ACTOR, joined_at: '2026-01-01' },
        ],
      }),
      'organizations.select': { data: { id: ORG_ID, name: 'Valley Baseball', slug: 'valley-baseball', logo_url: null, state_code: 'CA', auto_created: false } },
      'leagues.select': {
        data: [
          { id: LEAGUE_ID, name: 'Adult A', slug: 'adult-a', league_type: 'adult', current_season: '2026', setup_completed_at: '2026-01-01', schedules_games: true },
          { id: 'l2', name: 'Adult B', slug: 'adult-b', league_type: null, current_season: null, setup_completed_at: null, schedules_games: false },
        ],
      },
      'league_members.select': { data: [{ league_id: LEAGUE_ID, team_id: 't1' }, { league_id: LEAGUE_ID, team_id: 't2' }, { league_id: LEAGUE_ID, team_id: null }] },
      'user_profiles.select': {
        data: [
          { id: ACTOR, first_name: 'Cy', last_name: 'Young', email: 'cy@example.com' },
          { id: 'u2', first_name: null, last_name: null, email: 'ann@example.com' },
        ],
      },
    });

    expect(await loadOrganizationOverview(db, ACTOR, { organizationId: ORG_ID })).toEqual({
      ok: true,
      data: {
        organization: { id: ORG_ID, name: 'Valley Baseball', slug: 'valley-baseball', logoUrl: null, stateCode: 'CA', autoCreated: false },
        leagues: [
          { id: LEAGUE_ID, name: 'Adult A', slug: 'adult-a', leagueType: 'adult', currentSeason: '2026', setupCompleted: true, schedulesGames: true, teamCount: 2 },
          { id: 'l2', name: 'Adult B', slug: 'adult-b', leagueType: null, currentSeason: null, setupCompleted: false, schedulesGames: false, teamCount: 0 },
        ],
        admins: [
          { staffId: 's2', userId: 'u2', name: 'ann@example.com', email: 'ann@example.com', isSelf: false },
          { staffId: 's1', userId: ACTOR, name: 'Cy Young', email: 'cy@example.com', isSelf: true },
        ],
      },
    });
  });
});

describe('updateOrganization', () => {
  it('writes only the name, state and logo', async () => {
    const { db, updatedIn } = orgDb({ 'organization_staff.select': staff(orgSeat) });

    const result = await updateOrganization(db, ACTOR, {
      organizationId: ORG_ID,
      name: 'Valley Ball',
      stateCode: 'nv',
      logoUrl: 'https://cdn.example.com/logo.png',
      slug: 'hijack',
      created_by: 'someone',
    });

    expect(result).toEqual({ ok: true, data: { organizationId: ORG_ID } });
    expect(updatedIn('organizations')).toEqual([
      { payload: { name: 'Valley Ball', state_code: 'NV', logo_url: 'https://cdn.example.com/logo.png' }, filters: { id: ORG_ID } },
    ]);
  });

  it('refuses someone who is not an org admin', async () => {
    const { db, updatedIn } = orgDb({ 'organization_staff.select': staff({ data: null }) });
    expect(await updateOrganization(db, ACTOR, { organizationId: ORG_ID, name: 'Valley Ball' })).toMatchObject({ code: 'not_found' });
    expect(updatedIn('organizations')).toEqual([]);
  });
});

describe('createOrganizationLeague', () => {
  const base = {
    'organization_staff.select': staff(orgSeat),
    'organizations.select': { data: { state_code: 'CA' } },
    'leagues.insert': { data: { id: LEAGUE_ID } },
  };

  it('creates a league that does not schedule games unless asked, and inserts no league_staff row', async () => {
    const { db, insertedInto } = orgDb({ ...base, 'league_channels.insert': { data: null } });

    const result = await createOrganizationLeague(db, ACTOR, { organizationId: ORG_ID, name: 'Adult A' });

    expect(result).toEqual({ ok: true, data: { leagueId: LEAGUE_ID } });
    expect(insertedInto('leagues')[0]).toEqual({ name: 'Adult A', organization_id: ORG_ID, schedules_games: false, state_code: 'CA', created_by: ACTOR });
    expect(insertedInto('league_staff')).toEqual([]);
    expect(insertedInto('league_channels')).toEqual([
      {
        league_id: LEAGUE_ID,
        channel_type: 'announcement',
        name: 'League Announcements',
        description: 'Official league-wide announcements',
        created_by: ACTOR,
      },
    ]);
  });

  it('creates a league that schedules games when asked', async () => {
    const { db, insertedInto } = orgDb({ ...base, 'league_channels.insert': { data: null } });

    await createOrganizationLeague(db, ACTOR, { organizationId: ORG_ID, name: 'Adult A', schedulesGames: true });

    expect(insertedInto('leagues')[0]).toMatchObject({ schedules_games: true });
  });

  it('removes the league when its announcement channel cannot be created', async () => {
    const { db, deletedFrom } = orgDb({ ...base, 'league_channels.insert': { error: { message: 'boom' } } });

    const result = await createOrganizationLeague(db, ACTOR, { organizationId: ORG_ID, name: 'Adult A' });

    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(deletedFrom('leagues')).toEqual([LEAGUE_ID]);
  });

  it('refuses someone who is not an org admin', async () => {
    const { db, insertedInto } = orgDb({ ...base, 'organization_staff.select': staff({ data: null }) });
    expect(await createOrganizationLeague(db, ACTOR, { organizationId: ORG_ID, name: 'Adult A' })).toMatchObject({ code: 'not_found' });
    expect(insertedInto('leagues')).toEqual([]);
  });
});
