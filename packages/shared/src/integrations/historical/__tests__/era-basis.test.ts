import { fillEarnedRunsFromEra, inferEraInnings } from '../era-basis';
import type { NormalizedPlayerGameStatRow } from '../types';

/** A season pitching row with the given ER, outs recorded and published ERA. */
function row(er: number | undefined, ipOuts: number | undefined, era: number | undefined): NormalizedPlayerGameStatRow {
  const pitching: NormalizedPlayerGameStatRow['pitching'] = {};
  if (er !== undefined) pitching.er = er;
  if (ipOuts !== undefined) pitching.ipOuts = ipOuts;
  return {
    externalPlayerId: null,
    externalGameId: null,
    playerName: 'Ada Lovelace',
    firstName: 'Ada',
    lastName: 'Lovelace',
    nameNote: null,
    jerseyNumber: null,
    sourceTeam: null,
    sourceTeamMarked: false,
    seasonYear: 2009,
    seasonLabel: null,
    gameDate: null,
    opponentLabel: null,
    isSeasonSummary: true,
    gamesPlayed: 1,
    pitching,
    ...(era !== undefined ? { published: { era } } : {}),
  };
}

describe('inferEraInnings', () => {
  it('reads a per-9 file as per 9 in a seven-inning league', () => {
    expect(inferEraInnings([row(6, 19, 8.53)], 7)).toEqual({ innings: 9, inferred: true });
  });

  it('reads a per-7 file as per 7 in a nine-inning league', () => {
    expect(inferEraInnings([row(6, 19, 6.63)], 9)).toEqual({ innings: 7, inferred: true });
  });

  it('falls back to the league when only zero-ER rows can be compared', () => {
    expect(inferEraInnings([row(0, 9, 0)], 6)).toEqual({ innings: 6, inferred: false });
  });

  it('falls back to the league when no row has ER, IP and ERA', () => {
    expect(inferEraInnings([row(undefined, 19, 8.53)], 7)).toEqual({ innings: 7, inferred: false });
  });

  it('considers a league setting that is neither 7 nor 9', () => {
    // 6 ER over 19 outs per 6 innings = 5.68
    expect(inferEraInnings([row(6, 19, 5.68)], 6)).toEqual({ innings: 6, inferred: true });
  });

  it('goes with the basis most rows agree on', () => {
    const rows = [row(6, 19, 8.53), row(3, 27, 3.0), row(6, 19, 6.63)];
    expect(inferEraInnings(rows, 7)).toEqual({ innings: 9, inferred: true });
  });
});

describe('fillEarnedRunsFromEra', () => {
  it('fills ER from ERA and IP and drops the consumed ERA', () => {
    const result = fillEarnedRunsFromEra(row(undefined, 19, 8.53), 9);
    expect(result.filled).toBe(true);
    expect(result.problem).toBeNull();
    expect(result.row.pitching?.er).toBe(6);
    expect(result.row.published).toBeUndefined();
  });

  it('does not change the row it is given', () => {
    const original = row(undefined, 19, 8.53);
    fillEarnedRunsFromEra(original, 9);
    expect(original.pitching?.er).toBeUndefined();
    expect(original.published).toEqual({ era: 8.53 });
  });

  it('leaves a row with ER alone', () => {
    const r = row(6, 19, 8.53);
    expect(fillEarnedRunsFromEra(r, 9)).toEqual({ row: r, filled: false, problem: null });
  });

  it('leaves a row with no ERA alone', () => {
    const r = row(undefined, 19, undefined);
    expect(fillEarnedRunsFromEra(r, 9)).toEqual({ row: r, filled: false, problem: null });
  });

  it('warns, and fills nothing, without innings pitched', () => {
    expect(fillEarnedRunsFromEra(row(undefined, 0, 0), 9)).toMatchObject({
      filled: false,
      problem: "ERA 0.00 can't fill in earned runs without innings pitched",
    });
    expect(fillEarnedRunsFromEra(row(undefined, undefined, 4.5), 9).problem).toBe(
      "ERA 4.50 can't fill in earned runs without innings pitched",
    );
  });

  it('fills but warns when ERA does not come to a whole number of earned runs', () => {
    // 8.53 over 19 outs per 7 innings = 7.72 ER
    expect(fillEarnedRunsFromEra(row(undefined, 19, 8.53), 7)).toMatchObject({
      filled: true,
      problem: "ERA 8.53 over 6.1 innings doesn't come to a whole number of earned runs at 7 innings a game",
    });
  });
});
