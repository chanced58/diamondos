import Papa from 'papaparse';
import { GAMECHANGER_GAME_EXPORT } from '../__fixtures__/game-export';
import { parseGameChangerGameExport, type GameChangerGameExport } from '../game-export';

/** The CSV with one cell changed, found by player row and section column. */
function withCellIn(csv: string, rowLabel: string, section: string, column: string, value: string): string {
  const rows = Papa.parse<string[]>(csv, { header: false }).data;
  let current = '';
  const index = rows[1].findIndex((name, i) => {
    if (rows[0][i]) current = rows[0][i];
    return current === section && name === column;
  });
  if (index < 0) throw new Error(`No ${section} ${column} column`);
  const row = rows.find((cells) => cells[1] === rowLabel || cells[0] === rowLabel);
  if (!row) throw new Error(`No row ${rowLabel}`);
  row[index] = value;
  return Papa.unparse(rows);
}

function withCell(rowLabel: string, section: string, column: string, value: string): string {
  return withCellIn(GAMECHANGER_GAME_EXPORT, rowLabel, section, column, value);
}

function parsed(csv: string = GAMECHANGER_GAME_EXPORT): GameChangerGameExport {
  const result = parseGameChangerGameExport(csv);
  if (!result.ok) throw new Error(result.error);
  return result.export;
}

function player(data: GameChangerGameExport, lastName: string) {
  const line = data.players.find((p) => p.lastName === lastName);
  if (!line) throw new Error(`No player ${lastName}`);
  return line;
}

describe('parseGameChangerGameExport', () => {
  it('reads one line per player and skips the Totals and Glossary rows', () => {
    const data = parsed();
    expect(data.players).toHaveLength(9);
    expect(data.players[0]).toMatchObject({ jerseyNumber: '17', firstName: 'Alex', lastName: 'Adams', line: 3 });
    expect(data.players.map((p) => p.lastName)).not.toContain('Totals');
  });

  it("reads a player's batting line from the Batting section", () => {
    expect(player(parsed(), 'Diaz').batting).toEqual({
      pa: 5, ab: 4, h: 1, singles: 1, doubles: 0, triples: 0, hr: 0, rbi: 1, r: 0,
      bb: 0, so: 2, soLooking: 1, hbp: 1, sac: 0, sf: 0, roe: 0, fc: 0,
      sb: 0, cs: 0, pickedOff: 0, gidp: 0, ci: 0, lob: 3,
    });
  });

  it("reads a pitcher's line from the Pitching section, not the batting columns of the same name", () => {
    expect(player(parsed(), 'Adams').pitching).toEqual({
      outs: 24, gamesStarted: 1, battersFaced: 41, pitches: 129,
      win: 0, loss: 1, save: 0, h: 16, r: 9, er: 6, bb: 2, so: 3, soLooking: 0,
      hbp: 0, hr: 0, wp: 1, bk: 0, sb: 7, cs: 0, pickoffs: 0,
    });
  });

  it('gives no pitching line to a player who did not pitch', () => {
    expect(player(parsed(), 'Baker').pitching).toBeNull();
  });

  it('reads fielding with the outs played at each position', () => {
    const catcher = player(parsed(), 'Gray').fielding;
    expect(catcher).toMatchObject({ po: 3, a: 0, e: 0, dp: 0, pb: 2 });
    expect(catcher?.outsByPosition).toEqual({ C: 24 });
    expect(player(parsed(), 'Diaz').fielding?.outsByPosition).toEqual({ '1B': 24 });
  });

  it("derives the team's side of the result from the lines", () => {
    expect(parsed().team).toEqual({ runsFor: 8, runsAgainst: 9, hitsFor: 14, hitsAgainst: 16, errors: 3, defensiveOuts: 24 });
  });

  it('has no warnings for a consistent export', () => {
    expect(parsed().warnings).toEqual([]);
  });

  it('refuses an export that covers more than one game', () => {
    const result = parseGameChangerGameExport(withCell('Adams', 'Batting', 'GP', '2'));
    expect(result).toEqual({
      ok: false,
      error: "This export covers more than one game. On GameChanger's Stats page, pick one game, then export.",
    });
  });

  it('refuses a file that is not a GameChanger stats export', () => {
    const result = parseGameChangerGameExport('Player,Team,AB,H\nJo Smith,Hawks,3,1\n');
    expect(result).toEqual({ ok: false, error: "This isn't a GameChanger stats export." });
  });

  it('refuses an export with no players', () => {
    const rows = Papa.parse<string[]>(GAMECHANGER_GAME_EXPORT, { header: false }).data;
    const result = parseGameChangerGameExport(Papa.unparse(rows.filter((r, i) => i < 2 || r[0] === 'Totals')));
    expect(result).toEqual({ ok: false, error: 'This export has no players.' });
  });

  it("warns when the players' lines don't add up to the Totals row", () => {
    expect(parsed(withCell('Totals', 'Batting', 'R', '9')).warnings).toEqual([
      'Batting R adds up to 8 across the players, but the Totals row says 9.',
    ]);
  });

  it("warns when a player's hits don't match their singles, doubles, triples and home runs", () => {
    const csv = withCell('Adams', 'Batting', '1B', '4');
    expect(parsed(csv).warnings).toContain('Alex Adams (row 3): 5 hits, but 4 singles, doubles, triples and home runs.');
  });

  it('warns about a count it cannot read and reads it as zero', () => {
    const data = parsed(withCell('Baker', 'Batting', 'RBI', 'x'));
    expect(player(data, 'Baker').batting?.rbi).toBe(0);
    expect(data.warnings).toContain('Ben Baker (row 4): Batting RBI "x" isn\'t a number; read as 0.');
  });

  it('names an unreadable count once, even though the totals check reads it again', () => {
    // Adams has no RBI, so the totals still balance and only the unreadable value is named.
    expect(parsed(withCell('Adams', 'Batting', 'RBI', 'x')).warnings).toEqual([
      'Alex Adams (row 3): Batting RBI "x" isn\'t a number; read as 0.',
    ]);
  });

  it('refuses an export missing a column the result comes from', () => {
    const rows = Papa.parse<string[]>(GAMECHANGER_GAME_EXPORT, { header: false }).data;
    const pitchingStart = rows[0].indexOf('Pitching');
    const pitchingRuns = rows[1].indexOf('R', pitchingStart);
    const csv = Papa.unparse(rows.map((cells) => cells.filter((_, i) => i !== pitchingRuns)));
    expect(parseGameChangerGameExport(csv)).toEqual({
      ok: false,
      error: 'This export is missing columns InningLink needs: Pitching R.',
    });
  });

  it('names a missing column it can do without, once', () => {
    const rows = Papa.parse<string[]>(GAMECHANGER_GAME_EXPORT, { header: false }).data;
    const pickoffs = rows[1].indexOf('PIK');
    const data = parsed(Papa.unparse(rows.map((cells) => cells.filter((_, i) => i !== pickoffs))));
    expect(data.warnings).toEqual(["The export has no Batting PIK column; it's read as 0 for every player."]);
    expect(player(data, 'Adams').batting?.pickedOff).toBe(0);
  });

  it('leaves batters faced unknown when the export has no BF column', () => {
    const rows = Papa.parse<string[]>(GAMECHANGER_GAME_EXPORT, { header: false }).data;
    const battersFaced = rows[1].indexOf('BF');
    const data = parsed(Papa.unparse(rows.map((cells) => cells.filter((_, i) => i !== battersFaced))));
    const pitchers = data.players.filter((p) => p.pitching);
    expect(pitchers.length).toBeGreaterThan(0);
    expect(pitchers.map((p) => p.pitching?.battersFaced)).toEqual(pitchers.map(() => null));
    expect(data.warnings).toEqual(["The export has no Pitching BF column; it's left blank for every player."]);
  });

  it('keeps a fielding line that has only catcher counts', () => {
    let csv = withCell('Gray', 'Fielding', 'C', '0.0');
    for (const column of ['PO', 'INN']) csv = withCellIn(csv, 'Gray', 'Fielding', column, '0');
    const fielding = player(parsed(csv), 'Gray').fielding;
    expect(fielding).toMatchObject({ po: 0, pb: 2, catcherSb: 7, outsByPosition: {} });
  });

  it('accepts a one-game export whose Totals row counts each pitcher as a pitching game', () => {
    const data = parsed(withCell('Totals', 'Pitching', 'GP', '2'));
    expect(data.players).toHaveLength(9);
  });

  it('reads a blank jersey number as none', () => {
    expect(player(parsed(withCell('Adams', '', 'Number', '')), 'Adams').jerseyNumber).toBeNull();
  });

  it('reads bytes with a byte order mark', () => {
    const bytes = new TextEncoder().encode(`\uFEFF${GAMECHANGER_GAME_EXPORT}`);
    const result = parseGameChangerGameExport(bytes);
    expect(result.ok && result.export.players).toHaveLength(9);
  });
});
