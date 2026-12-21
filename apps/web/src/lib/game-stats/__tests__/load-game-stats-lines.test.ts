import { fakeDb, type FakeCall } from '@/lib/services/__tests__/fake-db';
import { loadGameStats } from '../load-game-stats';

/** Who gets a line in a played game's box score, and what fielders are credited with. */

const GAME = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TEAM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

type Row = Record<string, unknown>;
const player = (id: string, jersey_number: number, extra: Row = {}) =>
  ({ id, first_name: id, last_name: 'Player', jersey_number, is_active: true, is_guest_only: false, ...extra });
const starter = (player_id: string, batting_order: number, starting_position: string, is_guest = false) => ({
  player_id, batting_order, starting_position, is_guest,
  players: { id: player_id, first_name: player_id, last_name: 'Player', jersey_number: batting_order },
});

const LINEUP = [
  starter('pitcher', 1, 'pitcher'), starter('catcher', 2, 'catcher'), starter('first', 3, 'first_base'),
  starter('second', 4, 'second_base'), starter('short', 5, 'shortstop'),
];

/** Our game at home: the top half is the opponent's, the bottom ours. */
function playedLog(plays: Array<[half: 'top' | 'bottom', type: string, payload: Row]>): Row[] {
  const start = { event_type: 'game_start', is_top_of_inning: true, payload: { homeLineupPitcherId: 'pitcher' } };
  return [start, ...plays.map(([half, event_type, payload]) => ({ event_type, is_top_of_inning: half === 'top', payload }))]
    .map((event, index) => ({ id: `e${index}`, game_id: GAME, sequence_number: index + 1, inning: 1, ...event }));
}

function load(events: Row[], { onTeam, elsewhere = [], lineup = LINEUP, worn = [] }: { onTeam: Array<string | Row>; elsewhere?: Row[]; lineup?: Row[]; worn?: Row[] }) {
  const { db } = fakeDb({
    'games.select': {
      data: {
        id: GAME, team_id: TEAM, opponent_name: 'Eagles', location_type: 'home', neutral_home_team: null,
        status: 'completed', home_score: 0, away_score: 0, season_id: null, opponent_team_id: null,
        scheduled_at: '2026-11-20T23:00:00Z', time_zone: 'UTC', league_game_id: null, result_source: null,
      },
    },
    'game_lineups.select': { data: lineup },
    'game_events.select': { data: events },
    'players.select': (call: FakeCall) => ({
      data: call.filters.team_id
        ? onTeam.map((p, i) => (typeof p === 'string' ? player(p, i + 1) : p))
        : elsewhere.filter((p) => (call.filters.id as string[]).includes(p.id as string)),
    }),
    'player_team_memberships.select': { data: worn },
    'teams.select': { data: { name: 'Huskies' } },
  });
  return loadGameStats(db, GAME);
}

const EVERYONE = LINEUP.map((row) => row.player_id);

describe('loadGameStats: who has a batting line', () => {
  it('should keep a courtesy runner who scored without batting', async () => {
    const bundle = await load(playedLog([
      ['bottom', 'hit', { batterId: 'catcher', hitType: 'triple' }],
      ['bottom', 'substitution', { substitutionType: 'courtesy_runner', inPlayerId: 'runner', outPlayerId: 'catcher' }],
      ['bottom', 'hit', { batterId: 'first', hitType: 'single' }],
    ]), { onTeam: [...EVERYONE, 'runner'] });

    const runs = Object.fromEntries((bundle?.ourBatting ?? []).map((s) => [s.playerId, s.runs]));
    expect(runs).toEqual({ catcher: 0, first: 0, runner: 1 });
  });

  it('should keep the lines of a starter and a reliever who have since left the team', async () => {
    const bundle = await load(playedLog([
      ['top', 'strikeout', { pitcherId: 'pitcher' }],
      ['top', 'pitching_change', { newPitcherId: 'reliever' }],
      ['top', 'strikeout', { pitcherId: 'reliever' }],
      ['bottom', 'hit', { batterId: 'second', hitType: 'double' }],
    ]), { onTeam: ['pitcher', 'catcher', 'first', 'short'], elsewhere: [player('second', 14), player('reliever', 21)],
      // Newest first: the reliever left, came back with a new number and left again.
      worn: [{ player_id: 'reliever', jersey_number: 8 }, { player_id: 'reliever', jersey_number: 5 }],
    });

    expect(bundle?.ourBatting).toEqual([expect.objectContaining({ playerId: 'second', playerName: 'second Player', doubles: 1 })]);
    expect(bundle?.ourPitching.map((s) => [s.playerId, s.inningsPitchedOuts])).toEqual([['pitcher', 1], ['reliever', 1]]);
    expect(bundle?.roster).toContainEqual({ id: 'reliever', firstName: 'reliever', lastName: 'Player', jerseyNumber: 8, wearsNumberNow: false });
    // No number on record here: his new team's must not stand in for it.
    expect(bundle?.roster.find((p) => p.id === 'second')?.jerseyNumber).toBeNull();
  });

  it("should keep a deactivated player's number, which his player record loses", async () => {
    const bundle = await load(playedLog([['bottom', 'hit', { batterId: 'catcher', hitType: 'single' }]]), {
      onTeam: ['pitcher', player('catcher', 0, { jersey_number: null })], worn: [{ player_id: 'catcher', jersey_number: 9 }],
    });
    expect(bundle?.roster.find((p) => p.id === 'catcher')).toMatchObject({ jerseyNumber: 9, wearsNumberNow: false });
    expect(bundle?.roster.find((p) => p.id === 'pitcher')).toMatchObject({ jerseyNumber: 1, wearsNumberNow: true });
  });

  it('should leave guests out', async () => {
    const bundle = await load(playedLog([
      ['bottom', 'hit', { batterId: 'visitor', hitType: 'single' }],
      ['bottom', 'substitution', { substitutionType: 'lineup_extension', inPlayerId: 'late' }],
      ['bottom', 'hit', { batterId: 'late', hitType: 'single' }],
    ]), {
      onTeam: EVERYONE,
      lineup: [...LINEUP, starter('visitor', 6, 'left_field', true)],
      elsewhere: [player('visitor', 30), player('late', 31, { is_guest_only: true })],
    });
    expect(bundle?.ourBatting).toEqual([]);
  });
});

describe('loadGameStats: fielding credit', () => {
  const line = async (plays: Parameters<typeof playedLog>[0]) => {
    const bundle = await load(playedLog(plays), { onTeam: [...EVERYONE, 'sub'] });
    return Object.fromEntries((bundle?.ourFielding ?? []).map((f) => [f.playerId, [f.putouts, f.assists, f.errors]]));
  };

  it('should credit the middle fielder of a 6-4-3 double play with a putout and an assist', async () => {
    expect(await line([['top', 'double_play', { pitcherId: 'pitcher', fieldingSequence: [6, 4, 3] }]]))
      .toEqual({ short: [0, 1, 0], second: [1, 1, 0], first: [1, 0, 0] });
  });

  it('should credit the catcher with the putout of an automatic out', async () => {
    expect(await line([['top', 'automatic_out', { pitcherId: 'pitcher', fieldingSequence: [2] }]])).toEqual({ catcher: [1, 0, 0] });
  });

  it('should credit a dropped third strike thrown to first', async () => {
    expect(await line([['top', 'dropped_third_strike', { outcome: 'thrown_out', fieldingSequence: [2, 3] }]]))
      .toEqual({ catcher: [0, 1, 0], first: [1, 0, 0] });
  });

  it('should credit outs on the bases from the recorded throws, and nobody without any', async () => {
    expect(await line([
      ['top', 'caught_stealing', { runnerId: 'o1', fromBase: 1, fieldingSequence: [2, 6] }],
      ['top', 'pickoff_attempt', { runnerId: 'o2', base: 1, outcome: 'out', fieldingSequence: [1, 3] }],
      ['top', 'rundown', { runnerId: 'o3', startBase: 1, outcome: 'out', throwSequence: [3, 4] }],
      ['top', 'caught_stealing', { runnerId: 'o4', fromBase: 1 }],
    ])).toEqual({ catcher: [0, 1, 0], short: [1, 0, 0], pitcher: [0, 1, 0], first: [1, 1, 0], second: [1, 0, 0] });
  });

  it('should credit each fielder one assist on a rundown, however many throws he made', async () => {
    expect(await line([['top', 'rundown', { runnerId: 'o1', startBase: 1, outcome: 'out', throwSequence: [3, 6, 3, 6] }]]))
      .toEqual({ first: [0, 1, 0], short: [1, 1, 0] });
    expect(await line([['top', 'caught_stealing', { runnerId: 'o1', fromBase: 1, fieldingSequence: [2, 3, 6, 3] }]]))
      .toEqual({ catcher: [0, 1, 0], first: [1, 1, 0], short: [0, 1, 0] });
  });

  it('should credit a substitute who took over a position without the scorer naming it', async () => {
    expect(await line([
      ['top', 'substitution', { substitutionType: 'defensive', inPlayerId: 'sub', outPlayerId: 'short' }],
      ['top', 'out', { fieldingSequence: [6, 3] }],
    ])).toEqual({ sub: [0, 1, 0], first: [1, 0, 0] });
  });

  it('should credit a corrected out to whoever fielded when it happened', async () => {
    const log = playedLog([
      ['top', 'out', { fieldingSequence: [5, 3] }],
      ['top', 'substitution', { substitutionType: 'defensive', inPlayerId: 'sub', outPlayerId: 'short', newPosition: 'SS' }],
      ['top', 'event_voided', { voidedEventId: 'e1' }],
      ['top', 'out', { fieldingSequence: [6, 3], insertAfterSequence: 2 }],
    ]);
    const bundle = await load(log, { onTeam: [...EVERYONE, 'sub'] });
    expect(bundle?.ourFielding.map((f) => [f.playerId, f.assists])).toEqual(expect.arrayContaining([['short', 1]]));
    expect(bundle?.ourFielding.some((f) => f.playerId === 'sub')).toBe(false);
  });

  it('should charge an error that let a runner move up', async () => {
    expect(await line([['top', 'baserunner_advance', { runnerId: 'o1', fromBase: 1, toBase: 2, reason: 'error', errorBy: 2 }]]))
      .toEqual({ catcher: [0, 0, 1] });
  });

  it('should follow a player who changes position', async () => {
    expect(await line([
      ['top', 'substitution', { substitutionType: 'position_change', inPlayerId: 'second', outPlayerId: 'second', newPosition: 'SS' }],
      ['top', 'out', { fieldingSequence: [6] }],
      ['top', 'out', { fieldingSequence: [4] }],
    ])).toEqual({ second: [1, 0, 0], __POS__4: [1, 0, 0] });
  });
});
