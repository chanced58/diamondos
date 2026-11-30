import {
  cancelLeagueGame,
  createLeagueGame,
  listLeagueGameSeasons,
  listLeagueGames,
  updateLeagueGame,
} from '../league-games';
import { fakeDb, type FakeResult } from '../../__tests__/fake-db';

const mockRefreshLeagueGame = jest.fn();
jest.mock('@/lib/league-games/refresh', () => ({
  refreshLeagueGame: (...args: unknown[]) => mockRefreshLeagueGame(...args),
}));

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const HOME = '22222222-2222-4222-8222-222222222222';
const AWAY = '33333333-3333-4333-8333-333333333333';
const HOME_ROSTER = '44444444-4444-4444-8444-444444444444';
const AWAY_ROSTER = '55555555-5555-4555-8555-555555555555';
const LEAGUE_GAME = '66666666-6666-4666-8666-666666666666';
const HOME_GAME = '77777777-7777-4777-8777-777777777777';
const AWAY_GAME = '88888888-8888-4888-8888-888888888888';

const FIELD = '99999999-9999-4999-8999-999999999999';

const staff = (role: string | null): FakeResult => ({
  data: role ? { role, leagues: { id: LEAGUE, name: 'Valley League' } } : null,
});

const input = {
  leagueId: LEAGUE,
  homeTeamId: HOME,
  awayTeamId: AWAY,
  date: '2026-11-10',
  time: '19:00',
  timeZone: 'America/Boise',
};

const fieldRow = {
  id: FIELD,
  organization_id: null,
  league_id: LEAGUE,
  name: 'Field 1',
  park_name: 'Riverside Park',
  address: '1 River Rd, Boise, ID',
  latitude: 43.6,
  longitude: -116.2,
  place_id: 'place-1',
  time_zone: 'America/Chicago',
  notes: null,
  is_active: true,
};
const FIELD_NAME = 'Riverside Park – Field 1';

type RpcResult = { data?: unknown; error?: unknown };
const created: RpcResult = {
  data: [{ league_game_id: LEAGUE_GAME, home_game_id: HOME_GAME, away_game_id: AWAY_GAME }],
};

function withRpc(fake: ReturnType<typeof fakeDb>, result: RpcResult = created) {
  const rpc = jest.fn().mockResolvedValue({ data: null, error: null, ...result });
  Object.assign(fake.db, { rpc });
  return { ...fake, rpc };
}

function createFixture(
  overrides: Record<string, FakeResult | FakeResult[]> = {},
  rpcResult: RpcResult = created,
) {
  return withRpc(
    fakeDb({
      'league_staff.select': staff('league_admin'),
      'leagues.select': { data: { current_season: 'Spring 2027', organization_id: null } },
      'league_members.select': { data: [{ team_id: HOME }, { team_id: AWAY }] },
      'opponent_teams.select': {
        data: [
          { id: HOME_ROSTER, linked_team_id: HOME },
          { id: AWAY_ROSTER, linked_team_id: AWAY },
        ],
      },
      'seasons.select': { data: { id: 'season-1' } },
      'playing_fields.select': { data: fieldRow },
      ...overrides,
    }),
    rpcResult,
  );
}

/** The one element createLeagueGame sent to create_league_games. */
function sentGame(rpc: jest.Mock): Record<string, unknown> {
  expect(rpc).toHaveBeenCalledTimes(1);
  const [name, args] = rpc.mock.calls[0] as [string, { p_games: Record<string, unknown>[] }];
  expect(name).toBe('create_league_games');
  expect(args.p_games).toHaveLength(1);
  return args.p_games[0];
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

const FINAL_CONFLICT = { kind: 'final_score', side: 'away', homeLog: 1, awayLog: 2 };

describe('createLeagueGame', () => {
  it("should create the matchup in one call, each team pointing at the other's roster record", async () => {
    const { db, calls, rpc } = createFixture();
    expect(await createLeagueGame(db, 'u1', input)).toEqual({
      ok: true,
      data: { leagueGameId: LEAGUE_GAME, homeGameId: HOME_GAME, awayGameId: AWAY_GAME },
    });

    expect(rpc).toHaveBeenCalledWith('create_league_games', {
      p_league_id: LEAGUE,
      p_season: 'Spring 2027',
      p_actor: 'u1',
      p_games: [
        {
          home_team_id: HOME,
          away_team_id: AWAY,
          scheduled_at: '2026-11-11T02:00:00.000Z',
          time_zone: 'America/Boise',
          duration_minutes: 120,
          field_id: null,
          venue_name: null,
          address: null,
          latitude: null,
          longitude: null,
          place_id: null,
          home_season_id: 'season-1',
          away_season_id: 'season-1',
          home_opponent_team_id: AWAY_ROSTER,
          away_opponent_team_id: HOME_ROSTER,
        },
      ],
    });
    // The database function writes every row; the service writes none itself.
    expect(calls.some((c) => c.op !== 'select' && c.table !== 'seasons')).toBe(false);
  });

  it('should store the start time in the given time zone with a typed venue', async () => {
    const { db, rpc } = createFixture();
    await createLeagueGame(db, 'u1', {
      ...input,
      venueName: 'Memorial Park',
      durationMinutes: 150,
    });
    // 19:00 in Boise (MST, UTC-7) on Nov 10 is 02:00 UTC the next day.
    expect(sentGame(rpc)).toMatchObject({
      scheduled_at: '2026-11-11T02:00:00.000Z',
      time_zone: 'America/Boise',
      venue_name: 'Memorial Park',
      duration_minutes: 150,
      field_id: null,
      address: null,
    });
  });

  it("should use the field's zone, name and address and ignore a client time zone", async () => {
    const { db, calls, rpc } = createFixture();
    const result = await createLeagueGame(db, 'u1', {
      ...input,
      timeZone: 'America/New_York',
      fieldId: FIELD,
    });
    expect(result).toMatchObject({ ok: true });
    // 19:00 in Chicago (CST, UTC-6) on Nov 10 is 01:00 UTC the next day.
    expect(sentGame(rpc)).toMatchObject({
      scheduled_at: '2026-11-11T01:00:00.000Z',
      time_zone: 'America/Chicago',
      field_id: FIELD,
      venue_name: FIELD_NAME,
      address: '1 River Rd, Boise, ID',
      latitude: 43.6,
      longitude: -116.2,
      place_id: 'place-1',
    });
    expect(calls.find((c) => c.table === 'playing_fields')?.filters).toMatchObject({
      id: FIELD,
      league_id: LEAGUE,
      is_active: true,
    });
  });

  it('should refuse a field the league cannot use', async () => {
    const { db, rpc } = createFixture({ 'playing_fields.select': { data: null } });
    const withoutZone = { ...input, timeZone: undefined };
    expect(await createLeagueGame(db, 'u1', { ...withoutZone, fieldId: FIELD })).toEqual({
      ok: false,
      code: 'not_found',
      error: 'Field not found.',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should schedule into the season given instead of the current one', async () => {
    const { db, calls, rpc } = createFixture({
      'leagues.select': { data: { current_season: 'Fall 2026', organization_id: null } },
    });
    expect(await createLeagueGame(db, 'u1', { ...input, season: 'Spring 2027' })).toMatchObject({
      ok: true,
    });
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_season: 'Spring 2027' });
    const seasonLookups = calls.filter((c) => c.table === 'seasons' && c.op === 'select');
    expect(seasonLookups.map((c) => c.filters.name)).toEqual(['Spring 2027', 'Spring 2027']);
  });

  it('should name the field when it is already booked at that time', async () => {
    const { db } = createFixture({}, { error: { code: '23P01', message: 'conflicting key' } });
    expect(await createLeagueGame(db, 'u1', { ...input, fieldId: FIELD })).toEqual({
      ok: false,
      code: 'conflict',
      error: `${FIELD_NAME} already has a game at that time.`,
    });
  });

  it('should refuse when one of the teams already has a game at that time', async () => {
    const { db } = createFixture(
      {},
      { error: { code: 'P0001', hint: 'team_double_booked', details: '0', message: 'x' } },
    );
    expect(await createLeagueGame(db, 'u1', input)).toEqual({
      ok: false,
      code: 'conflict',
      error: 'One of these teams already has a game at that time.',
    });
  });

  it('should refuse a field turned off before the games were written', async () => {
    const { db } = createFixture(
      {},
      { error: { code: 'P0001', hint: 'field_not_active', message: 'x' } },
    );
    expect(await createLeagueGame(db, 'u1', { ...input, fieldId: FIELD })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'That field is no longer active.',
    });
  });

  it("should refuse when the field's zone changed after it was read", async () => {
    const { db } = createFixture(
      {},
      { error: { code: 'P0001', hint: 'field_changed', message: 'x' } },
    );
    expect(await createLeagueGame(db, 'u1', { ...input, fieldId: FIELD })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'This field changed. Reload and try again.',
    });
  });

  it.each(['40001', '40P01'])('should answer a retryable conflict for %s', async (code) => {
    const { db } = createFixture({}, { error: { code, message: 'lost' } });
    expect(await createLeagueGame(db, 'u1', input)).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Someone else changed this at the same time. Try again.',
    });
  });

  it('should create the team season when it is missing', async () => {
    const { db, calls, rpc } = createFixture({
      'seasons.select': { data: null },
      'seasons.insert': { data: { id: 'new-season' } },
    });
    expect((await createLeagueGame(db, 'u1', input)).ok).toBe(true);
    const seasonInserts = calls.filter((c) => c.table === 'seasons' && c.op === 'insert');
    expect(seasonInserts).toHaveLength(2);
    expect(seasonInserts[0].payload).toEqual({
      team_id: HOME,
      name: 'Spring 2027',
      start_date: '2027-03-01',
      end_date: '2027-05-31',
      is_active: false,
    });
    expect(sentGame(rpc)).toMatchObject({
      home_season_id: 'new-season',
      away_season_id: 'new-season',
    });
  });

  it('should refuse a team that is not an active member, naming it', async () => {
    const { db, calls, rpc } = createFixture({
      'league_members.select': { data: [{ team_id: HOME }] },
      'teams.select': { data: [{ id: AWAY, name: 'Bears' }] },
    });
    expect(await createLeagueGame(db, 'u1', input)).toEqual({
      ok: false,
      code: 'invalid',
      error: 'Bears is no longer an active team in the league.',
    });
    expect(calls.find((c) => c.table === 'teams')?.filters).toEqual({ id: [AWAY] });
    expect(calls.some((c) => c.op === 'insert')).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should ask for the current season when the league has none', async () => {
    const { db, rpc } = createFixture({
      'leagues.select': { data: { current_season: null, organization_id: null } },
    });
    expect(await createLeagueGame(db, 'u1', input)).toEqual({
      ok: false,
      code: 'invalid',
      error: "Set the league's current season first.",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should fail without creating a roster record when a team has none', async () => {
    const { db, calls, rpc } = createFixture({
      'opponent_teams.select': { data: [{ id: HOME_ROSTER, linked_team_id: HOME }] },
    });
    expect(await createLeagueGame(db, 'u1', input)).toMatchObject({ ok: false, code: 'failed' });
    expect(calls.some((c) => c.table === 'opponent_teams' && c.op === 'insert')).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should refuse a league manager', async () => {
    const { db, rpc } = createFixture({ 'league_staff.select': staff('league_manager') });
    expect(await createLeagueGame(db, 'u1', input)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should fail with the league and teams logged when the database function fails', async () => {
    const { db, calls } = createFixture({}, { error: { code: 'XX000', message: 'boom' } });
    const logged = jest.spyOn(console, 'error');
    expect(await createLeagueGame(db, 'u1', input)).toEqual({
      ok: false,
      code: 'failed',
      error: 'Something went wrong. Please try again.',
    });
    expect(String(logged.mock.calls[0][0])).toContain(`league=${LEAGUE} home=${HOME} away=${AWAY}`);
    expect(calls.some((c) => c.op === 'delete')).toBe(false);
  });
});

const existing = (status: string, extra: Record<string, unknown> = {}): FakeResult => ({
  data: {
    id: LEAGUE_GAME,
    league_id: LEAGUE,
    status,
    scheduled_at: '2026-11-11T02:00:00.000Z',
    time_zone: 'America/Boise',
    duration_minutes: 120,
    field_id: null,
    venue_name: null,
    home_team_id: HOME,
    away_team_id: AWAY,
    home_game_id: HOME_GAME,
    away_game_id: AWAY_GAME,
    ...extra,
  },
});

/** The game's load (then its status, when the database says it can no longer be edited). */
function updateFixture(
  row: FakeResult,
  overrides: Record<string, FakeResult | FakeResult[]> = {},
  rpcResult: RpcResult = {},
) {
  return withRpc(
    fakeDb({
      'league_staff.select': staff('league_admin'),
      'league_games.select': [row],
      'leagues.select': { data: { organization_id: null } },
      'playing_fields.select': { data: fieldRow },
      ...overrides,
    }),
    rpcResult,
  );
}

/** The one update_league_game call's changes; the service writes no table itself. */
function sentEdit(
  rpc: jest.Mock,
  calls: { op: string }[],
): { p_changes: Record<string, unknown>; p_game_changes: Record<string, unknown> } {
  expect(rpc).toHaveBeenCalledTimes(1);
  const [name, args] = rpc.mock.calls[0] as [string, Record<string, unknown>];
  expect(name).toBe('update_league_game');
  expect(args.p_league_game_id).toBe(LEAGUE_GAME);
  expect(calls.some((c) => c.op !== 'select')).toBe(false);
  return args as { p_changes: Record<string, unknown>; p_game_changes: Record<string, unknown> };
}

const refusal = (hint: string): RpcResult => ({ error: { code: 'P0001', hint, message: hint } });

describe('updateLeagueGame', () => {
  it('should apply the new time and venue to the league game and both team games in one call', async () => {
    const { db, calls, rpc } = updateFixture(existing('scheduled'));
    expect(
      await updateLeagueGame(db, 'u1', {
        leagueGameId: LEAGUE_GAME,
        time: '18:00',
        venueName: 'Field 2',
      }),
    ).toEqual({
      ok: true,
      data: { leagueGameId: LEAGUE_GAME },
    });
    const expected = {
      scheduled_at: '2026-11-11T01:00:00.000Z',
      time_zone: 'America/Boise',
      venue_name: 'Field 2',
    };
    expect(sentEdit(rpc, calls)).toEqual({
      p_league_game_id: LEAGUE_GAME,
      p_changes: expected,
      p_game_changes: expected,
    });
    // The database checks the teams under their locks; no separate overlap read.
    expect(calls.filter((c) => c.table === 'league_games')).toHaveLength(1);
  });

  it('should refuse to edit a completed league game', async () => {
    const { db, calls, rpc } = updateFixture(existing('completed'));
    expect(
      await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, venueName: 'Field 2' }),
    ).toEqual({ ok: false, code: 'conflict', error: 'A completed game cannot be edited.' });
    expect(calls.some((c) => c.op === 'update')).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should clear the field and venue on the league game and both team games', async () => {
    const { db, calls, rpc } = updateFixture(
      existing('scheduled', {
        field_id: FIELD,
        venue_name: FIELD_NAME,
        time_zone: 'America/Chicago',
      }),
    );
    expect(
      await updateLeagueGame(db, 'u1', {
        leagueGameId: LEAGUE_GAME,
        fieldId: null,
        venueName: null,
      }),
    ).toMatchObject({ ok: true });
    const sent = sentEdit(rpc, calls);
    expect(sent.p_changes).toEqual({ field_id: null, venue_name: null });
    expect(sent.p_game_changes).toEqual({
      venue_name: null,
      address: null,
      latitude: null,
      longitude: null,
      place_id: null,
    });
  });

  it('should keep a typed venue when only an empty field is cleared', async () => {
    const { db, calls, rpc } = updateFixture(
      existing('scheduled', { venue_name: 'Memorial Park' }),
    );
    expect(await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, fieldId: null })).toEqual(
      { ok: true, data: { leagueGameId: LEAGUE_GAME } },
    );
    expect(calls.some((c) => c.op === 'update')).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should clear a typed venue when asked with venueName null', async () => {
    const { db, calls, rpc } = updateFixture(
      existing('scheduled', { venue_name: 'Memorial Park' }),
    );
    expect(
      await updateLeagueGame(db, 'u1', {
        leagueGameId: LEAGUE_GAME,
        fieldId: null,
        venueName: null,
      }),
    ).toMatchObject({ ok: true });
    const sent = sentEdit(rpc, calls);
    expect(sent.p_changes).toEqual({ venue_name: null });
    expect(sent.p_game_changes).toEqual({ venue_name: null });
  });

  it('should clear the field and its venue when only the field is cleared', async () => {
    const { db, calls, rpc } = updateFixture(
      existing('scheduled', { field_id: FIELD, venue_name: FIELD_NAME }),
    );
    expect(
      await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, fieldId: null }),
    ).toMatchObject({ ok: true });
    expect(sentEdit(rpc, calls).p_changes).toEqual({ field_id: null, venue_name: null });
  });

  it("should move a game onto a field in the field's zone, keeping its local clock time", async () => {
    const { db, calls, rpc } = updateFixture(
      existing('scheduled', { venue_name: 'Memorial Park' }),
    );
    expect(
      await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, fieldId: FIELD }),
    ).toMatchObject({
      ok: true,
    });
    // 19:00 Boise stays 19:00, now in Chicago (UTC-6): 01:00 UTC.
    const when = { scheduled_at: '2026-11-11T01:00:00.000Z', time_zone: 'America/Chicago' };
    const sent = sentEdit(rpc, calls);
    expect(sent.p_changes).toEqual({ ...when, field_id: FIELD, venue_name: FIELD_NAME });
    expect(sent.p_game_changes).toEqual({
      ...when,
      venue_name: FIELD_NAME,
      address: '1 River Rd, Boise, ID',
      latitude: 43.6,
      longitude: -116.2,
      place_id: 'place-1',
    });
  });

  it("should always send the field's zone with a field, even when the game is already in it", async () => {
    // The database refuses a booking whose zone is not the field's; the stored one may be stale.
    const { db, calls, rpc } = updateFixture(
      existing('scheduled', { venue_name: 'Memorial Park', time_zone: 'America/Chicago' }),
    );
    expect(
      await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, fieldId: FIELD }),
    ).toMatchObject({ ok: true });
    const sent = sentEdit(rpc, calls);
    expect(sent.p_changes).toEqual({
      time_zone: 'America/Chicago',
      field_id: FIELD,
      venue_name: FIELD_NAME,
    });
    // The start is unchanged: the clock time and zone are the same.
    expect(sent.p_changes).not.toHaveProperty('scheduled_at');
    expect(sent.p_game_changes).toMatchObject({ time_zone: 'America/Chicago' });
  });

  it('should refuse a field the league cannot use', async () => {
    const { db, calls, rpc } = updateFixture(existing('scheduled'), {
      'playing_fields.select': { data: null },
    });
    expect(
      await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, fieldId: FIELD }),
    ).toMatchObject({
      ok: false,
      code: 'not_found',
    });
    expect(calls.some((c) => c.op === 'update')).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should refuse a move that overlaps another game of one of the teams', async () => {
    const { db } = updateFixture(existing('scheduled'), {}, refusal('team_double_booked'));
    expect(await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, time: '20:00' })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'One of these teams already has a game at that time.',
    });
  });

  it('should send a new length alone, which the team rows do not carry', async () => {
    const { db, calls, rpc } = updateFixture(existing('scheduled'));
    expect(
      await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, durationMinutes: 150 }),
    ).toMatchObject({ ok: true });
    expect(sentEdit(rpc, calls)).toMatchObject({
      p_changes: { duration_minutes: 150 },
      p_game_changes: {},
    });
  });

  it('should name the field when the new time clashes with another game on it', async () => {
    const { db } = updateFixture(
      existing('scheduled', {
        field_id: FIELD,
        venue_name: FIELD_NAME,
        time_zone: 'America/Chicago',
      }),
      {},
      { error: { code: '23P01', message: 'conflicting key' } },
    );
    expect(await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, time: '18:00' })).toEqual({
      ok: false,
      code: 'conflict',
      error: `${FIELD_NAME} already has a game at that time.`,
    });
  });

  it('should name the new field when the game moves onto a booked slot', async () => {
    const { db } = updateFixture(
      existing('scheduled'),
      {},
      { error: { code: '23P01', message: 'conflicting key' } },
    );
    expect(await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, fieldId: FIELD })).toEqual(
      { ok: false, code: 'conflict', error: `${FIELD_NAME} already has a game at that time.` },
    );
  });

  it('should refuse a field turned off or taken from the league meanwhile', async () => {
    const off = updateFixture(existing('scheduled'), {}, refusal('field_not_active'));
    expect(
      await updateLeagueGame(off.db, 'u1', { leagueGameId: LEAGUE_GAME, fieldId: FIELD }),
    ).toEqual({ ok: false, code: 'conflict', error: 'That field is no longer active.' });

    const taken = updateFixture(existing('scheduled'), {}, refusal('field_not_usable_by_league'));
    expect(
      await updateLeagueGame(taken.db, 'u1', { leagueGameId: LEAGUE_GAME, fieldId: FIELD }),
    ).toEqual({ ok: false, code: 'not_found', error: 'Field not found.' });
  });

  it('should answer as for a finished or cancelled game when it stopped being editable meanwhile', async () => {
    const cancelled = updateFixture(
      existing('scheduled'),
      { 'league_games.select': [existing('scheduled'), { data: { status: 'cancelled' } }] },
      refusal('league_game_not_editable'),
    );
    expect(
      await updateLeagueGame(cancelled.db, 'u1', { leagueGameId: LEAGUE_GAME, time: '18:00' }),
    ).toEqual({ ok: false, code: 'conflict', error: 'A cancelled game cannot be edited.' });

    const completed = updateFixture(
      existing('scheduled'),
      { 'league_games.select': [existing('scheduled'), { data: { status: 'completed' } }] },
      refusal('league_game_not_editable'),
    );
    expect(
      await updateLeagueGame(completed.db, 'u1', { leagueGameId: LEAGUE_GAME, time: '18:00' }),
    ).toEqual({ ok: false, code: 'conflict', error: 'A completed game cannot be edited.' });
  });

  it('should answer not_found when the game was deleted meanwhile', async () => {
    const { db } = updateFixture(existing('scheduled'), {}, refusal('league_game_not_found'));
    expect(await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, time: '18:00' })).toEqual({
      ok: false,
      code: 'not_found',
      error: 'Game not found.',
    });
  });

  it('should not call the database for an edit that changes nothing', async () => {
    const { db, rpc } = updateFixture(existing('scheduled'));
    expect(await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME })).toEqual({
      ok: true,
      data: { leagueGameId: LEAGUE_GAME },
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should not call the database for an untouched save of the edit form', async () => {
    // The form sends the date, time and zone it showed: 19:00 Boise on Nov 10 is the stored start.
    const shown = { date: '2026-11-10', time: '19:00', timeZone: 'America/Boise' };
    const { db, rpc } = updateFixture(existing('scheduled'));
    const untouched = { leagueGameId: LEAGUE_GAME, ...shown, durationMinutes: 120 };
    expect(await updateLeagueGame(db, 'u1', untouched)).toEqual({
      ok: true,
      data: { leagueGameId: LEAGUE_GAME },
    });
    expect(rpc).not.toHaveBeenCalled();

    const renamed = updateFixture(existing('scheduled'));
    expect(
      await updateLeagueGame(renamed.db, 'u1', {
        leagueGameId: LEAGUE_GAME,
        ...shown,
        venueName: 'Field 2',
      }),
    ).toMatchObject({ ok: true });
    const sent = sentEdit(renamed.rpc, renamed.calls);
    expect(sent.p_changes).toEqual({ venue_name: 'Field 2' });
    expect(sent.p_game_changes).toEqual({ venue_name: 'Field 2' });
  });

  it("should refuse an edit when the field's zone changed after it was read", async () => {
    const { db } = updateFixture(existing('scheduled'), {}, refusal('field_changed'));
    expect(await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, fieldId: FIELD })).toEqual(
      { ok: false, code: 'conflict', error: 'This field changed. Reload and try again.' },
    );
  });

  it.each(['40001', '40P01'])('should answer a retryable conflict for %s', async (code) => {
    const { db } = updateFixture(existing('scheduled'), {}, { error: { code, message: 'lost' } });
    const logged = jest.spyOn(console, 'error');
    expect(await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, time: '18:00' })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'Someone else changed this at the same time. Try again.',
    });
    expect(logged).not.toHaveBeenCalled();
  });

  it('should fail with the league game logged on an unexpected database error', async () => {
    const { db } = updateFixture(
      existing('scheduled'),
      {},
      { error: { code: 'XX000', message: 'boom' } },
    );
    const logged = jest.spyOn(console, 'error');
    expect(
      await updateLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME, time: '18:00' }),
    ).toEqual({ ok: false, code: 'failed', error: 'Something went wrong. Please try again.' });
    expect(String(logged.mock.calls[0][0])).toContain(`league_game=${LEAGUE_GAME}`);
  });
});

describe('cancelLeagueGame', () => {
  it('should cancel both team games', async () => {
    const { db, calls } = fakeDb({
      'league_games.select': existing('scheduled'),
      'league_staff.select': staff('league_admin'),
    });
    expect(await cancelLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME })).toEqual({
      ok: true,
      data: { leagueGameId: LEAGUE_GAME },
    });
    expect(calls.find((c) => c.table === 'league_games' && c.op === 'update')?.payload).toEqual({
      status: 'cancelled',
    });
    const gamesUpdate = calls.find((c) => c.table === 'games' && c.op === 'update');
    expect(gamesUpdate?.payload).toEqual({ status: 'cancelled' });
    expect(gamesUpdate?.filters).toEqual({ id: [HOME_GAME, AWAY_GAME] });
    expect(mockRefreshLeagueGame).not.toHaveBeenCalled();
  });

  it('should refresh the league when a completed league game is cancelled', async () => {
    const { db } = fakeDb({
      'league_games.select': existing('completed'),
      'league_staff.select': staff('league_admin'),
    });
    expect(await cancelLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME })).toMatchObject({
      ok: true,
    });
    expect(mockRefreshLeagueGame).toHaveBeenCalledWith(db, LEAGUE_GAME, 'u1');
  });

  it('should hide a game from someone off the league staff', async () => {
    const { db } = fakeDb({
      'league_games.select': existing('scheduled'),
      'league_staff.select': staff(null),
    });
    expect(await cancelLeagueGame(db, 'u1', { leagueGameId: LEAGUE_GAME })).toMatchObject({
      code: 'not_found',
    });
  });
});

describe('listLeagueGames', () => {
  it('should list games with runs, manual-result and settling flags', async () => {
    const row = (
      id: string,
      status: string,
      home: string | null,
      runs: [number, number] | null = null,
    ) => ({
      id,
      season: 'Spring 2027',
      scheduled_at: '2026-11-11T02:00:00.000Z',
      time_zone: 'America/Boise',
      venue_name: null,
      field_id: id === 'g1' ? FIELD : null,
      duration_minutes: 120,
      status,
      home_team_id: HOME,
      away_team_id: AWAY,
      home_game_id: home,
      away_game_id: null,
      home_runs: runs?.[0] ?? null,
      away_runs: runs?.[1] ?? null,
    });
    const { db } = fakeDb({
      'league_staff.select': staff('league_manager'),
      // The league game carries the result that counts (here the away book's, accepted
      // over the home row's own 5-1), so the home row's score is never read.
      'league_games.select': {
        data: [row('g1', 'completed', HOME_GAME, [5, 3]), row('g2', 'scheduled', 'hg2')],
      },
      'teams.select': {
        data: [
          { id: HOME, name: 'Hawks' },
          { id: AWAY, name: 'Bears' },
        ],
      },
      'games.select': { data: [{ id: HOME_GAME, home_score: 5, away_score: 1 }] },
      'game_reconciliations.select': {
        data: [
          {
            home_game_id: HOME_GAME,
            conflicts: [FINAL_CONFLICT],
            resolved_overrides: [],
            resolved_at: null,
          },
          { home_game_id: 'hg2', conflicts: [], resolved_overrides: [], resolved_at: null },
        ],
      },
      'league_game_manual_results.select': { data: [{ league_game_id: 'g2' }] },
    });
    const result = await listLeagueGames(db, 'u1', { leagueId: LEAGUE });
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.data.games[0]).toMatchObject({
      id: 'g1',
      season: 'Spring 2027',
      fieldId: FIELD,
      durationMinutes: 120,
      home: { teamId: HOME, name: 'Hawks', gameId: HOME_GAME },
      away: { teamId: AWAY, name: 'Bears', gameId: null },
      homeRuns: 5,
      awayRuns: 3,
      hasManualResult: false,
      needsSettling: true,
    });
    expect(result.data.games[1]).toMatchObject({
      homeRuns: null,
      awayRuns: null,
      hasManualResult: true,
      needsSettling: false,
    });
  });
});

describe('listLeagueGames needs settling', () => {
  const listed = (id: string, home: string) => ({
    id,
    season: 'Spring 2027',
    scheduled_at: '2026-11-11T02:00:00.000Z',
    time_zone: null,
    venue_name: null,
    status: 'completed',
    home_team_id: HOME,
    away_team_id: AWAY,
    home_game_id: home,
    away_game_id: null,
    home_runs: 1,
    away_runs: 0,
  });
  const player = (playerId: string, stat: string) => ({
    kind: 'player_batting',
    playerId,
    stat,
    homeLog: 1,
    awayLog: 2,
  });

  it('should use the shared unsettled count: one decision settles a player, resolved settles all', async () => {
    const { db } = fakeDb({
      'league_staff.select': staff('league_manager'),
      'league_games.select': { data: [listed('g1', 'h1'), listed('g2', 'h2'), listed('g3', 'h3')] },
      'teams.select': { data: [] },
      'game_reconciliations.select': {
        data: [
          // a1's two conflicts are settled by one choice.
          {
            home_game_id: 'h1',
            conflicts: [player('a1', 'hits'), player('a1', 'rbi')],
            resolved_overrides: [{ key: 'player_batting:a1:rbi', useAwayValue: true }],
            resolved_at: null,
          },
          // b2 is still open.
          {
            home_game_id: 'h2',
            conflicts: [player('a1', 'hits'), player('b2', 'hits')],
            resolved_overrides: [{ key: 'player_batting:a1:hits', useAwayValue: true }],
            resolved_at: null,
          },
          {
            home_game_id: 'h3',
            conflicts: [player('c3', 'hits')],
            resolved_overrides: [],
            resolved_at: '2026-11-09T00:00:00Z',
          },
        ],
      },
      'league_game_manual_results.select': { data: [] },
    });
    const result = await listLeagueGames(db, 'u1', { leagueId: LEAGUE });
    expect(result.ok && result.data.games.map((g) => [g.id, g.needsSettling])).toEqual([
      ['g1', false],
      ['g2', true],
      ['g3', false],
    ]);
  });
});

describe('listLeagueGames for a large season', () => {
  it('should read reconciliations and manual results 200 ids at a time and merge them', async () => {
    const listed = Array.from({ length: 250 }, (_, index) => ({
      id: `g${index}`,
      season: 'Spring 2027',
      scheduled_at: '2027-04-03T14:00:00.000Z',
      time_zone: 'America/Chicago',
      venue_name: null,
      field_id: null,
      duration_minutes: 120,
      status: 'scheduled',
      home_team_id: HOME,
      away_team_id: AWAY,
      home_game_id: `h${index}`,
      away_game_id: `a${index}`,
      home_runs: null,
      away_runs: null,
    }));
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_manager'),
      'league_games.select': { data: listed },
      'teams.select': { data: [] },
      'game_reconciliations.select': (call) => ({
        data: (call.filters.home_game_id as string[]).includes('h240')
          ? [
              {
                home_game_id: 'h240',
                conflicts: [FINAL_CONFLICT],
                resolved_overrides: [],
                resolved_at: null,
              },
            ]
          : [],
      }),
      'league_game_manual_results.select': (call) => ({
        data: (call.filters.league_game_id as string[]).includes('g210')
          ? [{ league_game_id: 'g210' }]
          : [],
      }),
    });
    const result = await listLeagueGames(db, 'u1', { leagueId: LEAGUE });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    for (const table of ['game_reconciliations', 'league_game_manual_results']) {
      const sizes = calls
        .filter((c) => c.table === table)
        .map((c) => (Object.values(c.filters)[0] as string[]).length);
      expect(sizes).toEqual([200, 50]);
    }
    expect(result.data.games.filter((g) => g.needsSettling).map((g) => g.id)).toEqual(['g240']);
    expect(result.data.games.filter((g) => g.hasManualResult).map((g) => g.id)).toEqual(['g210']);
  });
});

describe('listLeagueGameSeasons', () => {
  it("should list the league's game seasons and its current one, newest first", async () => {
    const { db, calls } = fakeDb({
      'league_staff.select': staff('league_manager'),
      'league_games.select': {
        data: [{ season: 'Spring 2027' }, { season: 'Fall 2026' }, { season: 'Spring 2027' }],
      },
      'leagues.select': { data: { current_season: 'Summer 2027' } },
    });
    expect(await listLeagueGameSeasons(db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: true,
      data: { seasons: ['Summer 2027', 'Spring 2027', 'Fall 2026'], currentSeason: 'Summer 2027' },
    });
    expect(calls.find((c) => c.table === 'league_games')?.filters).toEqual({ league_id: LEAGUE });
  });

  it('should read every game season when the server returns at most 400 rows a request', async () => {
    const rows = Array.from({ length: 1001 }, (_, index) => ({ season: `Season ${index}` }));
    const { db, calls } = fakeDb(
      {
        'league_staff.select': staff('league_admin'),
        'league_games.select': { data: rows },
        'leagues.select': { data: { current_season: null } },
      },
      { rowCap: 400 },
    );
    const result = await listLeagueGameSeasons(db, 'u1', { leagueId: LEAGUE });
    expect(result.ok && result.data.seasons).toHaveLength(1001);
    const offsets = calls.filter((c) => c.table === 'league_games').map((c) => c.range?.[0]);
    expect(offsets).toEqual([0, 400, 800, 1001]);
  });

  it('should answer no current season when the league has none', async () => {
    const { db } = fakeDb({
      'league_staff.select': staff('league_admin'),
      'league_games.select': { data: [] },
      'leagues.select': { data: { current_season: null } },
    });
    expect(await listLeagueGameSeasons(db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: true,
      data: { seasons: [], currentSeason: null },
    });
  });

  it('should hide the seasons from someone off the league staff', async () => {
    const { db } = fakeDb({ 'league_staff.select': staff(null) });
    expect(await listLeagueGameSeasons(db, 'u1', { leagueId: LEAGUE })).toMatchObject({
      ok: false,
      code: 'not_found',
    });
  });
});
