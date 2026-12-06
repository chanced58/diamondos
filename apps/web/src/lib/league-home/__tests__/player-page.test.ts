import { buildPlayerCard, shownLines, type PlayerLine, type PlayerPageLeague } from '../player-page';
import { playerHref } from '../player-href';

function lineFor(over: Partial<PlayerLine> & { stats?: Record<string, number> }): PlayerLine {
  return {
    league_id: 'L1',
    season: 'Spring 2025',
    source: 'live',
    scope: 'team',
    player_id: 'p1',
    team_id: 't1',
    opponent_team_id: null,
    team_name: 'Hawks',
    first_name: 'Jordan',
    last_name: 'Smith',
    public_opt_out: false,
    plate_appearances: 10,
    innings_pitched_outs: 0,
    ...over,
    stats: { avg: 0.3, obp: 0.4, slg: 0.5, ops: 0.9, hits: 3, doubles: 0, triples: 0, homeRuns: 0, walks: 1, runs: 1, rbi: 1, era: 0, whip: 0, strikeoutsP: 0, battingGames: 3, atBats: 9, strikeoutsB: 2, hitByPitch: 0, sacrificeFlies: 0, sacrificeHits: 0, ...(over.stats ?? {}) },
  };
}

/** A season line: the same numbers under scope 'season' (one team). */
const both = (over: Partial<PlayerLine> & { stats?: Record<string, number> }) => [
  lineFor(over),
  lineFor({ ...over, scope: 'season' }),
];

function league(id: string, over: Partial<PlayerPageLeague> = {}): PlayerPageLeague {
  return { id, slug: id.toLowerCase(), name: `League ${id}`, statInnings: 7, seasons: [], ...over };
}

const leagues = (...ls: PlayerPageLeague[]) => new Map(ls.map((l) => [l.id, l]));

describe('shownLines', () => {
  it("should keep the imported line of a season the league never played live", () => {
    const L1 = league('L1', { seasons: [{ season: 'Summer 2009', hasLivePlay: false, hasImport: true }] });
    const lines = [lineFor({ season: 'Summer 2009', source: 'import' }), lineFor({ season: 'Summer 2009', source: 'live' })];
    expect(shownLines(lines, leagues(L1)).map((l) => l.source)).toEqual(['import']);
  });

  it('should keep the live line once a season was played', () => {
    const L1 = league('L1', { seasons: [{ season: 'Spring 2025', hasLivePlay: true, hasImport: true }] });
    const lines = [lineFor({ source: 'import' }), lineFor({ source: 'live' })];
    expect(shownLines(lines, leagues(L1)).map((l) => l.source)).toEqual(['live']);
  });

  it('should drop lines of a league that is not in the map', () => {
    expect(shownLines([lineFor({ league_id: 'LX' })], leagues(league('L1')))).toEqual([]);
  });
});

describe('buildPlayerCard', () => {
  it('should list seasons oldest first across leagues', () => {
    const lines = [
      ...both({ league_id: 'L1', season: 'Spring 2024' }),
      ...both({ league_id: 'L2', season: 'Fall 2023' }),
      ...both({ league_id: 'L1', season: 'Spring 2025' }),
    ];
    const card = buildPlayerCard(lines, leagues(league('L1'), league('L2')), 'L1');
    const seasons = card.batting!.rows.filter((r) => r.kind === 'season').map((r) => r.season);
    expect(seasons).toEqual(['Fall 2023', 'Spring 2024', 'Spring 2025']);
  });

  it('should not throw on season names without a year', () => {
    const lines = [...both({ season: 'Legends' }), ...both({ season: 'Spring 2025' })];
    const first = buildPlayerCard(lines, leagues(league('L1')), 'L1');
    const again = buildPlayerCard([...lines].reverse(), leagues(league('L1')), 'L1');
    const seasons = (card: typeof first) => card.batting!.rows.filter((r) => r.kind === 'season').map((r) => r.season);
    expect(seasons(first)).toHaveLength(2);
    expect(seasons(first)).toEqual(seasons(again));
  });

  it('should add a Total row for a season with two teams and count it once in the career', () => {
    const lines = [
      lineFor({ team_id: 't1', team_name: 'Hawks', stats: { hits: 3 } }),
      lineFor({ team_id: 't2', team_name: 'Owls', stats: { hits: 2 } }),
      lineFor({ scope: 'season', team_id: 't2', team_name: 'Owls', stats: { hits: 5, atBats: 18 }, plate_appearances: 20 }),
    ];
    const card = buildPlayerCard(lines, leagues(league('L1')), 'L1');
    const kinds = card.batting!.rows.map((r) => r.kind);
    expect(kinds).toEqual(['season', 'season', 'total', 'career']);
    expect(card.batting!.rows[2].cells.h).toBe('5');
    expect(card.batting!.rows[3].cells.h).toBe('5');
  });

  it('should compute career AVG from summed hits and at-bats', () => {
    const lines = [
      ...both({ season: 'Spring 2024', stats: { hits: 10, atBats: 40 } }),
      ...both({ season: 'Spring 2025', stats: { hits: 20, atBats: 40 } }),
    ];
    const career = buildPlayerCard(lines, leagues(league('L1')), 'L1').batting!.rows.at(-1)!;
    expect(career.kind).toBe('career');
    expect(career.cells.avg).toBe('.375');
    expect(career.cells.ab).toBe('80');
  });

  it('should show a dash for a missing count and a dash in career cells that need it', () => {
    const missing = lineFor({ season: 'Spring 2024' });
    delete (missing.stats as Record<string, number>).atBats;
    const lines = [missing, { ...missing, scope: 'season' as const }, ...both({ season: 'Spring 2025' })];
    const rows = buildPlayerCard(lines, leagues(league('L1')), 'L1').batting!.rows;
    expect(rows[0].cells.ab).toBe('—');
    expect(rows[0].cells.avg).toBe('.300');
    const career = rows.at(-1)!;
    expect(career.cells.ab).toBe('—');
    expect(career.cells.avg).toBe('—');
    expect(career.cells.h).toBe('6');
  });

  it("should use the page league's innings for career ERA and add a footnote when leagues differ", () => {
    const pitching = { era: 3, whip: 1, earnedRunsAllowed: 0, hitsAllowed: 5, walksAllowed: 2, pitchingGames: 2, runsAllowed: 1, strikeoutsP: 4 };
    const lines = [
      ...both({ league_id: 'L1', season: 'Spring 2024', innings_pitched_outs: 30, stats: { ...pitching, earnedRunsAllowed: 3 } }),
      ...both({ league_id: 'L2', season: 'Spring 2025', innings_pitched_outs: 33, stats: { ...pitching, earnedRunsAllowed: 4 } }),
    ];
    const card = buildPlayerCard(lines, leagues(league('L1', { statInnings: 7 }), league('L2', { statInnings: 9 })), 'L1');
    expect(card.pitching!.rows.at(-1)!.cells.era).toBe('2.33');
    expect(card.eraFootnote).toBe("Career ERA is per 7 innings; season ERAs use each league's setting.");

    const same = buildPlayerCard(lines, leagues(league('L1'), league('L2')), 'L1');
    expect(same.eraFootnote).toBeNull();
  });

  it('should show wins only when some season has them', () => {
    const pitching = { pitchingGames: 1, hitsAllowed: 1, runsAllowed: 0, earnedRunsAllowed: 0, walksAllowed: 0 };
    const without = [...both({ innings_pitched_outs: 9, stats: pitching })];
    expect(buildPlayerCard(without, leagues(league('L1')), 'L1').pitching!.columns.map((c) => c.key)).not.toContain('w');

    const withWins = [
      ...both({ season: 'Spring 2024', innings_pitched_outs: 9, stats: { ...pitching, wins: 2 } }),
      ...both({ season: 'Spring 2025', innings_pitched_outs: 9, stats: pitching }),
    ];
    const card = buildPlayerCard(withWins, leagues(league('L1')), 'L1');
    expect(card.pitching!.columns.map((c) => c.key)).toContain('w');
    expect(card.pitching!.rows[0].cells.w).toBe('2');
    expect(card.pitching!.rows[1].cells.w).toBe('—');
  });

  it('should keep a pitching season with no outs recorded in the table and the career', () => {
    const pitching = { pitchingGames: 1, hitsAllowed: 2, runsAllowed: 2, walksAllowed: 1, strikeoutsP: 0, era: 0, whip: 0 };
    const lines = [
      ...both({ season: 'Spring 2024', plate_appearances: 0, innings_pitched_outs: 0, stats: { ...pitching, earnedRunsAllowed: 2 } }),
      ...both({ season: 'Spring 2025', plate_appearances: 0, innings_pitched_outs: 9, stats: { ...pitching, earnedRunsAllowed: 0 } }),
    ];
    const rows = buildPlayerCard(lines, leagues(league('L1')), 'L1').pitching!.rows;
    expect(rows.map((r) => r.kind)).toEqual(['season', 'season', 'career']);
    expect(rows.at(-1)!.cells.er).toBe('2');
    expect(rows.at(-1)!.cells.era).toBe('4.67');
  });

  it('should show a pitcher whose only appearance recorded no outs', () => {
    const lines = both({ plate_appearances: 0, innings_pitched_outs: 0, stats: { pitchingGames: 1, hitsAllowed: 3, earnedRunsAllowed: 3 } });
    expect(buildPlayerCard(lines, leagues(league('L1')), 'L1').pitching).not.toBeNull();
  });

  it('should leave a pitcher who never batted out of the batting table', () => {
    const lines = both({ plate_appearances: 0, innings_pitched_outs: 12, stats: { pitchingGames: 2 } });
    const card = buildPlayerCard(lines, leagues(league('L1')), 'L1');
    expect(card.batting).toBeNull();
    expect(card.pitching!.rows.map((r) => r.kind)).toEqual(['season', 'career']);
  });

  it('should show the league column only for players in more than one league', () => {
    const one = buildPlayerCard(both({}), leagues(league('L1')), 'L1');
    expect(one.showLeagueColumn).toBe(false);
    const two = buildPlayerCard(
      [...both({ league_id: 'L1' }), ...both({ league_id: 'L2', season: 'Fall 2025' })],
      leagues(league('L1'), league('L2')),
      'L1',
    );
    expect(two.showLeagueColumn).toBe(true);
    expect(two.batting!.rows[0].league).toEqual({ name: 'League L1', href: '/l/l1' });
  });

  it('should link app teams to their season page and historical teams nowhere', () => {
    const card = buildPlayerCard(
      [...both({}), ...both({ season: 'Summer 2009', team_id: null, opponent_team_id: 'ot1', team_name: 'Old Team' })],
      leagues(league('L1')),
      'L1',
    );
    const rows = card.batting!.rows;
    expect(rows.find((r) => r.season === 'Spring 2025')!.team).toEqual({ name: 'Hawks', href: '/l/l1/team/t1?season=Spring%202025' });
    expect(rows.find((r) => r.season === 'Summer 2009')!.team).toEqual({ name: 'Old Team', href: null });
  });

  it('should count two linked records in the same league and season separately', () => {
    const lines = [
      ...both({ player_id: 'p1', team_id: 't1', team_name: 'Hawks', stats: { hits: 3, atBats: 9 } }),
      ...both({ player_id: 'p9', team_id: 't2', team_name: 'Owls', stats: { hits: 2, atBats: 6 } }),
    ];
    const rows = buildPlayerCard(lines, leagues(league('L1')), 'L1').batting!.rows;
    expect(rows.filter((r) => r.kind === 'season').map((r) => r.team?.name)).toEqual(['Hawks', 'Owls']);
    expect(rows.at(-1)!.cells.h).toBe('5');
    expect(rows.at(-1)!.cells.ab).toBe('15');
  });

  it('should return no tables for no lines', () => {
    expect(buildPlayerCard([], leagues(league('L1')), 'L1')).toEqual({
      batting: null,
      pitching: null,
      eraFootnote: null,
      showLeagueColumn: false,
    });
  });
});

describe('playerHref', () => {
  it('should build the player page URL', () => {
    expect(playerHref('acme', 'p1')).toBe('/l/acme/player/p1');
  });

  it('should return null for placeholder ids', () => {
    expect(playerHref('acme', 'placeholder:abc')).toBeNull();
  });
});
