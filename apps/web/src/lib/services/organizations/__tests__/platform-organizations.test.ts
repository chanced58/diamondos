import { createOrganization, listOrganizations, moveLeague } from '../platform-organizations';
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

describe('moveLeague', () => {
  const input = { leagueId: LEAGUE_ID, organizationId: ORG_ID };
  const rpcError = (hint: string, code = 'P0001') => ({ code, hint, message: hint });

  it('refuses a non-platform-admin without calling the database function', async () => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles({ isPlatformAdmin: false }) });
    expect(await moveLeague(db, ACTOR, input)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('moves the league and returns the organization it landed in', async () => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles() });
    rpc.mockResolvedValue({ data: ORG_ID, error: null });

    expect(await moveLeague(db, ACTOR, input)).toEqual({ ok: true, data: { leagueId: LEAGUE_ID, organizationId: ORG_ID } });
    expect(rpc).toHaveBeenCalledWith('move_league_to_organization', { p_league_id: LEAGUE_ID, p_organization_id: ORG_ID });
  });

  it('passes a null organization to make the league its own', async () => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles() });
    rpc.mockResolvedValue({ data: 'new-org', error: null });

    expect(await moveLeague(db, ACTOR, { leagueId: LEAGUE_ID, organizationId: null })).toEqual({
      ok: true,
      data: { leagueId: LEAGUE_ID, organizationId: 'new-org' },
    });
    expect(rpc).toHaveBeenCalledWith('move_league_to_organization', { p_league_id: LEAGUE_ID, p_organization_id: null });
  });

  it.each([
    ['league_has_games_on_organization_fields', 'conflict', "This league has scheduled games on the organization's fields. Move or cancel them first."],
    ['last_league_admin', 'conflict', 'Give the league its own league admin before moving it.'],
    ['league_not_found', 'not_found', 'League not found.'],
    ['organization_not_found', 'not_found', 'Organization not found.'],
  ])('maps %s to %s', async (hint, code, error) => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles() });
    rpc.mockResolvedValue({ data: null, error: rpcError(hint) });
    expect(await moveLeague(db, ACTOR, input)).toEqual({ ok: false, code, error });
  });

  it.each(['40001', '40P01'])('answers conflict for concurrent write %s', async (code) => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles() });
    rpc.mockResolvedValue({ data: null, error: { code, message: 'deadlock' } });
    expect(await moveLeague(db, ACTOR, input)).toMatchObject({
      ok: false,
      code: 'conflict',
      error: 'Someone else changed this at the same time. Try again.',
    });
  });

  it('answers failed for anything else', async () => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles() });
    rpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'boom' } });
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await moveLeague(db, ACTOR, input)).toMatchObject({ ok: false, code: 'failed' });
    consoleError.mockRestore();
  });

  it('answers invalid for a malformed league id', async () => {
    const { db, rpc } = orgDb({ 'user_profiles.select': profiles() });
    expect(await moveLeague(db, ACTOR, { leagueId: 'x', organizationId: ORG_ID })).toMatchObject({ ok: false, code: 'invalid' });
    expect(rpc).not.toHaveBeenCalled();
  });
});
