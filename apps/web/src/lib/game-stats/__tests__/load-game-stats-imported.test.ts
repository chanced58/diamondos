import { fakeDb } from '@/lib/services/__tests__/fake-db';
import { computeFieldingStats } from '../derive';
import { loadGameStats } from '../load-game-stats';

const GAME = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const TEAM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PITCHER = '00000000-0000-4000-8000-000000000001';
const SHORTSTOP = '00000000-0000-4000-8000-000000000002';

const pitchingLine = {
  outs: 18, gamesStarted: 1, battersFaced: 24, pitches: 88, win: 1, loss: 0, save: 0,
  h: 4, r: 2, er: 1, bb: 2, so: 7, soLooking: 2, hbp: 0, hr: 0, wp: 1, bk: 0, sb: 0, cs: 0, pickoffs: 0,
};
const fieldingLine = (po: number, a: number, e: number) => ({
  po, a, e, dp: 0, tp: 0, pb: 0, catcherSb: 0, catcherCs: 0, catcherPickoffs: 0, catcherCi: 0, outsByPosition: {},
});

/** An imported GameChanger log: game start, summary, two player lines, game end. */
const importedLog = [
  { id: 'e1', game_id: GAME, sequence_number: 1, event_type: 'game_start', inning: 1, is_top_of_inning: true, payload: { imported: 'gamechanger' } },
  {
    id: 'e2', game_id: GAME, sequence_number: 2, event_type: 'imported_game_summary', inning: 1, is_top_of_inning: true,
    occurred_at: '2026-12-01T10:00:00Z',
    payload: { source: 'gamechanger', ourSide: 'home', ourRuns: 5, opponentRuns: 2, ourHits: 7, ourErrors: 1, opponentHits: 4, defensiveOuts: 21 },
  },
  {
    id: 'e3', game_id: GAME, sequence_number: 3, event_type: 'imported_player_line', inning: 1, is_top_of_inning: true,
    payload: { playerId: PITCHER, batting: null, pitching: pitchingLine, fielding: fieldingLine(1, 2, 0) },
  },
  {
    id: 'e4', game_id: GAME, sequence_number: 4, event_type: 'imported_player_line', inning: 1, is_top_of_inning: true,
    payload: { playerId: SHORTSTOP, batting: null, pitching: null, fielding: fieldingLine(3, 4, 1) },
  },
  { id: 'e5', game_id: GAME, sequence_number: 5, event_type: 'game_end', inning: 7, is_top_of_inning: true, payload: { homeScore: 5, awayScore: 2 } },
];

function setup() {
  return fakeDb({
    'games.select': {
      data: {
        id: GAME, team_id: TEAM, opponent_name: 'Eagles', location_type: 'home', neutral_home_team: null,
        status: 'completed', home_score: 5, away_score: 2, season_id: null, opponent_team_id: null,
        scheduled_at: '2026-11-20T23:00:00Z', time_zone: 'UTC', league_game_id: null, result_source: null,
      },
    },
    'game_lineups.select': { data: [] },
    'game_events.select': { data: importedLog },
    'players.select': {
      data: [
        { id: PITCHER, first_name: 'Pat', last_name: 'Pitcher', jersey_number: 17 },
        { id: SHORTSTOP, first_name: 'Sam', last_name: 'Short', jersey_number: 6 },
      ],
    },
    'teams.select': { data: { name: 'Huskies' } },
  });
}

describe('loadGameStats on an imported GameChanger game', () => {
  it('should show an imported pitcher, who has innings but no pitch-level counts', async () => {
    const { db } = setup();
    const bundle = await loadGameStats(db, GAME);

    const pitcher = bundle?.ourPitching.find((s) => s.playerId === PITCHER);
    expect(pitcher).toMatchObject({ inningsPitchedOuts: 18, strikeouts: 7, totalPitches: 0 });
  });

  it('should credit each imported fielding line once', async () => {
    const { db } = setup();
    const bundle = await loadGameStats(db, GAME);

    const byPlayer = new Map(bundle?.ourFielding.map((row) => [row.playerId, row]));
    expect(byPlayer.get(PITCHER)).toMatchObject({ playerName: 'Pat Pitcher', putouts: 1, assists: 2, errors: 0 });
    expect(byPlayer.get(SHORTSTOP)).toMatchObject({ playerName: 'Sam Short', putouts: 3, assists: 4, errors: 1 });
    expect(bundle?.oppFielding).toEqual([]);
  });
});

describe('computeFieldingStats with imported lines', () => {
  const names = new Map([[SHORTSTOP, { name: 'Sam Short', position: '' }]]);
  const line = importedLog[3];

  it('should credit a player once per game even if the line appears twice', () => {
    const rows = computeFieldingStats([line, { ...line, id: 'e4-again' }], [], true, names);
    expect(rows).toEqual([{ playerId: SHORTSTOP, playerName: 'Sam Short', position: '', putouts: 3, assists: 4, errors: 1 }]);
  });

  it("should credit nothing to the opponent's fielding", () => {
    expect(computeFieldingStats([line], [], true, names, true)).toEqual([]);
  });
});
