import {
  createPlayingField,
  deactivatePlayingField,
  fieldOwnerForLeague,
  listPlayingFields,
  loadUsableField,
  updatePlayingField,
} from '../playing-fields';
import { fakeDb, type FakeResult } from '../../__tests__/fake-db';

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const FIELD = '33333333-3333-4333-8333-333333333333';

const staff = (role: string | null): FakeResult => ({
  data: role ? { role, leagues: { id: LEAGUE, name: 'Valley League' } } : null,
});

const fieldRow = (overrides: Record<string, unknown> = {}) => ({
  id: FIELD,
  organization_id: null,
  league_id: LEAGUE,
  name: 'Field 2',
  park_name: 'Riverside Park',
  address: '1 River Rd',
  latitude: 43.6,
  longitude: -116.2,
  place_id: 'place-1',
  time_zone: 'America/Boise',
  notes: null,
  is_active: true,
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('fieldOwnerForLeague', () => {
  it('should be the organization for an organization league', async () => {
    const { db } = fakeDb({ 'leagues.select': { data: { organization_id: ORG } } });
    expect(await fieldOwnerForLeague(db, LEAGUE)).toEqual({ organization_id: ORG });
  });

  it('should be the league itself when it has no organization', async () => {
    const { db } = fakeDb({ 'leagues.select': { data: { organization_id: null } } });
    expect(await fieldOwnerForLeague(db, LEAGUE)).toEqual({ league_id: LEAGUE });
  });

  it('should be null for an unknown league', async () => {
    const { db } = fakeDb({ 'leagues.select': { data: null } });
    expect(await fieldOwnerForLeague(db, LEAGUE)).toBeNull();
  });
});

describe('loadUsableField', () => {
  it('should read an active field of the league owner', async () => {
    const { db, calls } = fakeDb({
      'leagues.select': { data: { organization_id: ORG } },
      'playing_fields.select': { data: fieldRow({ organization_id: ORG, league_id: null }) },
    });
    const field = await loadUsableField(db, LEAGUE, FIELD);
    expect(field).toMatchObject({
      id: FIELD,
      displayName: 'Riverside Park – Field 2',
      sharedWithOrganization: true,
    });
    const read = calls.find((c) => c.table === 'playing_fields');
    expect(read?.filters).toMatchObject({ id: FIELD, organization_id: ORG, is_active: true });
  });
});

describe('listPlayingFields', () => {
  it('should let a manager list the fields', async () => {
    const { db } = fakeDb({
      'league_staff.select': staff('league_manager'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: [fieldRow()] },
    });
    const result = await listPlayingFields(db, 'u1', { leagueId: LEAGUE });
    expect(result).toEqual({
      ok: true,
      data: {
        sharedWithOrganization: false,
        fields: [
          expect.objectContaining({
            id: FIELD,
            displayName: 'Riverside Park – Field 2',
            timeZone: 'America/Boise',
          }),
        ],
      },
    });
  });

  it('should hide inactive fields unless asked', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: [] },
    });
    await listPlayingFields(db, 'u1', { leagueId: LEAGUE });
    expect(calls.find((c) => c.table === 'playing_fields')?.filters).toMatchObject({
      league_id: LEAGUE,
      is_active: true,
    });
  });
});

describe('createPlayingField', () => {
  const baseInput = { leagueId: LEAGUE, name: 'Field 2' };

  it('should refuse a manager', async () => {
    const { db } = fakeDb({ 'league_staff.select': staff('league_manager') });
    const result = await createPlayingField(db, 'u1', {
      ...baseInput,
      browserTimeZone: 'America/Denver',
    });
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('should own the field by the organization for an organization league', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: ORG } },
      'playing_fields.insert': { data: { id: FIELD } },
    });
    const result = await createPlayingField(db, 'u1', {
      ...baseInput,
      browserTimeZone: 'America/Denver',
    });
    expect(result).toEqual({ ok: true, data: { fieldId: FIELD } });
    const payload = calls.find((c) => c.op === 'insert')?.payload;
    expect(payload).toMatchObject({ organization_id: ORG, name: 'Field 2', created_by: 'u1' });
    expect(payload).not.toHaveProperty('league_id');
  });

  it('should own the field by the league when it has no organization', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.insert': { data: { id: FIELD } },
    });
    await createPlayingField(db, 'u1', { ...baseInput, browserTimeZone: 'America/Denver' });
    expect(calls.find((c) => c.op === 'insert')?.payload).toMatchObject({ league_id: LEAGUE });
  });

  it('should derive the zone from coordinates over the browser zone', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.insert': { data: { id: FIELD } },
    });
    await createPlayingField(db, 'u1', {
      ...baseInput,
      latitude: 43.6,
      longitude: -116.2,
      browserTimeZone: 'America/New_York',
    });
    expect(calls.find((c) => c.op === 'insert')?.payload).toMatchObject({
      time_zone: 'America/Boise',
    });
  });

  it('should fall back to the browser zone without coordinates', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.insert': { data: { id: FIELD } },
    });
    await createPlayingField(db, 'u1', { ...baseInput, browserTimeZone: 'America/Denver' });
    expect(calls.find((c) => c.op === 'insert')?.payload).toMatchObject({
      time_zone: 'America/Denver',
    });
  });

  it('should be invalid with no coordinates and no browser zone', async () => {
    const { db } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
    });
    expect(await createPlayingField(db, 'u1', baseInput)).toEqual({
      ok: false,
      code: 'invalid',
      error: 'Pick the address from the list or set a time zone.',
    });
  });

  it('should answer conflict for a duplicate active name', async () => {
    const { db } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.insert': { error: { code: '23505', message: 'duplicate' } },
    });
    expect(
      await createPlayingField(db, 'u1', { ...baseInput, browserTimeZone: 'America/Denver' }),
    ).toEqual({
      ok: false,
      code: 'conflict',
      error: 'A field with that name already exists.',
    });
  });
});

type RpcResult = { data?: unknown; error?: unknown };

/** A league admin's field edit: the field read, then one database function call. */
function fieldFixture(rpcResult: RpcResult, overrides: Record<string, FakeResult> = {}) {
  const fake = fakeDb({
    'league_staff.select': staff('league_admin'),
    'leagues.select': { data: { organization_id: null } },
    'playing_fields.select': { data: fieldRow() },
    ...overrides,
  });
  const rpc = jest.fn().mockResolvedValue({ data: null, error: null, ...rpcResult });
  Object.assign(fake.db, { rpc });
  return { ...fake, rpc };
}

/** The arguments of the one call to `name`; the service writes and reads no game itself. */
function sentCall(
  rpc: jest.Mock,
  calls: { table: string; op: string }[],
  name: string,
): Record<string, unknown> {
  expect(rpc).toHaveBeenCalledTimes(1);
  const [called, args] = rpc.mock.calls[0] as [string, Record<string, unknown>];
  expect(called).toBe(name);
  expect(calls.some((c) => c.op !== 'select')).toBe(false);
  expect(calls.some((c) => c.table === 'league_games' || c.table === 'games')).toBe(false);
  return args;
}

const refusal = (hint: string): RpcResult => ({ error: { code: 'P0001', hint, message: hint } });

describe('deactivatePlayingField', () => {
  const input = { leagueId: LEAGUE, fieldId: FIELD };

  it('should refuse while future scheduled games are on the field, with their count', async () => {
    const two = fieldFixture({ data: { deactivated: false, scheduled_games: 2 } });
    expect(await deactivatePlayingField(two.db, 'u1', input)).toEqual({
      ok: false,
      code: 'conflict',
      error: 'This field has 2 scheduled games. Move or cancel them first.',
    });
    expect(sentCall(two.rpc, two.calls, 'deactivate_playing_field')).toEqual({ p_field_id: FIELD });

    const one = fieldFixture({ data: { deactivated: false, scheduled_games: 1 } });
    expect(await deactivatePlayingField(one.db, 'u1', input)).toEqual({
      ok: false,
      code: 'conflict',
      error: 'This field has 1 scheduled game. Move or cancel them first.',
    });
  });

  it('should deactivate a field with no scheduled games in one call', async () => {
    const { db, calls, rpc } = fieldFixture({ data: { deactivated: true, scheduled_games: 0 } });
    expect(await deactivatePlayingField(db, 'u1', input)).toEqual({
      ok: true,
      data: { fieldId: FIELD },
    });
    expect(sentCall(rpc, calls, 'deactivate_playing_field')).toEqual({ p_field_id: FIELD });
  });

  it('should be not_found for a field the league cannot use, or one deleted meanwhile', async () => {
    const unusable = fieldFixture({}, { 'playing_fields.select': { data: null } });
    expect(await deactivatePlayingField(unusable.db, 'u1', input)).toEqual({
      ok: false,
      code: 'not_found',
      error: 'Field not found.',
    });
    expect(unusable.rpc).not.toHaveBeenCalled();

    const deleted = fieldFixture(refusal('field_not_found'));
    expect(await deactivatePlayingField(deleted.db, 'u1', input)).toEqual({
      ok: false,
      code: 'not_found',
      error: 'Field not found.',
    });
  });

  it('should fail with the field logged on an unexpected database error', async () => {
    const { db } = fieldFixture({ error: { code: 'XX000', message: 'boom' } });
    const logged = jest.spyOn(console, 'error');
    expect(await deactivatePlayingField(db, 'u1', input)).toMatchObject({
      ok: false,
      code: 'failed',
    });
    expect(String(logged.mock.calls[0][0])).toContain(`field=${FIELD}`);
  });
});

describe('updatePlayingField', () => {
  const OVERLAP = 'Changing the time zone would make games overlap.';

  it('should send a rename alone; the database rewrites the venue on scheduled games', async () => {
    const { db, calls, rpc } = fieldFixture({ data: { games_rewritten: 1 } });
    const result = await updatePlayingField(db, 'u1', {
      leagueId: LEAGUE,
      fieldId: FIELD,
      name: 'Field 3',
    });
    expect(result).toEqual({ ok: true, data: { fieldId: FIELD } });
    expect(sentCall(rpc, calls, 'update_playing_field')).toEqual({
      p_field_id: FIELD,
      p_changes: { name: 'Field 3' },
    });
  });

  it("should send the zone of the new coordinates, which moves the field's games", async () => {
    const { db, calls, rpc } = fieldFixture({ data: { games_rewritten: 1 } });
    // Eastern coordinates: New York.
    const result = await updatePlayingField(db, 'u1', {
      leagueId: LEAGUE,
      fieldId: FIELD,
      latitude: 40.7,
      longitude: -74.0,
    });
    expect(result).toEqual({ ok: true, data: { fieldId: FIELD } });
    expect(sentCall(rpc, calls, 'update_playing_field')).toEqual({
      p_field_id: FIELD,
      p_changes: { latitude: 40.7, longitude: -74.0, time_zone: 'America/New_York' },
    });
  });

  it('should answer conflict when a zone change would overlap games', async () => {
    for (const refused of [
      { error: { code: '23P01', message: 'conflicting key' } },
      refusal('field_zone_change_overlap'),
    ]) {
      const { db } = fieldFixture(refused);
      expect(
        await updatePlayingField(db, 'u1', {
          leagueId: LEAGUE,
          fieldId: FIELD,
          latitude: 40.7,
          longitude: -74.0,
        }),
      ).toEqual({ ok: false, code: 'conflict', error: OVERLAP });
    }
  });

  it('should answer conflict for a name another active field has', async () => {
    const { db } = fieldFixture({ error: { code: '23505', message: 'duplicate' } });
    expect(
      await updatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD, name: 'Field 1' }),
    ).toEqual({ ok: false, code: 'conflict', error: 'A field with that name already exists.' });
  });

  it('should write only the columns the request supplies', async () => {
    const { db, calls, rpc } = fieldFixture({ data: { games_rewritten: 0 } });
    await updatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD, notes: 'Gate B' });
    expect(sentCall(rpc, calls, 'update_playing_field').p_changes).toEqual({ notes: 'Gate B' });
  });

  it('should not call the database when nothing is supplied', async () => {
    const { db, rpc } = fieldFixture({});
    expect(await updatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD })).toEqual({
      ok: true,
      data: { fieldId: FIELD },
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("should keep the field's zone when a retyped address has no coordinates", async () => {
    const { db, calls, rpc } = fieldFixture({ data: { games_rewritten: 1 } });
    const result = await updatePlayingField(db, 'u1', {
      leagueId: LEAGUE,
      fieldId: FIELD,
      address: '9 Elm St',
      latitude: null,
      longitude: null,
      placeId: null,
      browserTimeZone: 'America/New_York',
    });
    expect(result).toEqual({ ok: true, data: { fieldId: FIELD } });
    expect(sentCall(rpc, calls, 'update_playing_field').p_changes).toEqual({
      address: '9 Elm St',
      latitude: null,
      longitude: null,
      place_id: null,
      time_zone: 'America/Boise',
    });
  });

  it('should be not_found for a field the league cannot use, or one deleted meanwhile', async () => {
    const unusable = fieldFixture({}, { 'playing_fields.select': { data: null } });
    expect(
      await updatePlayingField(unusable.db, 'u1', { leagueId: LEAGUE, fieldId: FIELD, name: 'X' }),
    ).toMatchObject({
      ok: false,
      code: 'not_found',
    });
    expect(unusable.rpc).not.toHaveBeenCalled();

    const deleted = fieldFixture(refusal('field_not_found'));
    expect(
      await updatePlayingField(deleted.db, 'u1', { leagueId: LEAGUE, fieldId: FIELD, name: 'X' }),
    ).toEqual({ ok: false, code: 'not_found', error: 'Field not found.' });
  });

  it('should fail with the field logged on an unexpected database error', async () => {
    const { db } = fieldFixture({ error: { code: 'XX000', message: 'boom' } });
    const logged = jest.spyOn(console, 'error');
    expect(
      await updatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD, name: 'Field 3' }),
    ).toMatchObject({ ok: false, code: 'failed' });
    expect(String(logged.mock.calls[0][0])).toContain(`field=${FIELD}`);
  });
});

describe('a field write that lost to a concurrent one', () => {
  it.each(['40001', '40P01'])('should answer a retryable conflict for %s', async (code) => {
    const CONCURRENT = 'Someone else changed this at the same time. Try again.';
    const deactivated = fieldFixture({ error: { code, message: 'lost' } });
    expect(
      await deactivatePlayingField(deactivated.db, 'u1', { leagueId: LEAGUE, fieldId: FIELD }),
    ).toEqual({ ok: false, code: 'conflict', error: CONCURRENT });

    const updated = fieldFixture({ error: { code, message: 'lost' } });
    expect(
      await updatePlayingField(updated.db, 'u1', {
        leagueId: LEAGUE,
        fieldId: FIELD,
        latitude: 40.7,
        longitude: -74.0,
      }),
    ).toEqual({ ok: false, code: 'conflict', error: CONCURRENT });
  });
});
