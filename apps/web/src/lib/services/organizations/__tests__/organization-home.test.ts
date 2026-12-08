import { listOrganizationHomeLeagues, setOrganizationLeagueHidden } from '../organization-home';
import type { FakeCall, FakeResult } from '../../__tests__/fake-db';
import { ACTOR, LEAGUE_ID, ORG_ID, orgDb, orgSeat, platformAdmin } from './helpers';

const OTHER_LEAGUE = '44444444-4444-4444-8444-444444444444';
const OTHER_ORG = '55555555-5555-4555-8555-555555555555';

/** organizations reads: auto_created for the given organization. */
const realOrganization: FakeResult = { data: { auto_created: false } };
const automaticOrganization: FakeResult = { data: { auto_created: true } };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('setOrganizationLeagueHidden', () => {
  it('should hide a league of the organization, recording who hid it', async () => {
    const fake = orgDb({
      'organization_staff.select': orgSeat,
      'organizations.select': realOrganization,
      'leagues.select': { data: { id: LEAGUE_ID } },
    });
    const result = await setOrganizationLeagueHidden(fake.db, ACTOR, { organizationId: ORG_ID, leagueId: LEAGUE_ID, hidden: true });
    expect(result).toEqual({ ok: true, data: { leagueId: LEAGUE_ID, hidden: true } });
    const leagueRead = fake.calls.find((call) => call.table === 'leagues');
    expect(leagueRead?.filters).toEqual({ id: LEAGUE_ID, organization_id: ORG_ID });
    const upsert = fake.calls.find((call) => call.table === 'organization_home_hidden_leagues' && call.op === 'upsert');
    expect(upsert?.payload).toEqual({ league_id: LEAGUE_ID, organization_id: ORG_ID, hidden_by: ACTOR });
  });

  it('should show a league again by deleting its row in this organization', async () => {
    const fake = orgDb({
      'organization_staff.select': orgSeat,
      'organizations.select': realOrganization,
      'leagues.select': { data: { id: LEAGUE_ID } },
    });
    const result = await setOrganizationLeagueHidden(fake.db, ACTOR, { organizationId: ORG_ID, leagueId: LEAGUE_ID, hidden: false });
    expect(result).toEqual({ ok: true, data: { leagueId: LEAGUE_ID, hidden: false } });
    const deleted = fake.calls.find((call) => call.table === 'organization_home_hidden_leagues' && call.op === 'delete');
    expect(deleted?.filters).toEqual({ league_id: LEAGUE_ID, organization_id: ORG_ID });
  });

  it('should refuse a league outside the organization', async () => {
    const fake = orgDb({
      'organization_staff.select': orgSeat,
      'organizations.select': realOrganization,
      'leagues.select': { data: null },
    });
    const result = await setOrganizationLeagueHidden(fake.db, ACTOR, { organizationId: ORG_ID, leagueId: OTHER_LEAGUE, hidden: true });
    expect(result).toEqual({ ok: false, code: 'not_found', error: 'League not found.' });
    expect(fake.calls.some((call) => call.table === 'organization_home_hidden_leagues')).toBe(false);
  });

  it('should refuse an automatic organization', async () => {
    const fake = orgDb({ 'organization_staff.select': orgSeat, 'organizations.select': automaticOrganization });
    const result = await setOrganizationLeagueHidden(fake.db, ACTOR, { organizationId: ORG_ID, leagueId: LEAGUE_ID, hidden: true });
    expect(result).toEqual({ ok: false, code: 'conflict', error: 'A home page needs an organization with two or more leagues.' });
  });

  it('should let a platform admin with no seat hide a league', async () => {
    const fake = orgDb({
      'organization_staff.select': { data: null },
      'user_profiles.select': platformAdmin,
      'organizations.select': (call: FakeCall) =>
        call.filters.id && Object.keys(call.filters).length === 1
          ? { data: { id: ORG_ID, name: 'Valley', slug: 'valley', auto_created: false } }
          : realOrganization,
      'leagues.select': { data: { id: LEAGUE_ID } },
    });
    const result = await setOrganizationLeagueHidden(fake.db, 'platform-admin', { organizationId: ORG_ID, leagueId: LEAGUE_ID, hidden: true });
    expect(result).toEqual({ ok: true, data: { leagueId: LEAGUE_ID, hidden: true } });
  });

  it('should answer not found to someone with no seat who is not a platform admin', async () => {
    const fake = orgDb({ 'organization_staff.select': { data: null }, 'user_profiles.select': { data: { is_platform_admin: false } } });
    const result = await setOrganizationLeagueHidden(fake.db, 'stranger', { organizationId: ORG_ID, leagueId: LEAGUE_ID, hidden: true });
    expect(result).toEqual({ ok: false, code: 'not_found', error: 'Organization not found.' });
  });

  it('should refuse a malformed league id', async () => {
    const fake = orgDb({});
    expect(await setOrganizationLeagueHidden(fake.db, ACTOR, { organizationId: ORG_ID, leagueId: 'x', hidden: true })).toMatchObject({
      ok: false,
      code: 'invalid',
    });
  });
});

describe('listOrganizationHomeLeagues', () => {
  it('should list the leagues by name with whether each is hidden here', async () => {
    const fake = orgDb({
      'organization_staff.select': orgSeat,
      'organizations.select': realOrganization,
      'leagues.select': {
        data: [
          { id: OTHER_LEAGUE, name: 'Adult B', slug: null, setup_completed_at: null },
          { id: LEAGUE_ID, name: 'Adult A', slug: 'adult-a', setup_completed_at: '2026-01-01' },
        ],
      },
      'organization_home_hidden_leagues.select': {
        data: [
          { league_id: LEAGUE_ID, organization_id: ORG_ID },
          { league_id: OTHER_LEAGUE, organization_id: OTHER_ORG },
        ],
      },
    });
    const result = await listOrganizationHomeLeagues(fake.db, ACTOR, { organizationId: ORG_ID });
    expect(result).toEqual({
      ok: true,
      data: {
        autoCreated: false,
        leagues: [
          { id: LEAGUE_ID, name: 'Adult A', slug: 'adult-a', setupCompleted: true, hiddenOnHome: true },
          { id: OTHER_LEAGUE, name: 'Adult B', slug: null, setupCompleted: false, hiddenOnHome: false },
        ],
      },
    });
  });

  it('should report an automatic organization', async () => {
    const fake = orgDb({
      'organization_staff.select': orgSeat,
      'organizations.select': automaticOrganization,
      'leagues.select': { data: [] },
      'organization_home_hidden_leagues.select': { data: [] },
    });
    expect(await listOrganizationHomeLeagues(fake.db, ACTOR, { organizationId: ORG_ID })).toEqual({
      ok: true,
      data: { autoCreated: true, leagues: [] },
    });
  });
});
