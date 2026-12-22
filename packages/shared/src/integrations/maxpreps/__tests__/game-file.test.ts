import { battingStatsFromCounts, pitchingStatsFromCounts } from '../../../utils/historical-stats';
import { buildMaxPrepsGameFile, MAXPREPS_BASEBALL_FIELDS, type MaxPrepsPlayerLine } from '../game-file';

const batting = (counts: Record<string, number>) => ({ ...battingStatsFromCounts('x', 'x', 1, []), ...counts });
const pitching = (counts: Record<string, number>) => ({ ...pitchingStatsFromCounts('x', 'x', 1, []), ...counts });

const shortstop: MaxPrepsPlayerLine = {
  playerId: 'a', name: 'Ann Short', jerseyNumber: 12,
  batting: batting({
    atBats: 4, runs: 2, hits: 3, doubles: 1, triples: 0, homeRuns: 1, rbi: 3, sacrificeFlies: 0, sacrificeHits: 1,
    walks: 1, strikeouts: 1, hitByPitch: 0,
  }),
  steals: { stolen: 2, caught: 1 },
  fielding: { putouts: 2, assists: 4, errors: 1 },
};
const pitcher: MaxPrepsPlayerLine = {
  playerId: 'b', name: 'Bo Pitcher', jerseyNumber: 7,
  pitching: pitching({
    inningsPitchedOuts: 19, runsAllowed: 3, earnedRunsAllowed: 2, hitsAllowed: 5, walksAllowed: 2, strikeouts: 8,
    hitBatters: 1, wildPitches: 0,
  }),
  pitchCount: 88,
  battersFaced: 27,
};

/** The file as one record per jersey, by field name. */
function parse(text: string): Record<string, Record<string, string>> {
  const [header = '', ...lines] = text.split('\r\n');
  const fields = header.split('|');
  return Object.fromEntries(lines.map((line) => {
    const values = line.split('|');
    expect(values).toHaveLength(fields.length);
    return [values[0], Object.fromEntries(fields.map((field, i) => [field, values[i]]))];
  }));
}

describe('buildMaxPrepsGameFile', () => {
  it('should write the pipe-delimited file MaxPreps documents', () => {
    const { text } = buildMaxPrepsGameFile([shortstop]);
    expect(text).toBe([
      'Jersey|AtBats|Runs|Singles|Doubles|Triples|HomeRuns|Hits|RunsBattedIn|SacrificeFly|SacrificeBunt|BaseOnBalls|StruckOut|HitByPitch|StolenBase|StolenBaseAttempts|PutOuts|Assists|Errors',
      '12|4|2|1|1|0|1|3|3|0|1|1|1|0|2|3|2|4|1',
    ].join('\r\n'));
  });

  it("should use only field names on MaxPreps' baseball list", () => {
    const { text } = buildMaxPrepsGameFile([shortstop, pitcher]);
    const fields = (text.split('\r\n')[0] ?? '').split('|');
    expect(fields.filter((field) => !(MAXPREPS_BASEBALL_FIELDS as readonly string[]).includes(field))).toEqual([]);
  });

  it('should split innings into whole innings and leftover outs, and leave other players blank', () => {
    const rows = parse(buildMaxPrepsGameFile([shortstop, pitcher]).text);
    expect(rows['7']).toMatchObject({
      Appearances: '1', InningsPitched: '6', PartialInningPitched: '1', BattersFaced: '27', RunsAgainst: '3', EarnedRuns: '2',
      HitsAgainst: '5', BaseOnBallsAgainst: '2', BattersStruckOut: '8', HitBatter: '1', WildPitches: '0', NumberOfPitches: '88',
      AtBats: '', PutOuts: '',
    });
    expect(rows['12']).toMatchObject({ InningsPitched: '', NumberOfPitches: '' });
  });

  it('should leave out a column nobody has a value for, rather than write zeros', () => {
    const { text } = buildMaxPrepsGameFile([{ ...pitcher, pitchCount: undefined, battersFaced: undefined }]);
    expect(text).not.toMatch(/NumberOfPitches|BattersFaced|AtBats|PutOuts/);
  });

  it('should put the supplier id on the first line when there is one', () => {
    const { text } = buildMaxPrepsGameFile([shortstop], { supplierId: ' 0123456789abcdef0123456789abcdef ' });
    expect(text.split('\r\n').slice(0, 2)).toEqual([
      '0123456789abcdef0123456789abcdef', expect.stringMatching(/^Jersey\|AtBats/),
    ]);
  });

  it('should name and leave out players with no jersey number', () => {
    const result = buildMaxPrepsGameFile([shortstop, { ...pitcher, jerseyNumber: null }]);
    expect(result.missingJersey).toEqual(['Bo Pitcher']);
    expect(Object.keys(parse(result.text))).toEqual(['12']);
  });

  it('should report players who share a number, and keep jersey 0', () => {
    const zero = { ...pitcher, jerseyNumber: 0 };
    expect(Object.keys(parse(buildMaxPrepsGameFile([zero]).text))).toEqual(['0']);
    expect(buildMaxPrepsGameFile([shortstop, { ...pitcher, jerseyNumber: 12 }]).sharedJerseys)
      .toEqual([{ jerseyNumber: 12, names: ['Ann Short', 'Bo Pitcher'] }]);
  });

  it("should leave out a player whose number someone else wears now, or his stats would go to them", () => {
    const wearer = { playerId: 'c', name: 'Cy New', jerseyNumber: 12 };
    const result = buildMaxPrepsGameFile([shortstop, pitcher], { numbersWornNow: [wearer] });
    expect(result.reassignedJerseys).toEqual([{ jerseyNumber: 12, name: 'Ann Short', wornBy: 'Cy New' }]);
    expect(Object.keys(parse(result.text))).toEqual(['7']);
    expect(result.playerCount).toBe(1);
  });

  it('should keep the player wearing the number now when a former one shares it', () => {
    const now = { playerId: 'b', name: 'Bo Pitcher', jerseyNumber: 12 };
    const result = buildMaxPrepsGameFile([shortstop, { ...pitcher, jerseyNumber: 12 }], { numbersWornNow: [now] });
    expect(result).toMatchObject({ playerCount: 1, sharedJerseys: [], reassignedJerseys: [{ name: 'Ann Short' }] });
    expect(parse(result.text)['12']).toMatchObject({ InningsPitched: '6' });
  });

  it('should count the players written and sort them by number', () => {
    const result = buildMaxPrepsGameFile([shortstop, pitcher]);
    expect(result.playerCount).toBe(2);
    expect(Object.keys(parse(result.text))).toEqual(['7', '12']);
    expect(buildMaxPrepsGameFile([])).toMatchObject({ playerCount: 0, text: '' });
  });
});
