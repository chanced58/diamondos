import { startLeagueSeason } from '../league-seasons';
import { fakeDb, type FakeCall, type FakeResult } from '../../__tests__/fake-db';
import { recomputeLeagueSnapshot } from '@/lib/league-snapshot/recompute';

jest.mock('@/lib/league-snapshot/recompute', () => ({ recomputeLeagueSnapshot: jest.fn() }));
jest.mock('@/lib/errors/report-error', () => ({ reportError: jest.fn() }));

const LEAGUE = '11111111-1111-4111-8111-111111111111';
const OTHER_LEAGUE = '22222222-2222-4222-8222-222222222222';
const INPUT = { leagueId: LEAGUE, term: 'Fall', year: 2026 };

const staff = (role: string | null): FakeResult => ({
  data: role ? { role, leagues: { id: LEAGUE, name: 'Metro League' } } : null,
});

interface SeasonRow { id: string; team_id: string; name: string; is_active: boolean }

/** The league's members, their other leagues and their seasons, as the service reads them. */
function leagueDb(options: {
  role?: string | null;
  members?: Array<{ team_id: string | null; name: string }>;
  otherLeagues?: Array<{ team_id: string; name: string; current_season: string | null }>;
  seasons?: SeasonRow[];
  insertFailsFor?: string;
  /** The team's active season as a fresh read just before the switch sees it, when it differs from the first read. */
  activeNow?: Record<string, string>;
  extra?: Record<string, FakeResult | ((call: FakeCall) => FakeResult)>;
}) {
  const members = options.members ?? [
    { team_id: 't1', name: 'Hawks' },
    { team_id: 't2', name: 'Owls' },
  ];
  const seasons = options.seasons ?? [];
  let inserted = 0;
  return fakeDb({
    'league_staff.select': staff(options.role === undefined ? 'league_admin' : options.role),
    'league_members.select': (call: FakeCall) =>
      call.filters.league_id
        ? { data: members.map((m) => ({ team_id: m.team_id, teams: m.team_id ? { name: m.name } : null })) }
        : {
            data: [
              ...members.flatMap((m) => (m.team_id ? [{ league_id: LEAGUE, team_id: m.team_id, leagues: { name: 'Metro League', current_season: 'Spring 2026' } }] : [])),
              ...(options.otherLeagues ?? []).map((o) => ({
                league_id: OTHER_LEAGUE,
                team_id: o.team_id,
                leagues: { name: o.name, current_season: o.current_season },
              })),
            ],
          },
    'seasons.select': (call: FakeCall) => {
      // Like the server, a read without a range returns at most 1000 rows.
      if (Array.isArray(call.filters.team_id)) return { data: call.range ? seasons : seasons.slice(0, 1000) };
      if (call.filters.is_active === true) {
        const teamId = call.filters.team_id as string;
        const name = options.activeNow?.[teamId] ?? seasons.find((s) => s.team_id === teamId && s.is_active)?.name;
        return { data: name ? [{ name }] : [] };
      }
      if (call.filters.id) {
        const row = seasons.find((s) => s.id === call.filters.id);
        return { data: row ? { id: row.id, is_active: row.is_active } : { id: call.filters.id, is_active: false } };
      }
      const row = seasons.find((s) => s.team_id === call.filters.team_id && s.name === call.filters.name);
      return { data: row ? { id: row.id } : null };
    },
    'seasons.insert': (call: FakeCall) => {
      const payload = call.payload as { team_id: string };
      if (payload.team_id === options.insertFailsFor) return { error: { message: 'insert failed' } };
      inserted++;
      return { data: { id: `new-${payload.team_id}-${inserted}` } };
    },
    'seasons.update': { data: [] },
    'games.update': { data: [] },
    'leagues.update': {},
    ...options.extra,
  });
}

const writes = (calls: FakeCall[], table: string, op: string) => calls.filter((c) => c.table === table && c.op === op);

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('startLeagueSeason', () => {
  it('should refuse a league manager', async () => {
    const { db, calls } = leagueDb({ role: 'league_manager' });
    expect(await startLeagueSeason(db, 'u1', INPUT)).toMatchObject({ ok: false, code: 'forbidden' });
    expect(writes(calls, 'leagues', 'update')).toHaveLength(0);
  });

  it('should admit a platform admin', async () => {
    const { db } = leagueDb({
      role: null,
      extra: {
        'user_profiles.select': { data: { is_platform_admin: true } },
        'leagues.select': { data: { id: LEAGUE, name: 'Metro League' } },
      },
    });
    expect(await startLeagueSeason(db, 'admin', INPUT)).toMatchObject({ ok: true });
  });

  it('should refuse a term outside the choices', async () => {
    const { db } = leagueDb({});
    expect(await startLeagueSeason(db, 'u1', { ...INPUT, term: 'Autumn' })).toMatchObject({ ok: false, code: 'invalid' });
  });

  it("should create and activate the season on every member team and set the league's current season", async () => {
    const { db, calls } = leagueDb({});
    expect(await startLeagueSeason(db, 'u1', INPUT)).toEqual({
      ok: true,
      data: { season: 'Fall 2026', switched: ['Hawks', 'Owls'], notSwitched: [], failed: [] },
    });
    expect(writes(calls, 'seasons', 'insert').map((c) => c.payload)).toEqual([
      expect.objectContaining({ team_id: 't1', name: 'Fall 2026', start_date: '2026-09-01', end_date: '2026-11-30' }),
      expect.objectContaining({ team_id: 't2', name: 'Fall 2026' }),
    ]);
    // The new seasons take in their teams' games in their dates that have none.
    expect(writes(calls, 'games', 'update')).toHaveLength(2);
    expect(writes(calls, 'leagues', 'update')).toEqual([
      expect.objectContaining({ payload: { current_season: 'Fall 2026' }, filters: { id: LEAGUE } }),
    ]);
    expect(recomputeLeagueSnapshot).toHaveBeenCalledWith(db, LEAGUE, 'Fall 2026');
  });

  it('should be idempotent when run again for the same season', async () => {
    const { db, calls } = leagueDb({
      seasons: [
        { id: 's1', team_id: 't1', name: 'Fall 2026', is_active: true },
        { id: 's2', team_id: 't2', name: 'Fall 2026', is_active: false },
      ],
    });
    expect(await startLeagueSeason(db, 'u1', INPUT)).toMatchObject({ ok: true, data: { switched: ['Hawks', 'Owls'], failed: [] } });
    expect(writes(calls, 'seasons', 'insert')).toHaveLength(0);
  });

  it('should attach games on a retry after the season was created', async () => {
    // The first run made the season but failed to attach its games.
    const { db, calls } = leagueDb({
      members: [{ team_id: 't1', name: 'Hawks' }],
      seasons: [{ id: 's1', team_id: 't1', name: 'Fall 2026', is_active: false }],
    });
    await startLeagueSeason(db, 'u1', INPUT);
    expect(writes(calls, 'games', 'update')).toEqual([
      expect.objectContaining({ payload: { season_id: 's1' }, filters: expect.objectContaining({ team_id: 't1', 'season_id is': null }) }),
    ]);
  });

  it("should leave a team in another league's current season and report it", async () => {
    const { db, calls } = leagueDb({
      otherLeagues: [{ team_id: 't2', name: 'Summer League', current_season: 'Summer 2026' }],
      seasons: [{ id: 's-owls-summer', team_id: 't2', name: 'Summer 2026', is_active: true }],
    });
    expect(await startLeagueSeason(db, 'u1', INPUT)).toMatchObject({
      ok: true,
      data: { switched: ['Hawks'], notSwitched: [{ teamName: 'Owls', otherLeagueName: 'Summer League' }], failed: [] },
    });
    // Owls still get the season, but their active season isn't touched.
    expect(writes(calls, 'seasons', 'insert').map((c) => (c.payload as { team_id: string }).team_id)).toEqual(['t1', 't2']);
    expect(writes(calls, 'seasons', 'update').some((c) => c.filters.team_id === 't2')).toBe(false);
  });

  it('should report a failed team and still set the current season', async () => {
    const { db, calls } = leagueDb({ insertFailsFor: 't2' });
    expect(await startLeagueSeason(db, 'u1', INPUT)).toMatchObject({
      ok: true,
      data: { switched: ['Hawks'], failed: ['Owls'] },
    });
    expect(writes(calls, 'leagues', 'update')).toHaveLength(1);
  });

  it('should skip opponent-team members', async () => {
    const { db, calls } = leagueDb({ members: [{ team_id: 't1', name: 'Hawks' }, { team_id: null, name: 'Bears' }] });
    expect(await startLeagueSeason(db, 'u1', INPUT)).toMatchObject({ ok: true, data: { switched: ['Hawks'] } });
    expect(writes(calls, 'seasons', 'insert')).toHaveLength(1);
  });

  it('should answer failed when the current season cannot be saved', async () => {
    const { db } = leagueDb({ extra: { 'leagues.update': { error: { message: 'down' } } } });
    expect(await startLeagueSeason(db, 'u1', INPUT)).toMatchObject({ ok: false, code: 'failed' });
  });

  it('should read every season past the row cap before deciding holds', async () => {
    const filler = Array.from({ length: 1000 }, (_, i) => ({ id: `f${i}`, team_id: 't1', name: `Old ${i}`, is_active: false }));
    const { db, calls } = leagueDb({
      otherLeagues: [{ team_id: 't2', name: 'Summer League', current_season: 'Summer 2026' }],
      seasons: [...filler, { id: 's-owls-summer', team_id: 't2', name: 'Summer 2026', is_active: true }],
      activeNow: {},
    });
    expect(await startLeagueSeason(db, 'u1', INPUT)).toMatchObject({
      ok: true,
      data: { notSwitched: [{ teamName: 'Owls', otherLeagueName: 'Summer League' }] },
    });
    expect(writes(calls, 'seasons', 'update').some((c) => c.filters.team_id === 't2')).toBe(false);
  });

  it('should report a team whose games could not be attached, and not switch it', async () => {
    const { db, calls } = leagueDb({ extra: { 'games.update': { error: { message: 'timeout' } } } });
    expect(await startLeagueSeason(db, 'u1', INPUT)).toMatchObject({
      ok: true,
      data: { switched: [], failed: ['Hawks', 'Owls'] },
    });
    expect(writes(calls, 'seasons', 'update')).toHaveLength(0);
  });

  it("should hold a team a coach moved onto another league's season during the run", async () => {
    const { db, calls } = leagueDb({
      otherLeagues: [{ team_id: 't2', name: 'Summer League', current_season: 'Summer 2026' }],
      seasons: [
        { id: 's-owls-spring', team_id: 't2', name: 'Spring 2026', is_active: true },
        { id: 's-owls-summer', team_id: 't2', name: 'Summer 2026', is_active: false },
      ],
      activeNow: { t2: 'Summer 2026' },
    });
    expect(await startLeagueSeason(db, 'u1', INPUT)).toMatchObject({
      ok: true,
      data: { switched: ['Hawks'], notSwitched: [{ teamName: 'Owls', otherLeagueName: 'Summer League' }] },
    });
    expect(writes(calls, 'seasons', 'update').some((c) => c.filters.team_id === 't2')).toBe(false);
  });
});
