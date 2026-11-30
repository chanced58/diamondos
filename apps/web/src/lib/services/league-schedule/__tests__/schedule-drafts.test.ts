import type { ScheduleSettings } from '@baseball/shared';
import {
  discardScheduleDraft,
  generateScheduleDraft,
  loadScheduleDraft,
  publishScheduleDraft,
  removeDraftGame,
  saveDraftGame,
} from '../schedule-drafts';
import { fakeDb, type FakeCall, type FakeResult } from '../../__tests__/fake-db';

const mockReportError = jest.fn();
jest.mock('@/lib/errors/report-error', () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}));

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const TEAM_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TEAM_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TEAM_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TEAM_D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const FIELD = '99999999-9999-4999-8999-999999999999';
const FIELD_2 = '98989898-9898-4898-8898-989898989898';
const DIVISION = '12121212-1212-4212-8212-121212121212';
const DRAFT = '13131313-1313-4313-8313-131313131313';
const FIELD_NAME = 'Riverside Park – Field 1';
const DRAFT_CHANGED = 'This draft changed. Reload and review it again.';
const DRAFT_CLOSED = 'This schedule draft is no longer open. Reload and try again.';
const PUBLISH_UNKNOWN =
  'The publish could not be confirmed. Check League Games for this season before publishing again.';
const NOTHING_CREATED =
  'The schedule changed while you were publishing. Nothing was created; review the draft and try again.';
const NO_DRAFT = 'There is no open schedule draft.';
const FIELD_TURNED_OFF = 'A field in this draft is no longer active. Reload and review it again.';

const settings: ScheduleSettings = {
  season: 'Spring 2027',
  startDate: '2027-04-03',
  endDate: '2027-05-29',
  daysPlayed: [6],
  fields: [{ fieldId: FIELD, windows: [{ day: 6, opens: '09:00', closes: '18:00' }] }],
  gameLengthMinutes: 120,
  datesOff: [],
  matchups: { mode: 'balanced', gamesPerOpponent: 1 },
  allowDoubleheaders: false,
  maxGamesPerWeek: null,
};

function fieldRow(id: string, name: string) {
  return {
    id,
    organization_id: null,
    league_id: LEAGUE,
    name,
    park_name: 'Riverside Park',
    address: '1 River Rd',
    latitude: null,
    longitude: null,
    place_id: null,
    time_zone: 'America/Chicago',
    notes: null,
    is_active: true,
  };
}
const FIELDS = [fieldRow(FIELD, 'Field 1'), fieldRow(FIELD_2, 'Field 2')];

const members = [
  { team_id: TEAM_A, division_id: DIVISION, teams: { name: 'Aces' } },
  { team_id: TEAM_B, division_id: DIVISION, teams: { name: 'Bandits' } },
  { team_id: TEAM_C, division_id: null, teams: { name: 'Cubs' } },
  { team_id: TEAM_D, division_id: null, teams: { name: 'Dukes' } },
  { team_id: null, division_id: null, teams: null },
];

type DraftRow = {
  id: string;
  league_id: string;
  season: string;
  settings: unknown;
  status: string;
  revision?: number;
  created_by?: string;
};
type DraftGameRow = {
  id: string;
  draft_id: string;
  home_team_id: string;
  away_team_id: string;
  field_id: string | null;
  starts_at: string;
  duration_minutes: number;
};

function rowId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

type RpcResult = { data?: unknown; error?: unknown };
type RpcArgs = Record<string, unknown>;

/** A refusal as PostgREST reports a function's `raise … using hint`. */
function refusal(hint: string): RpcResult {
  return { data: null, error: { code: 'P0001', hint, message: hint } };
}

/**
 * The drafts tables as a small in-memory store behind the fake client, so a
 * generate followed by a load or a second generate sees what the first wrote.
 * The service writes only through database functions; `rpc` plays the draft
 * functions against the store (each bumps the revision, as the SQL does) unless
 * `options.rpc` names a result for that function.
 */
function scheduleFixture(
  options: {
    role?: string;
    draft?: Partial<DraftRow> | null;
    previous?: Partial<DraftRow> | null;
    games?: Omit<DraftGameRow, 'id' | 'draft_id'>[];
    otherLeagueGames?: unknown[];
    /** League games found by the draft teams (any league, season or field). */
    teamLeagueGames?: unknown[];
    overrides?: Record<string, FakeResult | ((call: FakeCall) => FakeResult)>;
    /** A fixed answer per database function (create_league_games: `{ data: [] }` unless set). */
    rpc?: Record<string, RpcResult>;
    /** The most rows the fake server returns per request. */
    rowCap?: number;
  } = {},
) {
  let nextId = 1;
  const store = {
    draft: options.draft
      ? ({
          id: DRAFT,
          league_id: LEAGUE,
          season: 'Spring 2027',
          settings,
          status: 'draft',
          revision: 1,
          ...options.draft,
        } as DraftRow)
      : null,
    previous: options.previous
      ? ({
          id: rowId(900),
          league_id: LEAGUE,
          season: 'Fall 2026',
          status: 'published',
          ...options.previous,
        } as DraftRow)
      : null,
    games: (options.games ?? []).map((game) => ({ ...game, id: rowId(nextId++), draft_id: DRAFT })),
  };

  const fake = fakeDb(
    {
      'league_staff.select': {
        data: {
          role: options.role ?? 'league_admin',
          leagues: { id: LEAGUE, name: 'Valley League' },
        },
      },
      'leagues.select': { data: { schedules_games: true, organization_id: null } },
      'playing_fields.select': (call) =>
        call.filters.id
          ? { data: FIELDS.find((field) => field.id === call.filters.id) ?? null }
          : { data: FIELDS },
      'league_members.select': { data: members },
      'league_divisions.select': { data: [{ id: DIVISION, name: 'North' }] },
      'league_games.select': (call) => {
        if (call.filters.field_id) return { data: options.otherLeagueGames ?? [] };
        if (call.filters.or) return { data: options.teamLeagueGames ?? [] };
        return { data: [] };
      },
      'league_schedule_drafts.select': (call) =>
        call.filters.status === 'draft'
          ? { data: store.draft && store.draft.status === 'draft' ? store.draft : null }
          : { data: store.previous },
      'league_schedule_draft_games.select': () => ({ data: store.games }),
      'opponent_teams.select': {
        data: [TEAM_A, TEAM_B, TEAM_C, TEAM_D].map((team, index) => ({
          id: rowId(500 + index),
          linked_team_id: team,
        })),
      },
      'seasons.select': { data: { id: 'season-1' } },
      ...options.overrides,
    },
    { rowCap: options.rowCap },
  );
  const openDraft = () => (store.draft && store.draft.status === 'draft' ? store.draft : null);
  const bump = (draft: DraftRow) => {
    draft.revision = (draft.revision ?? 0) + 1;
    return draft.revision;
  };
  const toRow = (game: RpcArgs): DraftGameRow => ({
    ...(game as Omit<DraftGameRow, 'id' | 'draft_id'>),
    id: rowId(nextId++),
    draft_id: DRAFT,
  });
  const play: Record<string, (args: RpcArgs) => RpcResult> = {
    replace_league_schedule_draft: (args) => {
      const draft =
        openDraft() ??
        ({
          id: DRAFT,
          league_id: args.p_league_id as string,
          status: 'draft',
          created_by: args.p_actor as string,
          revision: 0,
        } as DraftRow);
      store.draft = draft;
      draft.season = args.p_season as string;
      draft.settings = args.p_settings;
      store.games = (args.p_games as RpcArgs[]).map(toRow);
      return { data: { draft_id: draft.id, revision: bump(draft) } };
    },
    save_league_schedule_draft_game: (args) => {
      const draft = openDraft();
      if (!draft) return refusal('draft_not_open');
      if (args.p_draft_id != null && args.p_draft_id !== draft.id) return refusal('draft_changed');
      let id = args.p_draft_game_id as string | null;
      if (id === null) {
        const row = toRow(args.p_game as RpcArgs);
        store.games.push(row);
        id = row.id;
      } else {
        const index = store.games.findIndex((game) => game.id === id);
        if (index < 0) return refusal('draft_game_not_found');
        store.games[index] = { ...store.games[index], ...(args.p_game as Partial<DraftGameRow>) };
      }
      return { data: { draft_game_id: id, revision: bump(draft) } };
    },
    remove_league_schedule_draft_game: (args) => {
      const draft = openDraft();
      if (!draft) return refusal('draft_not_open');
      if (args.p_draft_id != null && args.p_draft_id !== draft.id) return refusal('draft_changed');
      const before = store.games.length;
      store.games = store.games.filter((game) => game.id !== args.p_draft_game_id);
      if (store.games.length === before) return refusal('draft_game_not_found');
      return { data: { revision: bump(draft) } };
    },
    discard_league_schedule_draft: (args) => {
      const draft = openDraft();
      if (!draft) return { data: { discarded: false } };
      if (
        (args.p_draft_id !== null && args.p_draft_id !== draft.id) ||
        (args.p_expected_revision !== null && args.p_expected_revision !== draft.revision)
      ) {
        return refusal('draft_changed');
      }
      draft.status = 'discarded';
      return { data: { discarded: true } };
    },
    create_league_games: () => ({ data: [] }),
  };
  const rpc = jest.fn(async (name: string, args: RpcArgs) => {
    const fixed = options.rpc?.[name];
    return { data: null, error: null, ...(fixed ?? play[name](args)) };
  });
  Object.assign(fake.db, { rpc });
  return { ...fake, rpc, store };
}

/** The arguments of each call to one database function, in order. */
function rpcCalls(rpc: jest.Mock, name: string): RpcArgs[] {
  return (rpc.mock.calls as [string, RpcArgs][])
    .filter(([called]) => called === name)
    .map(([, args]) => args);
}

/** A draft game row at a Chicago wall-clock time (CDT, UTC-5, in April). */
function gameAt(home: string, away: string, utc: string, fieldId: string = FIELD) {
  return {
    home_team_id: home,
    away_team_id: away,
    field_id: fieldId,
    starts_at: utc,
    duration_minutes: 120,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('generateScheduleDraft', () => {
  it('should refuse a league manager', async () => {
    const { db, calls } = scheduleFixture({ role: 'league_manager' });
    const result = await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings });
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
    expect(calls.some((call) => call.op !== 'select')).toBe(false);
  });

  it('should refuse a league that does not schedule its games', async () => {
    const { db } = scheduleFixture({
      overrides: { 'leagues.select': { data: { schedules_games: false, organization_id: null } } },
    });
    expect(await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings })).toEqual({
      ok: false,
      code: 'invalid',
      error: 'Turn on league scheduling first.',
    });
  });

  it('should refuse a field the league cannot use', async () => {
    const { db, calls } = scheduleFixture({
      overrides: { 'playing_fields.select': { data: null } },
    });
    const result = await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings });
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    expect(calls.some((call) => call.op !== 'select')).toBe(false);
  });

  it('should store the settings and games, and a second run should replace them', async () => {
    const { db, store, rpc, calls } = scheduleFixture();
    expect(await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings })).toEqual({
      ok: true,
      data: { draftId: DRAFT },
    });
    // One database call replaces the settings and every game; the service writes no table.
    const [replaced] = rpcCalls(rpc, 'replace_league_schedule_draft');
    expect(replaced).toMatchObject({
      p_league_id: LEAGUE,
      p_season: 'Spring 2027',
      p_settings: settings,
      p_actor: 'u1',
    });
    expect(replaced.p_games).toHaveLength(6);
    expect((replaced.p_games as unknown[])[0]).toEqual({
      home_team_id: expect.any(String),
      away_team_id: expect.any(String),
      field_id: FIELD,
      starts_at: expect.any(String),
      duration_minutes: 120,
    });
    expect(calls.some((call) => call.op !== 'select')).toBe(false);
    expect(store.draft).toMatchObject({
      league_id: LEAGUE,
      season: 'Spring 2027',
      status: 'draft',
      settings,
      created_by: 'u1',
    });
    // Four teams, one meeting per pair.
    expect(store.games).toHaveLength(6);
    expect(store.games.every((game) => game.draft_id === DRAFT && game.field_id === FIELD)).toBe(
      true,
    );

    const twice: ScheduleSettings = {
      ...settings,
      matchups: { mode: 'balanced', gamesPerOpponent: 2 },
    };
    expect(await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings: twice })).toEqual({
      ok: true,
      data: { draftId: DRAFT },
    });
    expect(store.draft?.settings).toEqual(twice);
    expect(store.games).toHaveLength(12);
    expect(rpcCalls(rpc, 'replace_league_schedule_draft')).toHaveLength(2);
  });

  it('should give the same schedule for the same league and season', async () => {
    const first = scheduleFixture();
    const second = scheduleFixture();
    await generateScheduleDraft(first.db, 'u1', { leagueId: LEAGUE, settings });
    await generateScheduleDraft(second.db, 'u1', { leagueId: LEAGUE, settings });
    const strip = (games: DraftGameRow[]) => games.map(({ id: _id, ...rest }) => rest);
    expect(strip(second.store.games)).toEqual(strip(first.store.games));
  });

  it('should refuse division weighting with fewer than two divisions', async () => {
    const { db } = scheduleFixture();
    const weighted: ScheduleSettings = {
      ...settings,
      matchups: { mode: 'division_weighted', sameDivision: 2, otherDivision: 1 },
    };
    expect(await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings: weighted })).toEqual(
      {
        ok: false,
        code: 'invalid',
        error: 'Division weighting needs at least two divisions.',
      },
    );
  });

  it('should report a failed replace', async () => {
    const { db } = scheduleFixture({
      draft: {},
      rpc: { replace_league_schedule_draft: { error: { code: '23503', message: 'boom' } } },
    });
    const result = await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings });
    expect(result).toEqual({
      ok: false,
      code: 'failed',
      error: 'Something went wrong. Please try again.',
    });
    expect(mockReportError).toHaveBeenCalledWith(
      'league.schedule',
      expect.anything(),
      expect.objectContaining({ userId: 'u1' }),
    );
  });
});

describe('generateScheduleDraft racing a publish or discard', () => {
  const NEW_DRAFT = rowId(99);

  it('should discard the draft a re-run opened after the reviewed one closed, and say so', async () => {
    const { db, rpc } = scheduleFixture({
      draft: {},
      rpc: { replace_league_schedule_draft: { data: { draft_id: NEW_DRAFT, revision: 1 } } },
    });
    expect(await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings })).toEqual({
      ok: false,
      code: 'conflict',
      error: DRAFT_CHANGED,
    });
    expect(rpcCalls(rpc, 'discard_league_schedule_draft')).toEqual([
      { p_league_id: LEAGUE, p_draft_id: NEW_DRAFT, p_expected_revision: null },
    ]);
  });

  it('should still answer the conflict, reported, when that discard fails', async () => {
    const { db } = scheduleFixture({
      draft: {},
      rpc: {
        replace_league_schedule_draft: { data: { draft_id: NEW_DRAFT, revision: 1 } },
        discard_league_schedule_draft: { error: { code: 'XX000', message: 'boom' } },
      },
    });
    expect(await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings })).toEqual({
      ok: false,
      code: 'conflict',
      error: DRAFT_CHANGED,
    });
    expect(mockReportError).toHaveBeenCalledWith(
      'league.schedule',
      expect.anything(),
      expect.objectContaining({
        details: expect.objectContaining({ draftId: NEW_DRAFT }),
      }),
    );
  });

  it('should keep the draft of a first build, whatever its id', async () => {
    const { db, rpc } = scheduleFixture({
      rpc: { replace_league_schedule_draft: { data: { draft_id: NEW_DRAFT, revision: 1 } } },
    });
    expect(await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings })).toEqual({
      ok: true,
      data: { draftId: NEW_DRAFT },
    });
    expect(rpcCalls(rpc, 'discard_league_schedule_draft')).toEqual([]);
  });

  it('should keep a re-run of the open draft', async () => {
    const { db, rpc } = scheduleFixture({ draft: {} });
    expect(await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings })).toEqual({
      ok: true,
      data: { draftId: DRAFT },
    });
    expect(rpcCalls(rpc, 'discard_league_schedule_draft')).toEqual([]);
  });
});

describe('generateScheduleDraft when a draft was opened and closed meanwhile', () => {
  it('should ask the admin to reload', async () => {
    const { db } = scheduleFixture({
      rpc: { replace_league_schedule_draft: refusal('draft_changed') },
    });
    expect(await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'A schedule draft was just started. Reload and try again.',
    });
  });
});

describe('loadScheduleDraft', () => {
  it('should let a manager read, with the last settings when no draft is open', async () => {
    const previousSettings = { ...settings, season: 'Fall 2026' };
    const { db } = scheduleFixture({
      role: 'league_manager',
      previous: { settings: previousSettings },
    });
    const result = await loadScheduleDraft(db, 'u1', { leagueId: LEAGUE });
    expect(result).toMatchObject({
      ok: true,
      data: {
        draftId: null,
        settings: null,
        lastSettings: previousSettings,
        games: [],
        unplaced: [],
        divisions: [{ id: DIVISION, name: 'North' }],
      },
    });
    if (!result.ok) throw new Error('expected ok');
    expect(result.data.teams.map((team) => team.name)).toEqual([
      'Aces',
      'Bandits',
      'Cubs',
      'Dukes',
    ]);
    expect(result.data.fields.map((field) => field.id)).toEqual([FIELD, FIELD_2]);
  });

  it('should check each draft game against live games', async () => {
    const { db } = scheduleFixture({
      draft: {},
      // Sat 3 Apr 9:00 in Chicago.
      games: [gameAt(TEAM_A, TEAM_B, '2027-04-03T14:00:00.000Z')],
      otherLeagueGames: [
        {
          id: 'other-1',
          home_team_id: rowId(700),
          away_team_id: rowId(701),
          field_id: FIELD,
          scheduled_at: '2027-04-03T15:00:00.000Z',
          ends_at: '2027-04-03T17:00:00.000Z',
        },
      ],
    });
    const result = await loadScheduleDraft(db, 'u1', { leagueId: LEAGUE });
    if (!result.ok) throw new Error(result.error);
    expect(result.data.draftId).toBe(DRAFT);
    expect(result.data.revision).toBe(1);
    expect(result.data.settings).toEqual(settings);
    expect(result.data.games[0].check).toEqual({ blocking: 'field_overlap', flags: [] });
  });
});

describe('saveDraftGame', () => {
  const base = {
    leagueId: LEAGUE,
    homeTeamId: TEAM_A,
    awayTeamId: TEAM_B,
    fieldId: FIELD,
    durationMinutes: 120,
  };

  it('should refuse a field already booked at that time, naming the field', async () => {
    const { db, store } = scheduleFixture({
      draft: {},
      otherLeagueGames: [
        {
          id: 'other-1',
          home_team_id: rowId(700),
          away_team_id: rowId(701),
          field_id: FIELD,
          scheduled_at: '2027-04-03T14:00:00.000Z',
          ends_at: '2027-04-03T16:00:00.000Z',
        },
      ],
    });
    expect(await saveDraftGame(db, 'u1', { ...base, date: '2027-04-03', time: '10:00' })).toEqual({
      ok: false,
      code: 'conflict',
      error: `${FIELD_NAME} already has a game at that time.`,
    });
    expect(store.games).toHaveLength(0);
  });

  it('should refuse a team already playing at that time, naming the team', async () => {
    const { db } = scheduleFixture({
      draft: {},
      games: [gameAt(TEAM_C, TEAM_A, '2027-04-03T14:00:00.000Z', FIELD)],
    });
    expect(
      await saveDraftGame(db, 'u1', {
        ...base,
        fieldId: FIELD_2,
        date: '2027-04-03',
        time: '09:00',
      }),
    ).toEqual({ ok: false, code: 'conflict', error: 'Aces already has a game at that time.' });
  });

  it('should allow a Wednesday make-up and flag it on reload', async () => {
    const { db, store, rpc } = scheduleFixture({ draft: {} });
    const result = await saveDraftGame(db, 'u1', { ...base, date: '2027-04-07', time: '18:00' });
    expect(result).toMatchObject({ ok: true });
    expect(rpcCalls(rpc, 'save_league_schedule_draft_game')).toEqual([
      {
        p_league_id: LEAGUE,
        p_draft_game_id: null,
        p_draft_id: DRAFT,
        p_game: {
          home_team_id: TEAM_A,
          away_team_id: TEAM_B,
          field_id: FIELD,
          starts_at: '2027-04-07T23:00:00.000Z',
          duration_minutes: 120,
        },
      },
    ]);
    expect(store.games).toEqual([
      expect.objectContaining({
        draft_id: DRAFT,
        home_team_id: TEAM_A,
        away_team_id: TEAM_B,
        field_id: FIELD,
        // 18:00 CDT.
        starts_at: '2027-04-07T23:00:00.000Z',
        duration_minutes: 120,
      }),
    ]);

    const loaded = await loadScheduleDraft(db, 'u1', { leagueId: LEAGUE });
    if (!loaded.ok) throw new Error(loaded.error);
    expect(loaded.data.games[0].check.blocking).toBeNull();
    expect(loaded.data.games[0].check.flags).toContain('day_not_played');
  });

  it('should move an existing draft game without clashing with itself', async () => {
    const { db, store, rpc } = scheduleFixture({
      draft: {},
      games: [gameAt(TEAM_A, TEAM_B, '2027-04-03T14:00:00.000Z')],
    });
    const draftGameId = store.games[0].id;
    expect(
      await saveDraftGame(db, 'u1', { ...base, draftGameId, date: '2027-04-03', time: '10:00' }),
    ).toEqual({ ok: true, data: { draftGameId } });
    expect(store.games).toHaveLength(1);
    expect(store.games[0].starts_at).toBe('2027-04-03T15:00:00.000Z');
    expect(rpcCalls(rpc, 'save_league_schedule_draft_game')[0].p_draft_game_id).toBe(draftGameId);
  });

  it('should answer not_found without an open draft', async () => {
    const { db, rpc } = scheduleFixture();
    expect(await saveDraftGame(db, 'u1', { ...base, date: '2027-04-03', time: '10:00' })).toEqual({
      ok: false,
      code: 'not_found',
      error: NO_DRAFT,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should refuse a game for a draft other than the open one, before any work', async () => {
    const { db, rpc, calls } = scheduleFixture({ draft: {} });
    expect(
      await saveDraftGame(db, 'u1', {
        ...base,
        draftId: rowId(77),
        date: '2027-04-10',
        time: '09:00',
      }),
    ).toEqual({ ok: false, code: 'conflict', error: DRAFT_CHANGED });
    expect(rpc).not.toHaveBeenCalled();
    expect(calls.some((call) => call.table === 'playing_fields')).toBe(false);
  });

  it('should refuse a game when another draft opened after it was checked', async () => {
    const { db, rpc } = scheduleFixture({
      draft: {},
      rpc: { save_league_schedule_draft_game: refusal('draft_changed') },
    });
    expect(
      await saveDraftGame(db, 'u1', { ...base, draftId: DRAFT, date: '2027-04-10', time: '09:00' }),
    ).toEqual({ ok: false, code: 'conflict', error: DRAFT_CHANGED });
    expect(rpcCalls(rpc, 'save_league_schedule_draft_game')[0].p_draft_id).toBe(DRAFT);
  });

  it('should refuse to save a game to a draft that closed meanwhile', async () => {
    const { db } = scheduleFixture({
      draft: {},
      rpc: { save_league_schedule_draft_game: refusal('draft_not_open') },
    });
    expect(await saveDraftGame(db, 'u1', { ...base, date: '2027-04-10', time: '09:00' })).toEqual({
      ok: false,
      code: 'conflict',
      error: DRAFT_CLOSED,
    });
  });

  it('should answer not_found for a game removed from the draft meanwhile', async () => {
    const { db, store } = scheduleFixture({
      draft: {},
      games: [gameAt(TEAM_A, TEAM_B, '2027-04-03T14:00:00.000Z')],
      rpc: { save_league_schedule_draft_game: refusal('draft_game_not_found') },
    });
    const draftGameId = store.games[0].id;
    expect(
      await saveDraftGame(db, 'u1', { ...base, draftGameId, date: '2027-04-03', time: '10:00' }),
    ).toEqual({ ok: false, code: 'not_found', error: 'Game not found.' });
  });

  it('should report an unexpected database error', async () => {
    const { db } = scheduleFixture({
      draft: {},
      rpc: { save_league_schedule_draft_game: { error: { code: 'XX000', message: 'boom' } } },
    });
    expect(
      await saveDraftGame(db, 'u1', { ...base, date: '2027-04-10', time: '09:00' }),
    ).toMatchObject({ ok: false, code: 'failed' });
    expect(mockReportError).toHaveBeenCalledWith(
      'league.schedule',
      expect.anything(),
      expect.objectContaining({ details: expect.objectContaining({ action: 'saveDraftGame' }) }),
    );
  });
});

describe('unplaced matchups', () => {
  it('should shrink when a draft game for that pair is added', async () => {
    const { db } = scheduleFixture({ draft: {} });
    const before = await loadScheduleDraft(db, 'u1', { leagueId: LEAGUE });
    if (!before.ok) throw new Error(before.error);
    expect(before.data.unplaced).toHaveLength(6);
    expect(before.data.unplaced).toContainEqual({
      teamA: TEAM_A,
      teamB: TEAM_B,
      sameDivision: true,
    });

    await saveDraftGame(db, 'u1', {
      leagueId: LEAGUE,
      homeTeamId: TEAM_B,
      awayTeamId: TEAM_A,
      fieldId: FIELD,
      date: '2027-04-03',
      time: '09:00',
      durationMinutes: 120,
    });
    const after = await loadScheduleDraft(db, 'u1', { leagueId: LEAGUE });
    if (!after.ok) throw new Error(after.error);
    expect(after.data.unplaced).toHaveLength(5);
    expect(after.data.unplaced).not.toContainEqual(
      expect.objectContaining({ teamA: TEAM_A, teamB: TEAM_B }),
    );
    expect(after.data.summary.find((row) => row.teamId === TEAM_A)).toMatchObject({
      games: 1,
      away: 1,
    });
  });
});

describe('removeDraftGame and discardScheduleDraft', () => {
  it('should remove a draft game in one database call', async () => {
    const { db, store, rpc, calls } = scheduleFixture({
      draft: {},
      games: [gameAt(TEAM_A, TEAM_B, '2027-04-03T14:00:00.000Z')],
    });
    const draftGameId = store.games[0].id;
    expect(await removeDraftGame(db, 'u1', { leagueId: LEAGUE, draftGameId })).toEqual({
      ok: true,
      data: null,
    });
    expect(store.games).toHaveLength(0);
    expect(rpcCalls(rpc, 'remove_league_schedule_draft_game')).toEqual([
      { p_league_id: LEAGUE, p_draft_game_id: draftGameId, p_draft_id: null },
    ]);
    expect(calls.some((call) => call.op !== 'select')).toBe(false);
  });

  it('should remove only from the draft on screen', async () => {
    const { db, store, rpc } = scheduleFixture({
      draft: {},
      games: [gameAt(TEAM_A, TEAM_B, '2027-04-03T14:00:00.000Z')],
    });
    const draftGameId = store.games[0].id;
    expect(
      await removeDraftGame(db, 'u1', { leagueId: LEAGUE, draftId: rowId(77), draftGameId }),
    ).toEqual({ ok: false, code: 'conflict', error: DRAFT_CHANGED });
    expect(store.games).toHaveLength(1);
    const onScreen = { leagueId: LEAGUE, draftId: DRAFT, draftGameId };
    expect(await removeDraftGame(db, 'u1', onScreen)).toEqual({ ok: true, data: null });
    const sentDrafts = rpcCalls(rpc, 'remove_league_schedule_draft_game').map(
      (args) => args.p_draft_id,
    );
    expect(sentDrafts).toEqual([rowId(77), DRAFT]);
  });

  it('should answer not_found without an open draft or for a game not in it', async () => {
    const none = scheduleFixture();
    expect(
      await removeDraftGame(none.db, 'u1', { leagueId: LEAGUE, draftGameId: rowId(42) }),
    ).toEqual({ ok: false, code: 'not_found', error: NO_DRAFT });

    const gone = scheduleFixture({ draft: {} });
    expect(
      await removeDraftGame(gone.db, 'u1', { leagueId: LEAGUE, draftGameId: rowId(42) }),
    ).toEqual({ ok: false, code: 'not_found', error: 'Game not found.' });
  });

  it('should discard the open draft', async () => {
    const { db, store, rpc } = scheduleFixture({ draft: {} });
    expect(await discardScheduleDraft(db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: true,
      data: null,
    });
    expect(store.draft?.status).toBe('discarded');
    expect(rpcCalls(rpc, 'discard_league_schedule_draft')).toEqual([
      { p_league_id: LEAGUE, p_draft_id: null, p_expected_revision: null },
    ]);
  });

  it('should discard the draft the admin reviewed', async () => {
    const { db, store, rpc } = scheduleFixture({ draft: {} });
    expect(
      await discardScheduleDraft(db, 'u1', { leagueId: LEAGUE, draftId: DRAFT, revision: 1 }),
    ).toEqual({ ok: true, data: null });
    expect(store.draft?.status).toBe('discarded');
    expect(rpcCalls(rpc, 'discard_league_schedule_draft')).toEqual([
      { p_league_id: LEAGUE, p_draft_id: DRAFT, p_expected_revision: 1 },
    ]);
  });

  it('should refuse to discard another draft or a changed one', async () => {
    const other = scheduleFixture({ draft: {} });
    expect(
      await discardScheduleDraft(other.db, 'u1', {
        leagueId: LEAGUE,
        draftId: rowId(77),
        revision: 1,
      }),
    ).toEqual({ ok: false, code: 'conflict', error: DRAFT_CHANGED });
    expect(other.store.draft?.status).toBe('draft');

    const changed = scheduleFixture({ draft: { revision: 5 } });
    expect(
      await discardScheduleDraft(changed.db, 'u1', {
        leagueId: LEAGUE,
        draftId: DRAFT,
        revision: 1,
      }),
    ).toEqual({ ok: false, code: 'conflict', error: DRAFT_CHANGED });
    expect(changed.store.draft?.status).toBe('draft');
  });

  it('should answer not_found when no draft is open to discard', async () => {
    const { db } = scheduleFixture();
    expect(await discardScheduleDraft(db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: false,
      code: 'not_found',
      error: NO_DRAFT,
    });
  });

  it("should show the draft's revision after a game is removed and saved", async () => {
    const { db, store } = scheduleFixture({
      draft: {},
      games: [gameAt(TEAM_A, TEAM_B, '2027-04-03T14:00:00.000Z')],
    });
    await removeDraftGame(db, 'u1', { leagueId: LEAGUE, draftGameId: store.games[0].id });
    const saved = await saveDraftGame(db, 'u1', {
      leagueId: LEAGUE,
      homeTeamId: TEAM_A,
      awayTeamId: TEAM_B,
      fieldId: FIELD,
      date: '2027-04-10',
      time: '09:00',
      durationMinutes: 120,
    });
    expect(saved.ok).toBe(true);
    const loaded = await loadScheduleDraft(db, 'u1', { leagueId: LEAGUE });
    expect(loaded.ok && loaded.data.revision).toBe(3);
  });
});

describe('publishScheduleDraft', () => {
  const draftGames = [
    gameAt(TEAM_A, TEAM_B, '2027-04-03T14:00:00.000Z'),
    gameAt(TEAM_C, TEAM_D, '2027-04-03T16:15:00.000Z'),
  ];

  it('should create every game in one call that publishes the draft', async () => {
    const { db, rpc, calls } = scheduleFixture({
      draft: { revision: 4 },
      games: draftGames,
      rpc: {
        create_league_games: { data: [{ league_game_id: 'lg1' }, { league_game_id: 'lg2' }] },
      },
    });
    expect(
      await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE, draftId: DRAFT, revision: 4 }),
    ).toEqual({
      ok: true,
      data: { gamesCreated: 2 },
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    const [name, args] = rpc.mock.calls[0] as [string, Record<string, unknown>];
    expect(name).toBe('create_league_games');
    // The revision read with the draft row, before its games; the database refuses any edit since.
    expect(args).toMatchObject({
      p_league_id: LEAGUE,
      p_season: 'Spring 2027',
      p_actor: 'u1',
      p_draft_id: DRAFT,
      p_expected_revision: 4,
    });
    const draftTables = calls
      .map((call) => call.table)
      .filter((table) => table.startsWith('league_schedule_draft'));
    expect([...new Set(draftTables)]).toEqual([
      'league_schedule_drafts',
      'league_schedule_draft_games',
    ]);
    expect(args.p_games).toEqual([
      expect.objectContaining({
        home_team_id: TEAM_A,
        away_team_id: TEAM_B,
        scheduled_at: '2027-04-03T14:00:00.000Z',
        time_zone: 'America/Chicago',
        field_id: FIELD,
        venue_name: FIELD_NAME,
        duration_minutes: 120,
      }),
      expect.objectContaining({ home_team_id: TEAM_C, away_team_id: TEAM_D }),
    ]);
  });

  it('should answer conflict and keep the draft when the database finds a clash', async () => {
    const { db, store } = scheduleFixture({
      draft: {},
      games: draftGames,
      rpc: { create_league_games: { error: { code: '23P01', message: 'conflicting key value' } } },
    });
    expect(await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: false,
      code: 'conflict',
      error: NOTHING_CREATED,
    });
    expect(store.draft?.status).toBe('draft');
  });

  it('should answer the same conflict for a team booked meanwhile', async () => {
    const { db } = scheduleFixture({
      draft: {},
      games: draftGames,
      rpc: {
        create_league_games: { error: { code: 'P0001', hint: 'team_double_booked', details: '0' } },
      },
    });
    expect(await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: false,
      code: 'conflict',
      error: NOTHING_CREATED,
    });
  });

  it('should list the draft games that clash with live games and create nothing', async () => {
    const { db, rpc } = scheduleFixture({
      draft: {},
      games: draftGames,
      otherLeagueGames: [
        {
          id: 'other-1',
          home_team_id: rowId(700),
          away_team_id: rowId(701),
          field_id: FIELD,
          scheduled_at: '2027-04-03T14:30:00.000Z',
          ends_at: '2027-04-03T15:30:00.000Z',
        },
      ],
    });
    const result = await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE });
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
    if (result.ok) return;
    expect(result.error).toContain('Sat 3 Apr 9:00 Riverside Park – Field 1');
    expect(result.error).not.toContain('11:15');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should name a team that left the league since the draft was made', async () => {
    const { db, rpc } = scheduleFixture({
      draft: {},
      games: draftGames,
      overrides: {
        'league_members.select': { data: members.filter((member) => member.team_id !== TEAM_D) },
        'teams.select': { data: [{ id: TEAM_D, name: 'Dukes' }] },
      },
    });
    expect(await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: false,
      code: 'invalid',
      error: 'Dukes is no longer an active team in the league.',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should refuse an empty draft and a missing one', async () => {
    const empty = scheduleFixture({ draft: {} });
    expect(await publishScheduleDraft(empty.db, 'u1', { leagueId: LEAGUE })).toMatchObject({
      ok: false,
      code: 'invalid',
    });
    const none = scheduleFixture();
    expect(await publishScheduleDraft(none.db, 'u1', { leagueId: LEAGUE })).toMatchObject({
      ok: false,
      code: 'not_found',
    });
  });

  it('should refuse to publish a draft other than the one reviewed, or a changed one', async () => {
    const other = scheduleFixture({ draft: {}, games: draftGames });
    expect(
      await publishScheduleDraft(other.db, 'u1', {
        leagueId: LEAGUE,
        draftId: rowId(77),
        revision: 1,
      }),
    ).toEqual({ ok: false, code: 'conflict', error: DRAFT_CHANGED });
    expect(other.rpc).not.toHaveBeenCalled();

    const changed = scheduleFixture({ draft: { revision: 4 }, games: draftGames });
    expect(
      await publishScheduleDraft(changed.db, 'u1', {
        leagueId: LEAGUE,
        draftId: DRAFT,
        revision: 1,
      }),
    ).toEqual({ ok: false, code: 'conflict', error: DRAFT_CHANGED });
    expect(changed.rpc).not.toHaveBeenCalled();
  });

  it('should refuse to publish a draft edited while it was being checked', async () => {
    const { db } = scheduleFixture({
      draft: {},
      games: draftGames,
      rpc: { create_league_games: refusal('draft_changed') },
    });
    expect(
      await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE, draftId: DRAFT, revision: 1 }),
    ).toEqual({ ok: false, code: 'conflict', error: DRAFT_CHANGED });
  });

  it('should refuse to publish when a field was turned off while the draft was checked', async () => {
    const { db, calls } = scheduleFixture({
      draft: {},
      games: draftGames,
      rpc: { create_league_games: refusal('field_not_active') },
    });
    expect(await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: false,
      code: 'conflict',
      error: FIELD_TURNED_OFF,
    });
    // The fields are read once, for the named list; the database checks them again.
    const fieldLists = calls.filter((call) => call.table === 'playing_fields' && !call.filters.id);
    expect(fieldLists).toHaveLength(1);
  });

  it('should refuse to publish a draft that closed meanwhile', async () => {
    const { db } = scheduleFixture({
      draft: {},
      games: draftGames,
      rpc: { create_league_games: refusal('draft_not_open') },
    });
    expect(await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: false,
      code: 'conflict',
      error: DRAFT_CLOSED,
    });
  });

  it('should name the games on a field that is no longer available', async () => {
    const { db, rpc } = scheduleFixture({
      draft: {},
      games: draftGames,
      overrides: {
        'playing_fields.select': { data: FIELDS.map((row) => ({ ...row, is_active: false })) },
      },
    });
    const result = await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE });
    expect(result).toMatchObject({ ok: false, code: 'invalid' });
    if (!result.ok) expect(result.error).toContain('Sat 3 Apr 9:00 Riverside Park – Field 1');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('should say the outcome is unknown when the publish response is lost', async () => {
    const lost = scheduleFixture({
      draft: {},
      games: draftGames,
      rpc: { create_league_games: { error: { message: 'TypeError: fetch failed', code: '' } } },
    });
    expect(await publishScheduleDraft(lost.db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: false,
      code: 'unavailable',
      error: PUBLISH_UNKNOWN,
    });

    const thrown = scheduleFixture({ draft: {}, games: draftGames });
    thrown.rpc.mockRejectedValueOnce(new Error('socket hang up'));
    expect(await publishScheduleDraft(thrown.db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: false,
      code: 'unavailable',
      error: PUBLISH_UNKNOWN,
    });
    expect(mockReportError).toHaveBeenCalled();
  });

  it('should report an unexpected database error', async () => {
    const { db } = scheduleFixture({
      draft: {},
      games: draftGames,
      rpc: { create_league_games: { error: { code: 'XX000', message: 'boom' } } },
    });
    expect(await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE })).toMatchObject({
      ok: false,
      code: 'failed',
    });
    expect(mockReportError).toHaveBeenCalledWith(
      'league.schedule',
      expect.anything(),
      expect.objectContaining({ userId: 'u1' }),
    );
  });
});

describe('a draft write that lost to a concurrent one', () => {
  const CONCURRENT = 'Someone else changed this at the same time. Try again.';
  const concurrent = (code: string): RpcResult => ({ error: { code, message: 'lost' } });
  const draftGames = [gameAt(TEAM_A, TEAM_B, '2027-04-03T14:00:00.000Z')];

  it.each(['40001', '40P01'])('should answer a retryable conflict for %s', async (code) => {
    const answers = [
      async () => {
        const { db } = scheduleFixture({
          draft: {},
          rpc: { replace_league_schedule_draft: concurrent(code) },
        });
        return generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings });
      },
      async () => {
        const { db } = scheduleFixture({
          draft: {},
          rpc: { save_league_schedule_draft_game: concurrent(code) },
        });
        return saveDraftGame(db, 'u1', {
          leagueId: LEAGUE,
          homeTeamId: TEAM_A,
          awayTeamId: TEAM_B,
          fieldId: FIELD,
          date: '2027-04-10',
          time: '09:00',
          durationMinutes: 120,
        });
      },
      async () => {
        const { db } = scheduleFixture({
          draft: {},
          rpc: { remove_league_schedule_draft_game: concurrent(code) },
        });
        return removeDraftGame(db, 'u1', { leagueId: LEAGUE, draftGameId: rowId(42) });
      },
      async () => {
        const { db } = scheduleFixture({
          draft: {},
          rpc: { discard_league_schedule_draft: concurrent(code) },
        });
        return discardScheduleDraft(db, 'u1', { leagueId: LEAGUE });
      },
      async () => {
        const { db } = scheduleFixture({
          draft: {},
          games: draftGames,
          rpc: { create_league_games: concurrent(code) },
        });
        return publishScheduleDraft(db, 'u1', { leagueId: LEAGUE });
      },
    ];
    for (const answer of answers) {
      expect(await answer()).toEqual({ ok: false, code: 'conflict', error: CONCURRENT });
    }
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it('should refuse to publish when a field was taken from the league after it was read', async () => {
    const { db } = scheduleFixture({
      draft: {},
      games: draftGames,
      rpc: { create_league_games: refusal('field_not_usable_by_league') },
    });
    expect(await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'A field in this draft changed. Reload and review it again.',
    });
    expect(mockReportError).not.toHaveBeenCalled();
  });

  it("should refuse to publish when a field's zone changed after it was read", async () => {
    const { db } = scheduleFixture({
      draft: {},
      games: draftGames,
      rpc: { create_league_games: refusal('field_changed') },
    });
    expect(await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: false,
      code: 'conflict',
      error: 'A field in this draft changed. Reload and review it again.',
    });
  });
});

describe('generator warnings on load', () => {
  it('should show why no game fits when the only window is shorter than a game', async () => {
    const shortWindow: ScheduleSettings = {
      ...settings,
      fields: [{ fieldId: FIELD, windows: [{ day: 6, opens: '09:00', closes: '10:00' }] }],
    };
    const { db } = scheduleFixture({ draft: { settings: shortWindow } });
    const result = await loadScheduleDraft(db, 'u1', { leagueId: LEAGUE });
    if (!result.ok) throw new Error(result.error);
    expect(result.data.warnings).toContain('No game fits the chosen days, fields and hours.');
  });
});

describe("the draft teams' other league games", () => {
  // Aces play in another league, under another season, on a field not in the draft: Sat 3 Apr 9:00.
  const elsewhere = {
    id: 'elsewhere-1',
    league_id: rowId(800),
    season: 'Summer 2027',
    home_team_id: TEAM_A,
    away_team_id: rowId(801),
    field_id: rowId(802),
    scheduled_at: '2027-04-03T14:00:00.000Z',
    ends_at: '2027-04-03T16:00:00.000Z',
  };

  it('should make a draft game at that time a team overlap on load', async () => {
    const { db, calls } = scheduleFixture({
      draft: {},
      games: [gameAt(TEAM_A, TEAM_B, '2027-04-03T14:00:00.000Z')],
      teamLeagueGames: [elsewhere],
    });
    const result = await loadScheduleDraft(db, 'u1', { leagueId: LEAGUE });
    if (!result.ok) throw new Error(result.error);
    expect(result.data.games[0].check.blocking).toBe('team_overlap');
    // It holds the time but is not a meeting of this league's season.
    expect(result.data.unplaced).toHaveLength(5);
    const byTeam = calls.find((call) => call.table === 'league_games' && call.filters.or);
    expect(byTeam?.filters.or).toContain(TEAM_A);
  });

  it('should keep the generator off that time', async () => {
    // One Saturday with room for three games; Aces are busy elsewhere all day.
    const oneDay: ScheduleSettings = {
      ...settings,
      endDate: '2027-04-03',
      fields: [{ fieldId: FIELD, windows: [{ day: 6, opens: '09:00', closes: '15:00' }] }],
    };
    const allDay = { ...elsewhere, ends_at: '2027-04-03T20:00:00.000Z' };
    const { db, store } = scheduleFixture({ teamLeagueGames: [allDay] });
    expect(
      await generateScheduleDraft(db, 'u1', { leagueId: LEAGUE, settings: oneDay }),
    ).toMatchObject({
      ok: true,
    });
    expect(store.games.length).toBeGreaterThan(0);
    expect(
      store.games.filter((game) => game.home_team_id === TEAM_A || game.away_team_id === TEAM_A),
    ).toEqual([]);
  });

  it('should name the clashing game at publish instead of failing in the database', async () => {
    const { db, rpc } = scheduleFixture({
      draft: {},
      games: [gameAt(TEAM_A, TEAM_B, '2027-04-03T14:00:00.000Z')],
      teamLeagueGames: [elsewhere],
    });
    const result = await publishScheduleDraft(db, 'u1', { leagueId: LEAGUE });
    expect(result).toMatchObject({ ok: false, code: 'conflict' });
    if (result.ok) return;
    expect(result.error).toContain('Sat 3 Apr 9:00 Riverside Park – Field 1');
    expect(result.error).not.toBe(NOTHING_CREATED);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('stored settings that no longer validate', () => {
  const broken = { season: 'Spring 2027' };

  it('should still discard the draft', async () => {
    const { db, store } = scheduleFixture({ draft: { settings: broken } });
    expect(await discardScheduleDraft(db, 'u1', { leagueId: LEAGUE })).toEqual({
      ok: true,
      data: null,
    });
    expect(store.draft?.status).toBe('discarded');
  });

  it('should still remove a draft game', async () => {
    const { db, store } = scheduleFixture({
      draft: { settings: broken },
      games: [gameAt(TEAM_A, TEAM_B, '2027-04-03T14:00:00.000Z')],
    });
    expect(
      await removeDraftGame(db, 'u1', { leagueId: LEAGUE, draftGameId: store.games[0].id }),
    ).toEqual({ ok: true, data: null });
    expect(store.games).toHaveLength(0);
  });
});

describe('paged reads', () => {
  it('should read booked games past the row cap', async () => {
    const page = (start: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        id: `season-${start + index}`,
        league_id: LEAGUE,
        season: 'Spring 2027',
        home_team_id: rowId(600),
        away_team_id: rowId(601),
        field_id: null,
        scheduled_at: '2027-03-01T14:00:00.000Z',
        ends_at: '2027-03-01T16:00:00.000Z',
      }));
    const { db, calls } = scheduleFixture({
      draft: {},
      overrides: {
        'league_games.select': (call) =>
          call.filters.season ? { data: page(0, 1001) } : { data: [] },
      },
    });
    const result = await loadScheduleDraft(db, 'u1', { leagueId: LEAGUE });
    expect(result.ok).toBe(true);
    const seasonCalls = calls.filter(
      (call) => call.table === 'league_games' && call.filters.season,
    );
    expect(seasonCalls.map((call) => call.range)).toEqual([
      [0, 999],
      [1000, 1999],
      [1001, 2000],
    ]);
    const fieldCall = calls.find((call) => call.table === 'league_games' && call.filters.field_id);
    expect(fieldCall?.filters).toMatchObject({ 'scheduled_at<': expect.any(String) });
  });

  it('should read every booked game when the server returns at most 400 rows a request', async () => {
    const rows = Array.from({ length: 1001 }, (_, index) => ({
      id: `season-${index}`,
      league_id: LEAGUE,
      season: 'Spring 2027',
      home_team_id: rowId(600),
      away_team_id: rowId(601),
      field_id: null,
      scheduled_at: '2027-03-01T14:00:00.000Z',
      ends_at: '2027-03-01T16:00:00.000Z',
    }));
    const { db, calls } = scheduleFixture({
      draft: {},
      rowCap: 400,
      overrides: {
        'league_games.select': (call) => (call.filters.season ? { data: rows } : { data: [] }),
      },
    });
    expect((await loadScheduleDraft(db, 'u1', { leagueId: LEAGUE })).ok).toBe(true);
    const offsets = calls
      .filter((call) => call.table === 'league_games' && call.filters.season)
      .map((call) => call.range?.[0]);
    expect(offsets).toEqual([0, 400, 800, 1001]);
  });
});
