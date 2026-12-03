import Papa from 'papaparse';
import { POSITION_ABBREVIATIONS } from '../constants/baseball';
import { BatsThrows, PlayerPosition } from '../types/player';

/**
 * Pure logic under the add-many-players screen: turn typed, pasted or CSV text
 * into rows of strings, and check rows before they are saved.
 */

export type RosterEntryKind = 'team' | 'opponent';

/** One table row. Every cell is a string; after parsing, position/bats/throws hold enum values. */
export type RosterEntryRow = {
  id: string;
  firstName: string;
  lastName: string;
  jersey: string;
  position: string;
  bats: string;
  throws: string;
  graduationYear: string;
};

export type ParsedRosterText = {
  rows: Omit<RosterEntryRow, 'id'>[];
  ignoredColumns: string[];
  /** `row` counts player rows from 1, blank rows not counted. */
  warnings: { row: number; message: string }[];
  /** The text can't be read reliably, so no rows come back. */
  error?: string;
};

export type RowIssue = { rowId: string; level: 'error' | 'warning' | 'duplicate_name'; message: string };

export type ExistingRosterPlayer = { firstName: string; lastName: string; jersey: string | null };

export const MAX_ROSTER_ENTRY_ROWS = 100;
export const MAX_ROSTER_FILE_BYTES = 1_048_576;

type Field = 'firstName' | 'lastName' | 'name' | 'jersey' | 'position' | 'bats' | 'throws' | 'graduationYear';

/** Column order when the text has no header row. */
const DEFAULT_COLUMNS: Field[] = ['firstName', 'lastName', 'jersey', 'position', 'bats', 'throws', 'graduationYear'];

const HEADER_ALIASES: Record<string, Field> = {
  first: 'firstName', firstname: 'firstName', fname: 'firstName', givenname: 'firstName',
  last: 'lastName', lastname: 'lastName', lname: 'lastName', surname: 'lastName', familyname: 'lastName',
  player: 'name', name: 'name', playername: 'name',
  jersey: 'jersey', jerseynumber: 'jersey', jerseyno: 'jersey', no: 'jersey', number: 'jersey', num: 'jersey', '#': 'jersey',
  position: 'position', pos: 'position', primaryposition: 'position',
  bats: 'bats', bat: 'bats',
  throws: 'throws', throw: 'throws',
  graduationyear: 'graduationYear', gradyear: 'graduationYear', gradyr: 'graduationYear', grad: 'graduationYear',
  class: 'graduationYear', classof: 'graduationYear',
};

const POSITION_BY_TEXT: Record<string, PlayerPosition> = (() => {
  const map: Record<string, PlayerPosition> = {};
  for (const position of Object.values(PlayerPosition)) {
    map[position] = position;
    map[POSITION_ABBREVIATIONS[position].toLowerCase()] = position;
  }
  return map;
})();

const HAND_BY_TEXT: Record<string, BatsThrows> = {
  r: BatsThrows.RIGHT, right: BatsThrows.RIGHT,
  l: BatsThrows.LEFT, left: BatsThrows.LEFT,
  s: BatsThrows.SWITCH, switch: BatsThrows.SWITCH,
};

const BYTE_ORDER_MARK = 0xfeff;
const JERSEY_MAX = 99;
const NAME_MAX_LENGTH = 50;
const GRADUATION_YEAR_MIN = 2000;
const GRADUATION_YEAR_MAX = 2100;

/** Own entries only, so text like "constructor" finds nothing. */
function lookUp<T>(table: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

/** A jersey number in a name cell, say. */
export function isDigitsOnlyName(name: string): boolean {
  return /^\d+$/.test(name.trim());
}

function headerKey(cell: string): string {
  return cell.toLowerCase().replace(/[^a-z#]/g, '');
}

function headerField(cell: string): Field | undefined {
  return lookUp(HEADER_ALIASES, headerKey(cell));
}

function parsePositionText(text: string): PlayerPosition | undefined {
  return lookUp(POSITION_BY_TEXT, text.trim().toLowerCase().replace(/[\s-]+/g, '_'));
}

function parseHandText(text: string): BatsThrows | undefined {
  return lookUp(HAND_BY_TEXT, text.trim().toLowerCase());
}

function splitFullName(full: string): { firstName: string; lastName: string } {
  const text = full.trim();
  if (text.includes(',')) {
    const [last, ...rest] = text.split(',');
    return { firstName: rest.join(',').trim(), lastName: last.trim() };
  }
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return { firstName: words[0] ?? '', lastName: '' };
  return { firstName: words.slice(0, -1).join(' '), lastName: words[words.length - 1] };
}

function isBlankCells(cells: string[]): boolean {
  return cells.every((cell) => cell.trim() === '');
}

function rowCells(text: string): { table: string[][]; hasTabs: boolean; badQuotes: boolean } {
  const withoutBom = text.charCodeAt(0) === BYTE_ORDER_MARK ? text.slice(1) : text;
  const firstLine = withoutBom.split(/\r?\n/, 1)[0] ?? '';
  const hasTabs = firstLine.includes('\t');
  const result = Papa.parse<string[]>(withoutBom, {
    delimiter: hasTabs ? '\t' : ',',
    skipEmptyLines: 'greedy',
  });
  return { table: result.data, hasTabs, badQuotes: result.errors.some((error) => error.type === 'Quotes') };
}

const NAME_FIELDS: Field[] = ['name', 'firstName', 'lastName'];

/** Two known columns make a header; so does a lone column, or one known column when it holds names. */
function isHeaderRow(fields: (Field | undefined)[]): boolean {
  const known = fields.filter((field): field is Field => field !== undefined);
  if (known.length >= 2) return true;
  if (known.length === 0) return false;
  return fields.length === 1 || NAME_FIELDS.includes(known[0]);
}

/** A whole comma-text line as one name: "Lee, Sam" or "Sam Lee". */
function nameLine(cells: string[]): string {
  return cells.join(',');
}

/** At most one comma, with a space after it. "Sam,Lee" is two columns instead. */
function looksLikeNameLine(cells: string[]): boolean {
  return /^[^,]*(,\s[^,]*)?$/.test(nameLine(cells));
}

/** Parse typed, pasted or CSV text into rows. Never throws; problems come back as warnings or an error. */
export function parseRosterText(text: string, kind: RosterEntryKind): ParsedRosterText {
  const { table, hasTabs, badQuotes } = rowCells(text);
  const result: ParsedRosterText = { rows: [], ignoredColumns: [], warnings: [] };
  if (badQuotes) {
    return { ...result, error: 'A quotation mark is missing or misplaced. Fix it and try again.' };
  }
  if (table.length === 0) return result;

  const firstFields = table[0].map(headerField);
  const hasHeader = isHeaderRow(firstFields);
  const bareNames = !hasHeader && !hasTabs && table.every(looksLikeNameLine);
  const oneNamePerLine = bareNames || (!hasTabs && firstFields.length === 1 && firstFields[0] === 'name');

  let columns: (Field | undefined)[];
  if (oneNamePerLine) {
    columns = ['name'];
  } else if (hasHeader) {
    const seen = new Set<Field>();
    columns = firstFields.map((field, index) => {
      const usable = field !== undefined && !seen.has(field) && !(kind === 'opponent' && field === 'graduationYear');
      if (usable) seen.add(field);
      else if (table[0][index].trim() !== '') result.ignoredColumns.push(table[0][index].trim());
      return usable ? field : undefined;
    });
  } else {
    columns = DEFAULT_COLUMNS.filter((field) => kind === 'team' || field !== 'graduationYear');
  }

  let playerRow = 0;
  for (const lineCells of table.slice(hasHeader ? 1 : 0)) {
    if (isBlankCells(lineCells)) continue;
    playerRow += 1;
    const cells = oneNamePerLine ? [nameLine(lineCells)] : lineCells;
    const values: Partial<Record<Field, string>> = {};
    columns.forEach((field, index) => {
      if (field) values[field] = (cells[index] ?? '').trim();
    });
    const warn = (message: string) => result.warnings.push({ row: playerRow, message });
    if (bareNames && cells[0].includes(',')) warn('Read as last name, first name.');

    let { firstName = '', lastName = '' } = values;
    if (values.name && (!firstName || !lastName)) {
      const split = splitFullName(values.name);
      firstName = firstName || split.firstName;
      lastName = lastName || split.lastName;
    }

    let position = '';
    if (values.position) {
      const found = parsePositionText(values.position);
      if (found) position = found;
      else warn(`Position "${values.position}" is not recognized, so it was left blank.`);
    }

    const hand = (label: 'Bats' | 'Throws', raw: string | undefined): string => {
      if (!raw) return '';
      const found = parseHandText(raw);
      const allowed = found && !(kind === 'opponent' && label === 'Throws' && found === BatsThrows.SWITCH);
      if (allowed) return found;
      warn(`${label} "${raw}" is not recognized, so it was left blank.`);
      return '';
    };

    result.rows.push({
      firstName,
      lastName,
      jersey: values.jersey ?? '',
      position,
      bats: hand('Bats', values.bats),
      throws: hand('Throws', values.throws),
      graduationYear: kind === 'team' ? (values.graduationYear ?? '') : '',
    });
  }
  return result;
}

export function isBlankRosterRow(row: RosterEntryRow): boolean {
  return [row.firstName, row.lastName, row.jersey, row.position, row.bats, row.throws, row.graduationYear].every(
    (cell) => cell.trim() === '',
  );
}

/** A real team's jersey as a number, or undefined when it is not a whole number 0-99. */
function teamJerseyNumber(jersey: string): number | undefined {
  const text = jersey.trim();
  if (!/^\d+$/.test(text)) return undefined;
  const value = Number(text);
  return value <= JERSEY_MAX ? value : undefined;
}

/** Key two jerseys are compared by: a number for a real team, lowercase text for an opponent. */
function jerseyKey(jersey: string, kind: RosterEntryKind): string | undefined {
  const text = jersey.trim();
  if (text === '') return undefined;
  if (kind === 'opponent') return text.toLowerCase();
  const value = teamJerseyNumber(text);
  return value === undefined ? undefined : String(value);
}

function nameKey(firstName: string, lastName: string): string {
  return `${firstName.trim().toLowerCase()}\u0000${lastName.trim().toLowerCase()}`;
}

function valueIssues(row: RosterEntryRow, kind: RosterEntryKind): string[] {
  const problems: string[] = [];
  if (row.firstName.trim() === '') problems.push('First name is required.');
  if (row.lastName.trim() === '') problems.push('Last name is required.');
  if ([row.firstName, row.lastName].some((name) => name.trim().length > NAME_MAX_LENGTH)) {
    problems.push(`Names can be up to ${NAME_MAX_LENGTH} characters.`);
  }
  if ([row.firstName, row.lastName].some(isDigitsOnlyName)) {
    problems.push('Names need at least one letter, not just numbers.');
  }
  if (kind === 'team' && row.jersey.trim() !== '' && teamJerseyNumber(row.jersey) === undefined) {
    problems.push('Jersey numbers run 0–99.');
  }
  if (row.position.trim() !== '' && !Object.values(PlayerPosition).includes(row.position as PlayerPosition)) {
    problems.push(`Position "${row.position}" is not valid.`);
  }
  if (row.bats.trim() !== '' && !Object.values(BatsThrows).includes(row.bats as BatsThrows)) {
    problems.push(`Bats "${row.bats}" is not valid.`);
  }
  const throwsOk = kind === 'opponent' ? [BatsThrows.LEFT, BatsThrows.RIGHT] : Object.values(BatsThrows);
  if (row.throws.trim() !== '' && !throwsOk.includes(row.throws as BatsThrows)) {
    problems.push(`Throws "${row.throws}" is not valid.`);
  }
  if (kind === 'team' && row.graduationYear.trim() !== '') {
    const year = Number(row.graduationYear);
    if (!Number.isInteger(year) || year < GRADUATION_YEAR_MIN || year > GRADUATION_YEAR_MAX) {
      problems.push(`Graduation year must be ${GRADUATION_YEAR_MIN}–${GRADUATION_YEAR_MAX}.`);
    }
  }
  return problems;
}

/** Group row ids by a key, keeping only the keys more than one row shares. */
function sharedBy(rows: RosterEntryRow[], key: (row: RosterEntryRow) => string | undefined): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const row of rows) {
    const k = key(row);
    if (k === undefined) continue;
    groups.set(k, [...(groups.get(k) ?? []), row.id]);
  }
  for (const [k, ids] of groups) if (ids.length < 2) groups.delete(k);
  return groups;
}

/** Check rows before saving. Blank rows are skipped. */
export function checkRosterRows(
  rows: RosterEntryRow[],
  kind: RosterEntryKind,
  existing: ExistingRosterPlayer[],
): RowIssue[] {
  const filled = rows.filter((row) => !isBlankRosterRow(row));
  const issues: RowIssue[] = [];
  const clashLevel = kind === 'team' ? 'error' : 'warning';

  for (const row of filled) {
    for (const message of valueIssues(row, kind)) issues.push({ rowId: row.id, level: 'error', message });
  }

  for (const [key, ids] of sharedBy(filled, (row) => jerseyKey(row.jersey, kind))) {
    for (const rowId of ids) {
      issues.push({ rowId, level: clashLevel, message: `Jersey ${key} is used by more than one row.` });
    }
  }

  const existingJerseys = new Set(
    existing.flatMap((player) => (player.jersey === null ? [] : [jerseyKey(player.jersey, kind)])).filter(Boolean),
  );
  for (const row of filled) {
    const key = jerseyKey(row.jersey, kind);
    if (key !== undefined && existingJerseys.has(key)) {
      issues.push({ rowId: row.id, level: clashLevel, message: `Jersey ${key} is already taken on this team.` });
    }
  }

  const existingNames = new Set(existing.map((player) => nameKey(player.firstName, player.lastName)));
  const repeatedNames = sharedBy(filled, (row) =>
    row.firstName.trim() === '' && row.lastName.trim() === '' ? undefined : nameKey(row.firstName, row.lastName),
  );
  const repeatedIds = new Set([...repeatedNames.values()].flat());
  for (const row of filled) {
    const onTeam = existingNames.has(nameKey(row.firstName, row.lastName));
    if (repeatedIds.has(row.id) || onTeam) {
      issues.push({
        rowId: row.id,
        level: 'duplicate_name',
        message: onTeam ? 'A player with this name is already on the team.' : 'This name appears more than once.',
      });
    }
  }
  return issues;
}

const blankToNull = (text: string): string | null => (text.trim() === '' ? null : text.trim());

/** One table row as a player of `addRosterPlayersInputSchema`. */
export function toRosterPlayerInput(row: RosterEntryRow) {
  const jersey = blankToNull(row.jersey);
  const year = blankToNull(row.graduationYear);
  return {
    id: row.id,
    firstName: row.firstName.trim(),
    lastName: row.lastName.trim(),
    jerseyNumber: jersey === null ? null : Number(jersey),
    primaryPosition: blankToNull(row.position),
    bats: blankToNull(row.bats),
    throws: blankToNull(row.throws),
    graduationYear: year === null ? null : Number(year),
  };
}

/** One table row as a player of `addOpponentRosterPlayersInputSchema`. */
export function toOpponentPlayerInput(row: RosterEntryRow) {
  return {
    id: row.id,
    firstName: row.firstName.trim(),
    lastName: row.lastName.trim(),
    jerseyNumber: blankToNull(row.jersey),
    primaryPosition: blankToNull(row.position),
    bats: blankToNull(row.bats),
    throws: blankToNull(row.throws),
  };
}
