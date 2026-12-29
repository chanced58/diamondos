/**
 * GameChanger single-game stats export → one team's lines for one game.
 *
 * The file is GameChanger's team Stats page filtered to one game, then
 * Export. It has two header rows: the first names the section each column
 * belongs to (Batting, Pitching, Fielding), written once where the section
 * starts; the second names the column. Column names repeat across sections
 * (H, R, BB, SO, HR, SB… are hitting in Batting and allowed in Pitching), so
 * every column is read as `<section>:<name>`. Then one row per player, a
 * Totals row, a blank row and a Glossary row.
 *
 * It names no date, opponent or game, and carries only this team's players:
 * the coach picks the InningLink game it fills, and the opponent's side of the
 * result is what this team's pitchers allowed.
 *
 * Pure: no network or database, so it runs in the browser, on the server and
 * in tests.
 */
import Papa from 'papaparse';
import { ipToOuts } from '../historical/home-team-adapter';

export interface GameChangerBattingLine {
  pa: number; ab: number; h: number;
  singles: number; doubles: number; triples: number; hr: number;
  rbi: number; r: number; bb: number; so: number; soLooking: number;
  hbp: number; sac: number; sf: number; roe: number; fc: number;
  sb: number; cs: number; pickedOff: number; gidp: number; ci: number; lob: number;
}

export interface GameChangerPitchingLine {
  /** Outs recorded (innings pitched × 3). */
  outs: number;
  gamesStarted: number; pitches: number;
  /** Null when the export doesn't say. Imports made before that was kept stored 0 instead. */
  battersFaced: number | null;
  win: number; loss: number; save: number;
  h: number; r: number; er: number; bb: number; so: number; soLooking: number;
  hbp: number; hr: number; wp: number; bk: number;
  /** Stolen bases and caught stealing while this pitcher was on the mound. */
  sb: number; cs: number;
  pickoffs: number;
}

/** GameChanger's position columns, in its order (SF is the short fielder). */
export const GAMECHANGER_POSITIONS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'SF'] as const;
export type GameChangerPosition = (typeof GAMECHANGER_POSITIONS)[number];

export interface GameChangerFieldingLine {
  po: number; a: number; e: number; dp: number; tp: number;
  /** Catcher only: passed balls, stolen bases allowed, runners caught stealing, pickoffs, catcher's interference. */
  pb: number; catcherSb: number; catcherCs: number; catcherPickoffs: number; catcherCi: number;
  /** Outs played at each position the player played (innings × 3). */
  outsByPosition: Partial<Record<GameChangerPosition, number>>;
}

export interface GameChangerPlayerLine {
  /** Spreadsheet line of the player's row (the first header row is line 1). */
  line: number;
  jerseyNumber: string | null;
  firstName: string;
  lastName: string;
  /** Null when the player didn't bat (Batting GP 0). */
  batting: GameChangerBattingLine | null;
  /** Null when the player didn't pitch (Pitching GP 0). */
  pitching: GameChangerPitchingLine | null;
  /** Null when the player didn't play in the field. */
  fielding: GameChangerFieldingLine | null;
}

/** This team's side of the result, from its own lines. */
export interface GameChangerTeamResult {
  runsFor: number;
  /** Runs this team's pitchers allowed: the opponent's score. */
  runsAgainst: number;
  hitsFor: number;
  hitsAgainst: number;
  errors: number;
  /** Outs this team recorded on defense. */
  defensiveOuts: number;
}

export interface GameChangerGameExport {
  players: GameChangerPlayerLine[];
  team: GameChangerTeamResult;
  /** Things that look wrong but don't stop the import, for the coach to check. */
  warnings: string[];
}

export type GameChangerGameExportResult =
  | { ok: true; export: GameChangerGameExport }
  | { ok: false; error: string };

const NOT_AN_EXPORT = "This isn't a GameChanger stats export.";
const MORE_THAN_ONE_GAME =
  "This export covers more than one game. On GameChanger's Stats page, pick one game, then export.";

/** Columns the result and the one-game check come from; without one the file is refused. */
const REQUIRED_COLUMNS = [
  'Batting:GP', 'Batting:R', 'Batting:H', 'Pitching:GP', 'Pitching:IP', 'Pitching:R', 'Pitching:H', 'Fielding:E',
];

/** Columns whose player sum must equal the Totals row. */
const TOTALS_CHECKS: readonly { key: string; innings?: boolean }[] = [
  { key: 'Batting:PA' }, { key: 'Batting:AB' }, { key: 'Batting:H' }, { key: 'Batting:R' },
  { key: 'Batting:RBI' }, { key: 'Batting:BB' }, { key: 'Batting:SO' },
  { key: 'Pitching:IP', innings: true }, { key: 'Pitching:#P' }, { key: 'Pitching:H' }, { key: 'Pitching:R' },
  { key: 'Pitching:ER' }, { key: 'Pitching:BB' }, { key: 'Pitching:SO' },
  { key: 'Fielding:PO' }, { key: 'Fielding:A' }, { key: 'Fielding:E' },
];

function toText(input: string | Uint8Array): string {
  const text = typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);
  return text.replace(/^\uFEFF/, '');
}

/** Rows with the spreadsheet line each starts on (line breaks inside quotes counted). */
function readRows(text: string): { cells: string[]; line: number }[] {
  const rows: { cells: string[]; line: number }[] = [];
  let consumed = 0;
  let line = 1;
  Papa.parse<string[]>(text, {
    header: false,
    skipEmptyLines: false,
    step: (result) => {
      rows.push({ cells: result.data.map((cell) => cell.trim()), line });
      const end = result.meta.cursor;
      for (let i = consumed; i < end && i < text.length; i += 1) {
        if (text[i] === '\n' || (text[i] === '\r' && text[i + 1] !== '\n')) line += 1;
      }
      consumed = end;
    },
  });
  return rows;
}

/** `<section>:<name>` → column index, the first column of that name in its section. */
function columnIndex(sectionRow: string[], nameRow: string[]): Map<string, number> {
  const index = new Map<string, number>();
  let section = '';
  nameRow.forEach((name, i) => {
    if (sectionRow[i]) section = sectionRow[i];
    const key = section ? `${section}:${name}` : name;
    if (name && !index.has(key)) index.set(key, i);
  });
  return index;
}

function isExportHeader(sectionRow: string[] | undefined, nameRow: string[] | undefined): boolean {
  if (!sectionRow || !nameRow) return false;
  const [number, last, first] = nameRow.map((name) => name.toLowerCase());
  return number === 'number' && last === 'last' && first === 'first' && sectionRow.includes('Batting');
}

function outsToInnings(outs: number): string {
  return `${Math.floor(outs / 3)}.${outs % 3}`;
}

/**
 * Reads one row's cells by `<section>:<name>`, collecting warnings about
 * unreadable values and the columns the file lacks (read as 0).
 */
class RowReader {
  constructor(
    private readonly cells: string[],
    private readonly columns: Map<string, number>,
    private readonly who: string,
    private readonly warnings: string[],
    private readonly missing: Set<string>,
  ) {}

  text(key: string): string {
    const i = this.columns.get(key);
    if (i == null) {
      this.missing.add(key);
      return '';
    }
    return this.cells[i] ?? '';
  }

  count(key: string): number {
    const value = this.text(key);
    if (value === '' || value === '-') return 0;
    if (/^\d+$/.test(value)) return Number(value);
    this.warnings.push(`${this.who}: ${key.replace(':', ' ')} "${value}" isn't a number; read as 0.`);
    return 0;
  }

  /** A count that must not pass for 0 when the export has no such column or no value. */
  countOrUnknown(key: string): number | null {
    const i = this.columns.get(key);
    if (i == null) {
      this.warnings.push(`The export has no ${key.replace(':', ' ')} column; it's left blank for every player.`);
      return null;
    }
    const value = this.cells[i] ?? '';
    if (/^\d+$/.test(value)) return Number(value);
    if (value !== '' && value !== '-') {
      this.warnings.push(`${this.who}: ${key.replace(':', ' ')} "${value}" isn't a number; left blank.`);
    }
    return null;
  }

  outs(key: string): number {
    const value = this.text(key);
    if (value === '' || value === '-') return 0;
    if (/^\d+(\.[012])?$/.test(value)) return ipToOuts(value) ?? 0;
    this.warnings.push(`${this.who}: ${key.replace(':', ' ')} "${value}" isn't innings; read as 0.`);
    return 0;
  }
}

function readBatting(row: RowReader): GameChangerBattingLine | null {
  if (row.count('Batting:GP') === 0) return null;
  const c = (name: string) => row.count(`Batting:${name}`);
  return {
    pa: c('PA'), ab: c('AB'), h: c('H'),
    singles: c('1B'), doubles: c('2B'), triples: c('3B'), hr: c('HR'),
    rbi: c('RBI'), r: c('R'), bb: c('BB'), so: c('SO'), soLooking: c('K-L'),
    hbp: c('HBP'), sac: c('SAC'), sf: c('SF'), roe: c('ROE'), fc: c('FC'),
    sb: c('SB'), cs: c('CS'), pickedOff: c('PIK'), gidp: c('GIDP'), ci: c('CI'), lob: c('LOB'),
  };
}

function readPitching(row: RowReader): GameChangerPitchingLine | null {
  if (row.count('Pitching:GP') === 0) return null;
  const c = (name: string) => row.count(`Pitching:${name}`);
  return {
    outs: row.outs('Pitching:IP'),
    gamesStarted: c('GS'), battersFaced: row.countOrUnknown('Pitching:BF'), pitches: c('#P'),
    win: c('W'), loss: c('L'), save: c('SV'),
    h: c('H'), r: c('R'), er: c('ER'), bb: c('BB'), so: c('SO'), soLooking: c('K-L'),
    hbp: c('HBP'), hr: c('HR'), wp: c('WP'), bk: c('BK'),
    sb: c('SB'), cs: c('CS'), pickoffs: c('PIK'),
  };
}

function readFielding(row: RowReader): GameChangerFieldingLine | null {
  const c = (name: string) => row.count(`Fielding:${name}`);
  const outsByPosition: Partial<Record<GameChangerPosition, number>> = {};
  for (const position of GAMECHANGER_POSITIONS) {
    const outs = row.outs(`Fielding:${position}`);
    if (outs > 0) outsByPosition[position] = outs;
  }
  const line: GameChangerFieldingLine = {
    po: c('PO'), a: c('A'), e: c('E'), dp: c('DP'), tp: c('TP'),
    pb: c('PB'), catcherSb: c('SB'), catcherCs: c('CS'), catcherPickoffs: c('PIK'), catcherCi: c('CI'),
    outsByPosition,
  };
  const counts = Object.values(line).filter((value): value is number => typeof value === 'number');
  const played = Object.keys(outsByPosition).length > 0 || counts.some((n) => n > 0);
  return played ? line : null;
}

function hitsCheck(who: string, batting: GameChangerBattingLine | null): string | null {
  if (!batting) return null;
  const sum = batting.singles + batting.doubles + batting.triples + batting.hr;
  if (sum === batting.h) return null;
  return `${who}: ${batting.h} hits, but ${sum} singles, doubles, triples and home runs.`;
}

function totalsWarnings(
  playerRows: RowReader[],
  totals: RowReader | null,
): string[] {
  if (!totals) return [];
  const warnings: string[] = [];
  for (const { key, innings } of TOTALS_CHECKS) {
    const read = (row: RowReader) => (innings ? row.outs(key) : row.count(key));
    const sum = playerRows.reduce((total, row) => total + read(row), 0);
    const stated = read(totals);
    if (sum === stated) continue;
    const show = (n: number) => (innings ? outsToInnings(n) : String(n));
    warnings.push(
      `${key.replace(':', ' ')} adds up to ${show(sum)} across the players, but the Totals row says ${show(stated)}.`,
    );
  }
  return warnings;
}

function teamResult(players: GameChangerPlayerLine[]): GameChangerTeamResult {
  const sum = (pick: (p: GameChangerPlayerLine) => number) => players.reduce((total, p) => total + pick(p), 0);
  return {
    runsFor: sum((p) => p.batting?.r ?? 0),
    runsAgainst: sum((p) => p.pitching?.r ?? 0),
    hitsFor: sum((p) => p.batting?.h ?? 0),
    hitsAgainst: sum((p) => p.pitching?.h ?? 0),
    errors: sum((p) => p.fielding?.e ?? 0),
    defensiveOuts: sum((p) => p.pitching?.outs ?? 0),
  };
}

export function parseGameChangerGameExport(input: string | Uint8Array): GameChangerGameExportResult {
  const rows = readRows(toText(input));
  const [sectionRow, nameRow] = rows;
  if (!isExportHeader(sectionRow?.cells, nameRow?.cells)) return { ok: false, error: NOT_AN_EXPORT };
  const columns = columnIndex(sectionRow.cells, nameRow.cells);
  const missingRequired = REQUIRED_COLUMNS.filter((key) => !columns.has(key));
  if (missingRequired.length > 0) {
    const names = missingRequired.map((key) => key.replace(':', ' ')).join(', ');
    return { ok: false, error: `This export is missing columns InningLink needs: ${names}.` };
  }

  const warnings: string[] = [];
  const missing = new Set<string>();
  const players: GameChangerPlayerLine[] = [];
  const playerRows: RowReader[] = [];
  let totals: RowReader | null = null;
  for (const { cells, line } of rows.slice(2)) {
    const label = cells[0] ?? '';
    if (label === 'Glossary') break;
    if (cells.every((cell) => cell === '')) continue;
    if (label === 'Totals') {
      totals = new RowReader(cells, columns, 'Totals row', warnings, missing);
      continue;
    }
    const firstName = cells[columns.get('First') ?? 2] ?? '';
    const lastName = cells[columns.get('Last') ?? 1] ?? '';
    const who = `${`${firstName} ${lastName}`.trim() || 'A player'} (row ${line})`;
    const row = new RowReader(cells, columns, who, warnings, missing);
    if (row.count('Batting:GP') > 1 || row.count('Pitching:GP') > 1) return { ok: false, error: MORE_THAN_ONE_GAME };
    const batting = readBatting(row);
    const pitching = readPitching(row);
    const fielding = readFielding(row);
    const hitsWarning = hitsCheck(who, batting);
    if (hitsWarning) warnings.push(hitsWarning);
    players.push({ line, jerseyNumber: label || null, firstName, lastName, batting, pitching, fielding });
    playerRows.push(row);
  }
  if (players.length === 0) return { ok: false, error: 'This export has no players.' };
  // Only the batting total counts team games: GameChanger's pitching total may count each pitcher's appearance.
  if (totals && totals.count('Batting:GP') > 1) return { ok: false, error: MORE_THAN_ONE_GAME };
  warnings.push(...totalsWarnings(playerRows, totals));
  for (const key of missing) {
    warnings.push(`The export has no ${key.replace(':', ' ')} column; it's read as 0 for every player.`);
  }
  // The totals check reads every player's cells again, repeating any unreadable-value warning.
  return { ok: true, export: { players, team: teamResult(players), warnings: [...new Set(warnings)] } };
}
