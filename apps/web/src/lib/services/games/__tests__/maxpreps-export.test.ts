import JSZip from 'jszip';
import { Feature } from '@baseball/shared';
import { fakeDb, type FakeResult } from '../../__tests__/fake-db';
import {
  buildMaxPrepsGameExport,
  buildMaxPrepsSeasonExport,
  loadMaxPrepsGame,
  loadMaxPrepsSeason,
} from '../maxpreps-export';

const mockLoadGameStats = jest.fn();
const mockLoadTeamFeatures = jest.fn();
const mockReportError = jest.fn();
jest.mock('@/lib/game-stats/load-game-stats', () => ({
  loadGameStats: (_db: unknown, gameId: string) => mockLoadGameStats(gameId),
}));
jest.mock('@/lib/features/effective-features', () => ({
  loadTeamFeatures: (_db: unknown, teamId: string) => mockLoadTeamFeatures(teamId),
}));
jest.mock('@/lib/errors/report-error', () => ({ reportError: (...args: unknown[]) => mockReportError(...args) }));

const TEAM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SEASON = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OLD_SEASON = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb0';
const gameId = (n: number) => `11111111-1111-4111-8111-11111111111${n}`;

const gameRow = (n: number, over: Record<string, unknown> = {}) => ({
  id: gameId(n), team_id: TEAM, status: 'completed', opponent_name: 'St. Mary’s',
  scheduled_at: `2027-03-1${n}T23:30:00.000Z`, time_zone: 'America/Chicago', ...over,
});

const batter = (playerId: string, over: Record<string, unknown> = {}) => ({
  playerId, playerName: `${playerId} Player`, atBats: 3, runs: 1, hits: 1, doubles: 0, triples: 0, homeRuns: 0, rbi: 0,
  sacrificeFlies: 0, sacrificeHits: 0, walks: 0, strikeouts: 1, hitByPitch: 0, ...over,
});
const pitcher = (playerId: string, over: Record<string, unknown> = {}) => ({
  playerId, playerName: `${playerId} Player`, inningsPitchedOuts: 20, totalPitches: 90, totalPAs: 31, battersFaced: 28, hitsAllowed: 4, runsAllowed: 2,
  earnedRunsAllowed: 1, walksAllowed: 3, strikeouts: 9, hitBatters: 0, wildPitches: 1, ...over,
});
const roster = (jerseys: Record<string, number | null>) =>
  Object.entries(jerseys).map(([id, jerseyNumber]) => ({ id, firstName: id, lastName: 'Player', jerseyNumber, wearsNumberNow: false }));

function bundle(over: Record<string, unknown> = {}) {
  return {
    ourBatting: [batter('ann')], ourPitching: [pitcher('bo')],
    ourFielding: [{ playerId: 'ann', playerName: 'ann Player', position: 'SS', putouts: 1, assists: 2, errors: 0 }],
    baserunning: {}, importedPitching: {}, roster: roster({ ann: 12, bo: 7 }), ...over,
  };
}

function setup(role: string | null, results: Record<string, FakeResult> = {}) {
  return fakeDb({
    'user_profiles.select': { data: { is_platform_admin: false } },
    'team_members.select': { data: role ? { role } : null },
    'games.select': { data: gameRow(1) },
    'seasons.select': { data: [{ id: SEASON, name: 'Spring 2027', is_active: true }, { id: OLD_SEASON, name: 'Fall 2026', is_active: false }] },
    ...results,
  }).db;
}

/** A game file's rows by jersey number, as field name to value. */
function parse(text: string): Record<string, Record<string, string>> {
  const [header = '', ...lines] = text.split('\r\n');
  const fields = header.split('|');
  return Object.fromEntries(lines.map((line) => [line.split('|')[0], Object.fromEntries(line.split('|').map((v, i) => [fields[i], v]))]));
}

async function gameText(over: Record<string, unknown> = {}): Promise<string> {
  mockLoadGameStats.mockResolvedValue(bundle(over));
  const result = await buildMaxPrepsGameExport(setup('head_coach'), 'coach', { gameId: gameId(1) });
  if (!result.ok) throw new Error(result.error);
  return result.data.text;
}

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.MAXPREPS_STAT_SUPPLIER_ID;
  mockLoadTeamFeatures.mockResolvedValue(new Set([Feature.MAXPREPS_EXPORT]));
  mockLoadGameStats.mockResolvedValue(bundle());
});

describe('who may export', () => {
  it.each(['head_coach', 'assistant_coach', 'athletic_director'])('should let a %s download the file', async (role) => {
    const result = await buildMaxPrepsGameExport(setup(role), 'coach', { gameId: gameId(1) });
    expect(result).toMatchObject({ ok: true, data: { filename: 'import.txt' } });
  });

  it.each(['player', 'parent', 'scorekeeper'])('should refuse a %s', async (role) => {
    const db = setup(role);
    expect(await buildMaxPrepsGameExport(db, 'member', { gameId: gameId(1) })).toMatchObject({ ok: false, code: 'forbidden' });
    expect(await buildMaxPrepsSeasonExport(db, 'member', { teamId: TEAM })).toMatchObject({ ok: false, code: 'forbidden' });
    expect(mockLoadGameStats).not.toHaveBeenCalled();
  });

  it('should hide the game and the team from a stranger', async () => {
    expect(await loadMaxPrepsGame(setup(null), 'stranger', { gameId: gameId(1) })).toMatchObject({ ok: false, code: 'not_found' });
    expect(await loadMaxPrepsSeason(setup(null), 'stranger', { teamId: TEAM })).toMatchObject({ ok: false, code: 'not_found' });
    expect(mockLoadTeamFeatures).not.toHaveBeenCalled();
  });

  it("should refuse a team whose plan doesn't include it", async () => {
    mockLoadTeamFeatures.mockResolvedValue(new Set());
    const refusal = { ok: false, code: 'forbidden', error: "This team's plan doesn't include MaxPreps export." };
    const db = setup('head_coach');
    expect(await buildMaxPrepsGameExport(db, 'coach', { gameId: gameId(1) })).toEqual(refusal);
    expect(await loadMaxPrepsGame(db, 'coach', { gameId: gameId(1) })).toEqual(refusal);
    expect(await buildMaxPrepsSeasonExport(db, 'coach', { teamId: TEAM })).toEqual(refusal);
    expect(await loadMaxPrepsSeason(db, 'coach', { teamId: TEAM })).toEqual(refusal);
    expect(mockLoadGameStats).not.toHaveBeenCalled();
  });
});

describe("one game's file", () => {
  it("should put a player's batting, fielding and pitching on one line", async () => {
    const rows = parse(await gameText({
      ourPitching: [pitcher('ann')], baserunning: { ann: { sb: 2, cs: 1 } },
    }));
    expect(Object.keys(rows)).toEqual(['12']);
    expect(rows['12']).toMatchObject({
      AtBats: '3', Singles: '1', StolenBase: '2', StolenBaseAttempts: '3', PutOuts: '1', Assists: '2',
      InningsPitched: '6', PartialInningPitched: '2', NumberOfPitches: '90', BattersFaced: '28',
    });
  });

  it('should take pitch counts from a GameChanger import, whose plays have none', async () => {
    const rows = parse(await gameText({
      ourPitching: [pitcher('bo', { totalPitches: 0, battersFaced: undefined })], importedPitching: { bo: { pitches: 88, battersFaced: 27 } },
    }));
    expect(rows['7']).toMatchObject({ NumberOfPitches: '88', BattersFaced: '27' });
  });

  it('should leave the pitch count out when no pitches were recorded', async () => {
    expect(await gameText({ ourPitching: [pitcher('bo', { totalPitches: 0, battersFaced: undefined })] })).not.toMatch(/NumberOfPitches|BattersFaced/);
  });

  it('should leave out chances at a position nobody was assigned to', async () => {
    const chances = { playerId: '__POS__5', playerName: 'Position 3B', position: '3B', putouts: 0, assists: 3, errors: 0 };
    expect(await gameText({ ourFielding: [chances] })).not.toContain('Assists');
  });

  it("should leave a guest out without calling him one of ours", async () => {
    mockLoadGameStats.mockResolvedValue(bundle({
      ourFielding: [{ playerId: 'guest', playerName: 'Vic Guest', position: 'SS', putouts: 0, assists: 1, errors: 0 }],
    }));
    const result = await loadMaxPrepsGame(setup('head_coach'), 'coach', { gameId: gameId(1) });
    expect(result).toMatchObject({ ok: true, data: { playerCount: 2, missingJersey: [] } });
  });

  it('should keep a pinch runner whose only play was being caught stealing', async () => {
    const rows = parse(await gameText({ baserunning: { cy: { sb: 0, cs: 1 } }, roster: roster({ ann: 12, bo: 7, cy: 3 }) }));
    expect(rows['3']).toMatchObject({ StolenBase: '0', StolenBaseAttempts: '1', AtBats: '' });
  });

  it('should start with the supplier id when one is configured', async () => {
    process.env.MAXPREPS_STAT_SUPPLIER_ID = '0123456789abcdef0123456789abcdef';
    expect((await gameText()).split('\r\n')[0]).toBe('0123456789abcdef0123456789abcdef');
  });
});

describe('games that cannot be exported', () => {
  const refusalFor = async (stats: Record<string, unknown>, game: Record<string, unknown> = {}) => {
    mockLoadGameStats.mockResolvedValue(bundle(stats));
    const db = setup('head_coach', { 'games.select': { data: gameRow(1, game) } });
    const page = await loadMaxPrepsGame(db, 'coach', { gameId: gameId(1) });
    const file = await buildMaxPrepsGameExport(db, 'coach', { gameId: gameId(1) });
    if (!page.ok || file.ok) throw new Error('expected the page to load and the download to be refused');
    // The page and the download give the same reason.
    expect(file).toEqual({ ok: false, code: 'conflict', error: page.data.refusal });
    return page.data;
  };

  it('should refuse a game that has not finished', async () => {
    expect((await refusalFor({}, { status: 'in_progress' })).refusal).toBe('Finish the game before exporting it to MaxPreps.');
    expect(mockLoadGameStats).not.toHaveBeenCalled();
  });

  it('should refuse a game with no player stats', async () => {
    const { refusal } = await refusalFor({ ourBatting: [], ourPitching: [], ourFielding: [] });
    expect(refusal).toBe('This game has no player stats to export.');
  });

  it('should refuse a game where two players share a number, naming them', async () => {
    const { refusal } = await refusalFor({ roster: roster({ ann: 12, bo: 12 }) });
    expect(refusal).toBe(
      'ann Player and bo Player have the same number, #12. MaxPreps matches players by number, so change one on the roster first.',
    );
  });

  it('should refuse a game where nobody has a number, naming the players', async () => {
    const page = await refusalFor({ roster: roster({ ann: null, bo: null }) });
    expect(page).toMatchObject({
      refusal: 'No player in this game has a jersey number. Add numbers on the roster first.', missingJersey: ['ann Player', 'bo Player'],
    });
  });

  it('should name a player left out for want of a number, and export the rest', async () => {
    mockLoadGameStats.mockResolvedValue(bundle({ roster: roster({ ann: 12, bo: null }) }));
    const result = await loadMaxPrepsGame(setup('head_coach'), 'coach', { gameId: gameId(1) });
    expect(result).toMatchObject({ ok: true, data: { playerCount: 1, missingJersey: ['bo Player'], refusal: null } });
  });

  it("should leave out a former player whose number belongs to someone else now, naming both", async () => {
    const cy = { id: 'cy', firstName: 'Cy', lastName: 'New', jerseyNumber: 12, wearsNumberNow: true };
    mockLoadGameStats.mockResolvedValue(bundle({ roster: [...roster({ ann: 12, bo: 7 }), cy] }));
    const db = setup('head_coach');
    const page = await loadMaxPrepsGame(db, 'coach', { gameId: gameId(1) });
    expect(page).toMatchObject({
      ok: true,
      data: { playerCount: 1, refusal: null, reassignedJerseys: [{ jerseyNumber: 12, name: 'ann Player', wornBy: 'Cy New' }] },
    });
    const file = await buildMaxPrepsGameExport(db, 'coach', { gameId: gameId(1) });
    if (!file.ok) throw new Error(file.error);
    expect(Object.keys(parse(file.data.text))).toEqual(['7']);
  });

  it('should refuse a game when every number is worn by someone else now', async () => {
    const wearer = (id: string, jerseyNumber: number) => ({ id, firstName: id, lastName: 'New', jerseyNumber, wearsNumberNow: true });
    const { refusal } = await refusalFor({ roster: [...roster({ ann: 12, bo: 7 }), wearer('cy', 12), wearer('di', 7)] });
    expect(refusal).toBe("No player in this game can be matched on MaxPreps: other players wear their numbers now.");
  });

  it('should report a failed stat read and answer without its details', async () => {
    mockLoadGameStats.mockRejectedValue(new Error('column missing'));
    const result = await buildMaxPrepsGameExport(setup('head_coach'), 'coach', { gameId: gameId(1) });
    expect(result).toEqual({ ok: false, code: 'failed', error: "Couldn't load the stats for MaxPreps. Please try again." });
    expect(mockReportError).toHaveBeenCalledWith('games.maxpreps-export', expect.any(Error), { userId: 'coach', gameId: gameId(1) });
  });
});

describe("a season's files", () => {
  const seasonDb = (games: unknown[]) => setup('head_coach', { 'games.select': { data: games } });
  const filesIn = async (db: ReturnType<typeof setup>, input: Record<string, unknown> = { teamId: TEAM }) => {
    const result = await buildMaxPrepsSeasonExport(db, 'coach', input);
    if (!result.ok) throw new Error(result.error);
    const zip = await JSZip.loadAsync(result.data.content);
    return { filename: result.data.filename, files: Object.values(zip.files).filter((f) => !f.dir).map((f) => f.name) };
  };

  it('should put each game in a folder named by its local date and opponent, every file named import.txt', async () => {
    // 23:30 UTC on the 14th is still the 14th in Chicago; 03:00 UTC on the 15th is too.
    const { filename, files } = await filesIn(seasonDb([gameRow(5, { scheduled_at: '2027-03-15T03:00:00.000Z', opponent_name: 'Lions' }), gameRow(4)]));
    expect(filename).toBe('maxpreps-spring-2027.zip');
    expect(files).toEqual(['2027-03-14-vs-st-mary-s/import.txt', '2027-03-14-vs-lions/import.txt']);
  });

  it('should keep both games of a doubleheader', async () => {
    const { files } = await filesIn(seasonDb([gameRow(2, { scheduled_at: '2027-03-11T20:00:00.000Z' }), gameRow(1, { scheduled_at: '2027-03-11T17:00:00.000Z' })]));
    expect(files).toEqual(['2027-03-11-vs-st-mary-s/import.txt', '2027-03-11-vs-st-mary-s-game-2/import.txt']);
  });

  it('should keep a game whose own folder name another game was numbered into', async () => {
    const at = (hour: number, opponent_name: string, n: number) =>
      gameRow(n, { scheduled_at: `2027-03-11T${hour}:00:00.000Z`, opponent_name });
    const { files } = await filesIn(seasonDb([at(23, 'Eagles Game 2', 3), at(20, 'Eagles', 2), at(17, 'Eagles', 1)]));
    expect(files).toHaveLength(3);
    expect(new Set(files).size).toBe(3);
  });

  it('should leave out a game that cannot be exported and say why on the page', async () => {
    mockLoadGameStats.mockImplementation(async (id: string) =>
      id === gameId(1) ? bundle({ ourBatting: [], ourPitching: [], ourFielding: [] }) : bundle());
    const db = seasonDb([gameRow(2), gameRow(1)]);
    expect((await filesIn(db)).files).toHaveLength(1);
    const page = await loadMaxPrepsSeason(db, 'coach', { teamId: TEAM });
    if (!page.ok) throw new Error(page.error);
    expect(page.data.seasonId).toBe(SEASON);
    expect(page.data.games.map((g) => g.refusal)).toEqual([null, 'This game has no player stats to export.']);
  });

  it('should refuse a season with nothing to export, and a season of another team', async () => {
    expect(await buildMaxPrepsSeasonExport(seasonDb([]), 'coach', { teamId: TEAM }))
      .toEqual({ ok: false, code: 'conflict', error: 'No finished game in this season can be exported yet.' });
    const other = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    expect(await buildMaxPrepsSeasonExport(seasonDb([gameRow(1)]), 'coach', { teamId: TEAM, seasonId: other }))
      .toMatchObject({ ok: false, code: 'not_found' });
  });

  it('should read only finished games of the season asked for', async () => {
    const { db, calls } = fakeDb({
      'user_profiles.select': { data: null }, 'team_members.select': { data: { role: 'head_coach' } },
      'seasons.select': { data: [{ id: SEASON, name: 'Spring 2027', is_active: true }, { id: OLD_SEASON, name: 'Fall 2026', is_active: false }] },
      'games.select': { data: [] },
    });
    await loadMaxPrepsSeason(db, 'coach', { teamId: TEAM, seasonId: OLD_SEASON });
    expect(calls.find((c) => c.table === 'games')?.filters).toEqual({ team_id: TEAM, status: 'completed', season_id: OLD_SEASON });
  });
});
