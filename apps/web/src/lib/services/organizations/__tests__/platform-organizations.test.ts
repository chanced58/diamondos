import { attachLeague, createOrganization, detachLeague, listOrganizations } from '../platform-organizations';
import type { FakeCall, FakeResult } from '../../__tests__/fake-db';
import { ACTOR, LEAGUE_ID, ORG_ID, orgDb } from './helpers';

const NEW_ORG = { data: { id: ORG_ID, slug: 'valley-baseball' } };

/** user_profiles reads: the actor's platform-admin flag by id, an admin's account by email. */
function profiles(options: { isPlatformAdmin?: boolean; existingUserId?: string | null } = {}) {
  const { isPlatformAdmin = true, existingUserId = null } = options;
  return (call: FakeCall): FakeResult => {
    if (call.filters.id === ACTOR) return { data: { is_platform_admin: isPlatformAdmin } };
    if (call.filters.email) return { data: existingUserId ? { id: existingUserId } : null };
    return {};
  };
}

const createInput = { name: 'Valley Baseball', stateCode: 'ca', adminEmail: 'Pat@Example.com', adminFirstName: 'Pat' };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('createOrganization', () => {
  it('refuses a non-platform-admin', async () => {
    const { db, insertedInto } = orgDb({ 'user_profiles.select': profiles({ isPlatformAdmin: false }) });

    const result = await createOrganization(db, ACTOR, createInput);

    expect(result).toMatchObject({ ok: false, code: 'forbidden', error: 'Platform admin access required.' });
    expect(insertedInto('organizations')).toEqual([]);
  });

  it('creates the organization and seats an existing account without inviting', async () => {
    const { db, insertedInto, inviteUserByEmail } = orgDb({
      'user_profiles.select': profiles({ existingUserId: 'pat-1' }),
      'organizations.insert': NEW_ORG,
      'organization_staff.insert': { data: { id: 'staff-1' } },
    });

    const result = await createOrganization(db, ACTOR, createInput);

    expect(result).toEqual({ ok: true, data: { organizationId: ORG_ID, slug: 'valley-baseball' } });
    expect(insertedInto('organizations')).toEqual([{ name: 'Valley Baseball', state_code: 'CA', created_by: ACTOR }]);
    expect(insertedInto('organization_staff')).toEqual([{ organization_id: ORG_ID, user_id: 'pat-1', is_active: true }]);
    expect(inviteUserByEmail).not.toHaveBeenCalled();
  });

  it('invites a new admin and seats them', async () => {
    const { db, insertedInto, inviteUserByEmail, calls } = orgDb(
      {
        'user_profiles.select': profiles(),
        'organizations.insert': NEW_ORG,
        'organization_staff.insert': { data: { id: 'staff-1' } },
      },
      { userId: 'new-1' },
    );

    const result = await createOrganization(db, ACTOR, createInput);

    expect(result).toMatchObject({ ok: true });
    expect(inviteUserByEmail).toHaveBeenCalledWith('pat@example.com', expect.objectContaining({ redirectTo: expect.stringMatching(/\/auth\/callback$/) }));
    expect(calls.find((c) => c.table === 'user_profiles' && c.op === 'upsert')?.payload).toEqual({
      id: 'new-1',
      email: 'pat@example.com',
      first_name: 'Pat',
      last_name: null,
    });
    expect(insertedInto('organization_staff')).toEqual([{ organization_id: ORG_ID, user_id: 'new-1', is_active: true }]);
  });

  it('deletes the organization when the invitation fails', async () => {
    const { db, insertedInto, deletedFrom } = orgDb(
      { 'user_profiles.select': profiles(), 'organizations.insert': NEW_ORG },
      { error: { message: 'smtp down' } },
    );

    const result = await createOrganization(db, ACTOR, createInput);

    expect(result).toMatchObject({ ok: false, code: 'failed' });
    expect(deletedFrom('organizations')).toEqual([ORG_ID]);
    expect(insertedInto('organization_staff')).toEqual([]);
  });

  it('deletes the organization when the admin seat cannot be written', async () => {
    const { db, deletedFrom } = orgDb({
      'user_profiles.select': profiles({ existingUserId: 'pat-1' }),
      'organizations.insert': NEW_ORG,
      'organization_staff.insert': { error: { message: 'boom' } },
    });

    expect(await createOrganization(db, ACTOR, createInput)).toMatchObject({ ok: false, code: 'failed' });
    expect(deletedFrom('organizations')).toEqual([ORG_ID]);
  });

  it('rejects a bad email', async () => {
    const { db } = orgDb({ 'user_profiles.select': profiles() });
    expect(await createOrganization(db, ACTOR, { ...createInput, adminEmail: 'nope' })).toMatchObject({ code: 'invalid' });
  });
});

describe('listOrganizations', () => {
  it('counts each organization’s leagues and active admins', async () => {
    const { db, calls } = orgDb({
      'user_profiles.select': profiles(),
      'organizations.select': {
        data: [
          { id: 'o1', name: 'Alpha', slug: 'alpha' },
          { id: 'o2', name: 'Beta', slug: 'beta' },
        ],
      },
      'leagues.select': { data: [{ organization_id: 'o1' }, { organization_id: 'o1' }, { organization_id: 'o2' }] },
      'organization_staff.select': { data: [{ organization_id: 'o2' }, { organization_id: 'o2' }] },
    });

    expect(await listOrganizations(db, ACTOR)).toEqual({
      ok: true,
      data: [
        { id: 'o1', name: 'Alpha', slug: 'alpha', leagueCount: 2, adminCount: 0 },
        { id: 'o2', name: 'Beta', slug: 'beta', leagueCount: 1, adminCount: 2 },
      ],
    });
    expect(calls.find((c) => c.table === 'organization_staff')?.filters).toEqual({ is_active: true });
  });

  it('refuses a non-platform-admin', async () => {
    const { db } = orgDb({ 'user_profiles.select': profiles({ isPlatformAdmin: false }) });
    expect(await listOrganizations(db, ACTOR)).toMatchObject({ ok: false, code: 'forbidden' });
  });
});

describe('attachLeague', () => {
  const input = { organizationId: ORG_ID, leagueId: LEAGUE_ID };

  it('moves the league into the organization', async () => {
    const { db, updatedIn } = orgDb({
      'user_profiles.select': profiles(),
      'organizations.select': { data: { id: ORG_ID } },
      'leagues.select': { data: { id: LEAGUE_ID, organization_id: null } },
      'leagues.update': { data: [{ id: LEAGUE_ID }] },
    });

    expect(await attachLeague(db, ACTOR, input)).toEqual({ ok: true, data: { leagueId: LEAGUE_ID } });
    expect(updatedIn('leagues')).toEqual([{ payload: { organization_id: ORG_ID }, filters: { id: LEAGUE_ID, 'organization_id is': null } }]);
  });

  it('answers conflict when the league does not schedule its own games', async () => {
    const { db } = orgDb({
      'user_profiles.select': profiles(),
      'organizations.select': { data: { id: ORG_ID } },
      'leagues.select': { data: { id: LEAGUE_ID, organization_id: null } },
      'leagues.update': {
        error: { code: 'P0001', hint: 'organization_league_requires_scheduled_games', message: 'A league in an organization schedules its own games with real teams.' },
      },
    });

    expect(await attachLeague(db, ACTOR, input)).toEqual({
      ok: false,
      code: 'conflict',
      error: 'This league has to schedule its own games with real teams before it can join an organization.',
    });
  });

  it('answers conflict when the league is already in another organization', async () => {
    const { db, updatedIn } = orgDb({
      'user_profiles.select': profiles(),
      'organizations.select': { data: { id: ORG_ID } },
      'leagues.select': { data: { id: LEAGUE_ID, organization_id: 'other-org' } },
    });

    expect(await attachLeague(db, ACTOR, input)).toEqual({ ok: false, code: 'conflict', error: 'This league is already in an organization.' });
    expect(updatedIn('leagues')).toEqual([]);
  });

  it('answers not_found for an unknown league or organization', async () => {
    const noLeague = orgDb({
      'user_profiles.select': profiles(),
      'organizations.select': { data: { id: ORG_ID } },
      'leagues.select': { data: null },
    });
    expect(await attachLeague(noLeague.db, ACTOR, input)).toMatchObject({ code: 'not_found' });

    const noOrg = orgDb({ 'user_profiles.select': profiles(), 'organizations.select': { data: null } });
    expect(await attachLeague(noOrg.db, ACTOR, input)).toMatchObject({ code: 'not_found' });
  });
});

describe('detachLeague', () => {
  it('takes the league out of its organization', async () => {
    const { db, updatedIn } = orgDb({
      'user_profiles.select': profiles(),
      'leagues.select': { data: { id: LEAGUE_ID, organization_id: ORG_ID } },
      'leagues.update': { data: [{ id: LEAGUE_ID }] },
    });

    expect(await detachLeague(db, ACTOR, { leagueId: LEAGUE_ID })).toEqual({ ok: true, data: { leagueId: LEAGUE_ID } });
    expect(updatedIn('leagues')).toEqual([{ payload: { organization_id: null }, filters: { id: LEAGUE_ID, organization_id: ORG_ID } }]);
  });

  it('answers conflict when the league moved to another organization since it was read', async () => {
    const { db } = orgDb({
      'user_profiles.select': profiles(),
      'leagues.select': { data: { id: LEAGUE_ID, organization_id: ORG_ID } },
      'leagues.update': { data: [] },
    });

    expect(await detachLeague(db, ACTOR, { leagueId: LEAGUE_ID })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'This league changed. Refresh and try again.',
    });
  });

  it('answers conflict when detaching would leave the league without an admin', async () => {
    const { db } = orgDb({
      'user_profiles.select': profiles(),
      'leagues.select': { data: { id: LEAGUE_ID, organization_id: ORG_ID } },
      'leagues.update': { error: { code: 'P0001', hint: 'last_league_admin', message: 'A league must keep at least one league admin.' } },
    });

    const result = await detachLeague(db, ACTOR, { leagueId: LEAGUE_ID });

    expect(result).toEqual({ ok: false, code: 'conflict', error: 'Give the league its own league admin before removing it from the organization.' });
  });

  it('answers conflict when the league has scheduled games on the organization fields', async () => {
    const { db } = orgDb({
      'user_profiles.select': profiles(),
      'leagues.select': { data: { id: LEAGUE_ID, organization_id: ORG_ID } },
      'leagues.update': { error: { code: 'P0001', hint: 'league_has_games_on_organization_fields', message: 'games on fields' } },
    });

    const result = await detachLeague(db, ACTOR, { leagueId: LEAGUE_ID });

    expect(result).toEqual({
      ok: false,
      code: 'conflict',
      error: "This league has scheduled games on the organization's fields. Move or cancel them first.",
    });
  });

  it('refuses a non-platform-admin', async () => {
    const { db } = orgDb({ 'user_profiles.select': profiles({ isPlatformAdmin: false }) });
    expect(await detachLeague(db, ACTOR, { leagueId: LEAGUE_ID })).toMatchObject({ ok: false, code: 'forbidden' });
  });
});
