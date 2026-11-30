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
const LG1 = '44444444-4444-4444-8444-444444444441';
const LG2 = '44444444-4444-4444-8444-444444444442';
const HOME_TEAM = '55555555-5555-4555-8555-555555555551';
const AWAY_TEAM = '55555555-5555-4555-8555-555555555552';
const H1 = '66666666-6666-4666-8666-666666666661';
const A1 = '66666666-6666-4666-8666-666666666662';
const H2 = '66666666-6666-4666-8666-666666666663';
const A2 = '66666666-6666-4666-8666-666666666664';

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

describe('deactivatePlayingField', () => {
  const setup = (games: unknown[]) =>
    fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      'league_games.select': { data: games },
    });

  it('should refuse while future scheduled games are on the field', async () => {
    const { db, calls } = setup([{ id: LG1 }, { id: LG2 }]);
    expect(await deactivatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'This field has 2 scheduled games. Move or cancel them first.',
    });
    expect(calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('should deactivate a field with no scheduled games', async () => {
    const { db, calls } = setup([]);
    expect(await deactivatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD })).toEqual({
      ok: true,
      data: { fieldId: FIELD },
    });
    const update = calls.find((c) => c.table === 'playing_fields' && c.op === 'update');
    expect(update?.payload).toEqual({ is_active: false });
    expect(update?.filters).toEqual({ id: FIELD });
  });
});

describe('updatePlayingField', () => {
  const scheduledGame = (
    id: string,
    home: string,
    away: string,
    scheduledAt: string,
    extra = {},
  ) => ({
    id,
    status: 'scheduled',
    scheduled_at: scheduledAt,
    ends_at: new Date(Date.parse(scheduledAt) + 2 * 3600_000).toISOString(),
    duration_minutes: 120,
    time_zone: 'America/Boise',
    home_team_id: HOME_TEAM,
    away_team_id: AWAY_TEAM,
    home_game_id: home,
    away_game_id: away,
    ...extra,
  });

  it('should rewrite the venue on scheduled games that have no plays', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      'playing_fields.update': {},
      'league_games.select': {
        data: [
          scheduledGame(LG1, H1, A1, '2027-04-10T16:00:00Z'),
          scheduledGame(LG2, H2, A2, '2027-04-17T16:00:00Z'),
        ],
      },
      // The second game has started: its home row has left 'scheduled'.
      'games.select': {
        data: [
          { id: H1, status: 'scheduled' },
          { id: A1, status: 'scheduled' },
          { id: H2, status: 'in_progress' },
          { id: A2, status: 'scheduled' },
        ],
      },
    });
    const result = await updatePlayingField(db, 'u1', {
      leagueId: LEAGUE,
      fieldId: FIELD,
      name: 'Field 3',
    });
    expect(result).toEqual({ ok: true, data: { fieldId: FIELD } });

    const fieldUpdate = calls.find((c) => c.table === 'playing_fields' && c.op === 'update');
    expect(fieldUpdate?.payload).toMatchObject({ name: 'Field 3' });
    const leagueGameUpdates = calls.filter((c) => c.table === 'league_games' && c.op === 'update');
    expect(leagueGameUpdates).toHaveLength(1);
    expect(leagueGameUpdates[0].payload).toEqual({ venue_name: 'Riverside Park – Field 3' });
    expect(leagueGameUpdates[0].filters).toEqual({ id: LG1 });
    const gamesUpdates = calls.filter((c) => c.table === 'games' && c.op === 'update');
    expect(gamesUpdates).toHaveLength(1);
    expect(gamesUpdates[0].payload).toEqual({
      venue_name: 'Riverside Park – Field 3',
      address: '1 River Rd',
      latitude: 43.6,
      longitude: -116.2,
      place_id: 'place-1',
    });
    expect(gamesUpdates[0].filters).toEqual({ id: [H1, A1] });
  });

  it('should keep 09:00 local when the time zone changes', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      'playing_fields.update': {},
      // 09:00 Boise (MDT, UTC-6) on Apr 10 2027.
      'league_games.select': { data: [scheduledGame(LG1, H1, A1, '2027-04-10T15:00:00Z')] },
      'games.select': { data: [] },
    });
    // Eastern coordinates: New York.
    const result = await updatePlayingField(db, 'u1', {
      leagueId: LEAGUE,
      fieldId: FIELD,
      latitude: 40.7,
      longitude: -74.0,
    });
    expect(result).toEqual({ ok: true, data: { fieldId: FIELD } });
    expect(
      calls.find((c) => c.table === 'playing_fields' && c.op === 'update')?.payload,
    ).toMatchObject({
      time_zone: 'America/New_York',
    });
    // 09:00 EDT (UTC-4) is 13:00 UTC.
    const lg = calls.find((c) => c.table === 'league_games' && c.op === 'update');
    expect(lg?.payload).toMatchObject({
      scheduled_at: '2027-04-10T13:00:00.000Z',
      time_zone: 'America/New_York',
    });
    const games = calls.find((c) => c.table === 'games' && c.op === 'update');
    expect(games?.payload).toMatchObject({
      scheduled_at: '2027-04-10T13:00:00.000Z',
      time_zone: 'America/New_York',
    });
  });

  it('should answer conflict without writing when a zone change would overlap games', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      // 09:00 Boise = 15:00Z; moving to New York puts it at 13:00Z, overlapping the 12:00-14:00Z game
      // on the same field (a completed one that does not move).
      'league_games.select': {
        data: [
          scheduledGame(LG1, H1, A1, '2027-04-10T15:00:00Z'),
          scheduledGame(LG2, H2, A2, '2027-04-10T12:00:00Z', { status: 'completed' }),
        ],
      },
      'games.select': { data: [] },
    });
    const result = await updatePlayingField(db, 'u1', {
      leagueId: LEAGUE,
      fieldId: FIELD,
      latitude: 40.7,
      longitude: -74.0,
    });
    expect(result).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Changing the time zone would make games overlap.',
    });
    expect(calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('should revert the field when a write still fails with an overlap', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      'playing_fields.update': {},
      'league_games.select': { data: [scheduledGame(LG1, H1, A1, '2027-04-10T15:00:00Z')] },
      'games.select': { data: [] },
      'league_games.update': [{ error: { code: '23P01', message: 'conflicting key' } }, {}],
    });
    const result = await updatePlayingField(db, 'u1', {
      leagueId: LEAGUE,
      fieldId: FIELD,
      latitude: 40.7,
      longitude: -74.0,
    });
    expect(result).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Changing the time zone would make games overlap.',
    });
    const fieldUpdates = calls.filter((c) => c.table === 'playing_fields' && c.op === 'update');
    expect(fieldUpdates).toHaveLength(2);
    expect(fieldUpdates[1].payload).toMatchObject({
      time_zone: 'America/Boise',
      latitude: 43.6,
      longitude: -116.2,
    });
  });

  it('should tell started games by their team rows, not by reading plays', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      'playing_fields.update': {},
      'league_games.select': {
        data: [
          scheduledGame(LG1, H1, A1, '2027-04-10T16:00:00Z'),
          scheduledGame(LG2, H2, A2, '2027-04-17T16:00:00Z'),
        ],
      },
      // The second game's away team finished its book; the league game is still scheduled.
      'games.select': {
        data: [
          { id: H1, status: 'scheduled' },
          { id: A1, status: 'scheduled' },
          { id: H2, status: 'scheduled' },
          { id: A2, status: 'completed' },
        ],
      },
    });
    await updatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD, name: 'Field 3' });
    expect(calls.some((c) => c.table === 'game_events')).toBe(false);
    const statusRead = calls.find((c) => c.table === 'games' && c.op === 'select');
    expect(statusRead?.filters).toEqual({ id: [H1, A1, H2, A2] });
    const leagueGameUpdates = calls.filter((c) => c.table === 'league_games' && c.op === 'update');
    expect(leagueGameUpdates.map((c) => c.filters)).toEqual([{ id: LG1 }]);
  });

  it('should read the team rows of a large field 200 ids at a time', async () => {
    const games = Array.from({ length: 150 }, (_, index) =>
      scheduledGame(
        `lg-${index}`,
        `h-${index}`,
        `a-${index}`,
        new Date(Date.parse('2027-04-10T16:00:00Z') + index * 86_400_000).toISOString(),
      ),
    );
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      'playing_fields.update': {},
      'league_games.select': { data: games },
      'games.select': (call) => ({
        data: (call.filters.id as string[]).map((id) => ({
          id,
          status: id === 'h-149' ? 'in_progress' : 'scheduled',
        })),
      }),
    });
    await updatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD, name: 'Field 3' });
    const reads = calls.filter((c) => c.table === 'games' && c.op === 'select');
    expect(reads.map((c) => (c.filters.id as string[]).length)).toEqual([200, 100]);
    const updated = calls.filter((c) => c.table === 'league_games' && c.op === 'update');
    expect(updated).toHaveLength(149);
    expect(updated.some((c) => c.filters.id === 'lg-149')).toBe(false);
  });

  it('should write only the columns the request supplies', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      'playing_fields.update': {},
      'league_games.select': { data: [] },
    });
    await updatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD, notes: 'Gate B' });
    const fieldUpdate = calls.find((c) => c.table === 'playing_fields' && c.op === 'update');
    expect(fieldUpdate?.payload).toEqual({ notes: 'Gate B' });
  });

  it('should leave a scheduled league game that has lost a team game', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      'playing_fields.update': {},
      'league_games.select': {
        data: [
          scheduledGame(LG1, H1, A1, '2027-04-10T16:00:00Z'),
          scheduledGame(LG2, H2, null as unknown as string, '2027-04-17T16:00:00Z'),
        ],
      },
      'games.select': (call) => ({
        data: (call.filters.id as string[]).map((id) => ({ id, status: 'scheduled' })),
      }),
    });
    await updatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD, name: 'Field 3' });
    const leagueGameUpdates = calls.filter((c) => c.table === 'league_games' && c.op === 'update');
    expect(leagueGameUpdates.map((c) => c.filters)).toEqual([{ id: LG1 }]);
  });

  it("should read every one of the field's games, past the row cap", async () => {
    const games = Array.from({ length: 1001 }, (_, index) =>
      scheduledGame(
        `lg-${String(index).padStart(4, '0')}`,
        `h-${index}`,
        `a-${index}`,
        new Date(Date.parse('2027-04-10T16:00:00Z') + index * 86_400_000).toISOString(),
      ),
    );
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      'playing_fields.update': {},
      'league_games.select': { data: games },
      'games.select': (call) => ({
        data: (call.filters.id as string[]).map((id) => ({ id, status: 'scheduled' })),
      }),
    });
    await updatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD, name: 'Field 3' });
    const updated = calls.filter((c) => c.table === 'league_games' && c.op === 'update');
    expect(updated).toHaveLength(1001);
    expect(updated.some((c) => c.filters.id === 'lg-1000')).toBe(true);
  });

  it("should read every one of the field's games when the server returns at most 400 rows a request", async () => {
    const games = Array.from({ length: 1001 }, (_, index) =>
      scheduledGame(
        `lg-${String(index).padStart(4, '0')}`,
        `h-${index}`,
        `a-${index}`,
        new Date(Date.parse('2027-04-10T16:00:00Z') + index * 86_400_000).toISOString(),
      ),
    );
    const { db, calls } = fakeDb(
      {
        'league_staff.select': staff('league_admin'),
        'leagues.select': { data: { organization_id: null } },
        'playing_fields.select': { data: fieldRow() },
        'playing_fields.update': {},
        'league_games.select': { data: games },
        'games.select': (call) => ({
          data: (call.filters.id as string[]).map((id) => ({ id, status: 'scheduled' })),
        }),
      },
      { rowCap: 400 },
    );
    await updatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD, name: 'Field 3' });
    const reads = calls.filter((c) => c.table === 'league_games' && c.op === 'select');
    expect(reads.map((c) => c.range?.[0])).toEqual([0, 400, 800, 1001]);
    const updated = calls.filter((c) => c.table === 'league_games' && c.op === 'update');
    expect(updated).toHaveLength(1001);
  });

  it('should undo moved games last-written first, so no undo lands in a slot still taken', async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      'playing_fields.update': {},
      // 09:00 and 11:00 Boise; New York moves them to 13:00Z and 15:00Z.
      'league_games.select': {
        data: [
          scheduledGame(LG1, H1, A1, '2027-04-10T15:00:00Z'),
          scheduledGame(LG2, H2, A2, '2027-04-10T17:00:00Z'),
        ],
      },
      'games.select': { data: [] },
      'games.update': [{}, { error: { code: 'XX000', message: 'boom' } }, {}],
    });
    const result = await updatePlayingField(db, 'u1', {
      leagueId: LEAGUE,
      fieldId: FIELD,
      latitude: 40.7,
      longitude: -74.0,
    });
    expect(result).toMatchObject({ ok: false, code: 'failed' });
    const leagueGameUpdates = calls.filter((c) => c.table === 'league_games' && c.op === 'update');
    expect(
      leagueGameUpdates.map((c) => [
        c.filters.id,
        (c.payload as { scheduled_at: string }).scheduled_at,
      ]),
    ).toEqual([
      [LG1, '2027-04-10T13:00:00.000Z'],
      [LG2, '2027-04-10T15:00:00.000Z'],
      [LG2, '2027-04-10T17:00:00Z'],
      [LG1, '2027-04-10T15:00:00Z'],
    ]);
  });

  it("should keep the field's zone when a retyped address has no coordinates", async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      'playing_fields.update': {},
      'league_games.select': { data: [scheduledGame(LG1, H1, A1, '2027-04-10T15:00:00Z')] },
      'games.select': { data: [] },
    });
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
    expect(
      calls.find((c) => c.table === 'playing_fields' && c.op === 'update')?.payload,
    ).toMatchObject({ address: '9 Elm St', latitude: null, time_zone: 'America/Boise' });
    const lg = calls.find((c) => c.table === 'league_games' && c.op === 'update');
    expect(lg?.payload).not.toHaveProperty('scheduled_at');
  });

  it("should read only the teams' games around the moved games' new times", async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow() },
      'playing_fields.update': {},
      // 09:00 Boise on Apr 10 and Apr 17; in New York they start 13:00Z.
      'league_games.select': {
        data: [
          scheduledGame(LG1, H1, A1, '2027-04-10T15:00:00Z'),
          scheduledGame(LG2, H2, A2, '2027-04-17T15:00:00Z'),
        ],
      },
      'games.select': { data: [] },
    });
    await updatePlayingField(db, 'u1', {
      leagueId: LEAGUE,
      fieldId: FIELD,
      latitude: 40.7,
      longitude: -74.0,
    });
    const teamRead = calls.find(
      (c) => c.table === 'league_games' && c.op === 'select' && c.filters.or !== undefined,
    );
    expect(teamRead?.filters).toMatchObject({
      'scheduled_at<': '2027-04-17T15:00:00.000Z',
      'ends_at>': '2027-04-10T13:00:00.000Z',
    });
  });

  it('should be not_found for a field the league cannot use', async () => {
    const { db } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: null },
    });
    expect(
      await updatePlayingField(db, 'u1', { leagueId: LEAGUE, fieldId: FIELD, name: 'X' }),
    ).toMatchObject({
      ok: false,
      code: 'not_found',
    });
  });
});
