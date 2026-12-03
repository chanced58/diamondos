import {
  MAX_ROSTER_ENTRY_ROWS,
  checkRosterRows,
  isBlankRosterRow,
  parseRosterText,
  toOpponentPlayerInput,
  toRosterPlayerInput,
  type RosterEntryRow,
} from '../roster-entry';
import {
  addOpponentRosterPlayersInputSchema,
  addRosterPlayersInputSchema,
} from '../../validation/roster-entry';

const TEAM = '11111111-1111-4111-8111-111111111111';

function row(overrides: Partial<RosterEntryRow> = {}): RosterEntryRow {
  return {
    id: 'r1',
    firstName: 'Sam',
    lastName: 'Lee',
    jersey: '',
    position: '',
    bats: '',
    throws: '',
    graduationYear: '',
    ...overrides,
  };
}

describe('parseRosterText', () => {
  it('should read a header row and map position text to the enum value', () => {
    const parsed = parseRosterText('First,Last,No.,Pos\nSam,Lee,7,SS', 'team');
    expect(parsed.rows).toEqual([
      { firstName: 'Sam', lastName: 'Lee', jersey: '7', position: 'shortstop', bats: '', throws: '', graduationYear: '' },
    ]);
    expect(parsed.ignoredColumns).toEqual([]);
    expect(parsed.warnings).toEqual([]);
  });

  it('should use the table column order for tab-separated text with no header', () => {
    const parsed = parseRosterText('Sam\tLee\t7\tSS\tR\tL\t2027', 'team');
    expect(parsed.rows).toEqual([
      { firstName: 'Sam', lastName: 'Lee', jersey: '7', position: 'shortstop', bats: 'right', throws: 'left', graduationYear: '2027' },
    ]);
  });

  it('should leave out the graduation year column for opponents', () => {
    const parsed = parseRosterText('Sam,Lee,7,SS,R,L,2027', 'opponent');
    expect(parsed.rows[0]).toMatchObject({ jersey: '7', throws: 'left', graduationYear: '' });
  });

  it('should match headers after a byte-order mark and CRLF line endings', () => {
    const parsed = parseRosterText('﻿First,Last\r\nSam,Lee\r\n', 'team');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({ firstName: 'Sam', lastName: 'Lee' });
  });

  it('should keep the comma inside a quoted cell', () => {
    const parsed = parseRosterText('First,Last\nSam,"O\'Neil, Jr."', 'team');
    expect(parsed.rows[0].lastName).toBe("O'Neil, Jr.");
  });

  it('should split a Player column into first and last names', () => {
    const parsed = parseRosterText('Player\nSam Van Lee\n"Lee, Sam"', 'team');
    expect(parsed.rows.map((r) => [r.firstName, r.lastName])).toEqual([
      ['Sam Van', 'Lee'],
      ['Sam', 'Lee'],
    ]);
  });

  it('should list columns it does not know as ignored', () => {
    const parsed = parseRosterText('First,Last,Shoe\nSam,Lee,10', 'team');
    expect(parsed.ignoredColumns).toEqual(['Shoe']);
  });

  it('should blank an unknown position and warn', () => {
    const parsed = parseRosterText('First,Last,Pos\nSam,Lee,XX', 'team');
    expect(parsed.rows[0].position).toBe('');
    expect(parsed.warnings).toEqual([{ row: 1, message: expect.stringContaining('XX') }]);
  });

  it('should accept enum values and spaced names for positions', () => {
    const parsed = parseRosterText('First,Last,Pos\nA,B,first_base\nC,D,Center Field', 'team');
    expect(parsed.rows.map((r) => r.position)).toEqual(['first_base', 'center_field']);
  });

  it('should blank switch throws for an opponent and warn', () => {
    const parsed = parseRosterText('First,Last,Throws\nSam,Lee,S', 'opponent');
    expect(parsed.rows[0].throws).toBe('');
    expect(parsed.warnings).toHaveLength(1);
  });

  it('should skip blank rows', () => {
    const parsed = parseRosterText('First,Last\n,\nSam,Lee\n\n', 'team');
    expect(parsed.rows).toHaveLength(1);
  });

  describe('names pasted one to a line', () => {
    const names = (text: string) => parseRosterText(text, 'team').rows.map((r) => [r.firstName, r.lastName]);
    const LAST_FIRST = 'Read as last name, first name.';

    it('should read each line under a single name header as one whole name', () => {
      expect(names('Player\nLee, Sam\nAl Ng\n"Doe, Jane"')).toEqual([
        ['Sam', 'Lee'],
        ['Al', 'Ng'],
        ['Jane', 'Doe'],
      ]);
    });

    it('should read unquoted last, first lines with no header and warn on those rows only', () => {
      const text = 'Lee, Sam\r\n\r\nAl Ng\r\nDoe, Jane\r\n';
      expect(names(text)).toEqual([
        ['Sam', 'Lee'],
        ['Al', 'Ng'],
        ['Jane', 'Doe'],
      ]);
      expect(parseRosterText(text, 'team').warnings).toEqual([
        { row: 1, message: LAST_FIRST },
        { row: 3, message: LAST_FIRST },
      ]);
    });

    it('should split lines with no commas at the last space without warning', () => {
      expect(names('Sam Van Lee\nAl Ng')).toEqual([
        ['Sam Van', 'Lee'],
        ['Al', 'Ng'],
      ]);
      expect(parseRosterText('Sam Lee', 'team').warnings).toEqual([]);
    });

    it('should put a one-word line in the first name only', () => {
      expect(names('Sam\nAl Ng')).toEqual([
        ['Sam', ''],
        ['Al', 'Ng'],
      ]);
    });

    it('should read a quoted last, first name with no header', () => {
      expect(names('"Lee, Sam"\n"Doe, Jane"')).toEqual([
        ['Sam', 'Lee'],
        ['Jane', 'Doe'],
      ]);
    });

    it('should keep first, last columns when a comma has no space after it', () => {
      expect(names('Sam,Lee')).toEqual([['Sam', 'Lee']]);
      expect(names('Sam,Lee\nAl, Ng')).toEqual([
        ['Sam', 'Lee'],
        ['Al', 'Ng'],
      ]);
    });

    it('should keep columns when a row has more than one comma', () => {
      const parsed = parseRosterText('Sam, Lee, 7\nAl, Ng', 'team');
      expect(parsed.rows.map((r) => [r.firstName, r.lastName, r.jersey])).toEqual([
        ['Sam', 'Lee', '7'],
        ['Al', 'Ng', ''],
      ]);
      expect(parsed.warnings).toEqual([]);
    });
  });

  it.each([
    ['Player Name,Team', 'Sam Lee,Hawks', 'Sam', 'Lee'],
    ['Team,First', 'Hawks,Sam', 'Sam', ''],
    ['Team,Last Name', 'Hawks,Lee', '', 'Lee'],
  ])('should treat %s as a header with one known column', (header, line, firstName, lastName) => {
    const parsed = parseRosterText(`${header}\n${line}`, 'team');
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({ firstName, lastName, jersey: '' });
    expect(parsed.ignoredColumns).toEqual(['Team']);
  });

  it('should not treat a row as a header for one known cell that is not a name', () => {
    expect(parseRosterText('Sam,No', 'team').rows).toHaveLength(1);
  });
});

describe('parseRosterText with text it cannot trust', () => {
  it('should leave a position or hand named like an object property blank with a warning', () => {
    const parsed = parseRosterText('First,Last,Pos,Bats,constructor\nSam,Lee,constructor,constructor,x', 'team');
    expect(parsed.rows[0]).toMatchObject({ firstName: 'Sam', lastName: 'Lee', position: '', bats: '' });
    expect(parsed.warnings).toHaveLength(2);
    expect(parsed.ignoredColumns).toEqual(['constructor']);
  });

  it('should refuse text with a missing quotation mark instead of merging players', () => {
    const parsed = parseRosterText('First,Last\nSam,"Lee\nAl,Ng', 'team');
    expect(parsed.rows).toEqual([]);
    expect(parsed.error).toBe('A quotation mark is missing or misplaced. Fix it and try again.');
    expect(parseRosterText('First,Last\nSam,"O\'Neil, Jr."', 'team').error).toBeUndefined();
  });
});

describe('isBlankRosterRow', () => {
  it('should treat a row of whitespace as blank', () => {
    expect(isBlankRosterRow(row({ firstName: ' ', lastName: '' }))).toBe(true);
    expect(isBlankRosterRow(row({ firstName: '', lastName: '', jersey: '3' }))).toBe(false);
  });
});

describe('checkRosterRows', () => {
  const messages = (issues: ReturnType<typeof checkRosterRows>, level?: string) =>
    issues.filter((i) => !level || i.level === level);

  it('should return nothing for a clean row and ignore blank rows', () => {
    expect(checkRosterRows([row({ jersey: '7' }), row({ id: 'r2', firstName: '', lastName: '' })], 'team', [])).toEqual([]);
  });

  it('should error on both rows when team jerseys 0 and 00 clash', () => {
    const issues = checkRosterRows([row({ id: 'a', jersey: '0' }), row({ id: 'b', firstName: 'Al', jersey: '00' })], 'team', []);
    expect(messages(issues, 'error').map((i) => i.rowId).sort()).toEqual(['a', 'b']);
  });

  it('should only warn when opponent jerseys repeat, and keep 00 as text', () => {
    const issues = checkRosterRows(
      [row({ id: 'a', jersey: '7' }), row({ id: 'b', firstName: 'Al', jersey: '7' }), row({ id: 'c', firstName: 'Bo', jersey: '00' }), row({ id: 'd', firstName: 'Cy', jersey: '0' })],
      'opponent',
      [],
    );
    expect(issues.every((i) => i.level === 'warning')).toBe(true);
    expect(issues.map((i) => i.rowId).sort()).toEqual(['a', 'b']);
  });

  it('should error for a team jersey an active player holds and warn for an opponent', () => {
    const existing = [{ firstName: 'Zed', lastName: 'Ray', jersey: '7' }];
    expect(checkRosterRows([row({ jersey: '07' })], 'team', existing).map((i) => i.level)).toEqual(['error']);
    expect(checkRosterRows([row({ jersey: '7' })], 'opponent', existing).map((i) => i.level)).toEqual(['warning']);
  });

  it('should flag duplicate names in any case, in the table or existing', () => {
    const issues = checkRosterRows(
      [row({ id: 'a' }), row({ id: 'b', firstName: 'SAM', lastName: 'lee' }), row({ id: 'c', firstName: 'Zed', lastName: 'Ray' })],
      'team',
      [{ firstName: 'zed', lastName: 'ray', jersey: null }],
    );
    expect(issues.filter((i) => i.level === 'duplicate_name').map((i) => i.rowId).sort()).toEqual(['a', 'b', 'c']);
  });

  it('should error on a missing last name and a team jersey of 100', () => {
    const issues = checkRosterRows([row({ lastName: '', jersey: '100' })], 'team', []);
    expect(messages(issues, 'error')).toHaveLength(2);
  });

  it('should error once on a row whose names pass 50 characters', () => {
    const long = 'x'.repeat(51);
    const rows = [row({ id: 'a', firstName: long, lastName: long }), row({ id: 'b', lastName: 'y'.repeat(51) })];
    const issue = (rowId: string) => ({ rowId, level: 'error', message: 'Names can be up to 50 characters.' });
    expect(checkRosterRows(rows, 'team', [])).toEqual([issue('a'), issue('b')]);
    expect(checkRosterRows(rows, 'opponent', [])).toEqual([issue('a'), issue('b')]);
    expect(checkRosterRows([row({ firstName: ` ${'x'.repeat(50)} ` })], 'team', [])).toEqual([]);
  });

  it('should error once on a row with a name made only of digits', () => {
    const error = [{ rowId: 'a', level: 'error', message: 'Names need at least one letter, not just numbers.' }];
    expect(checkRosterRows([row({ id: 'a', firstName: ' 7 ', lastName: '12' })], 'team', [])).toEqual(error);
    expect(checkRosterRows([row({ id: 'a', firstName: '7' })], 'opponent', [])).toEqual(error);
    expect(checkRosterRows([row({ lastName: 'Lee 2nd' })], 'team', [])).toEqual([]);
  });

  it('should error on invalid cell values typed into a table row', () => {
    const issues = checkRosterRows(
      [row({ position: 'nope', bats: 'x', throws: 'switch', graduationYear: '1999' })],
      'opponent',
      [],
    );
    expect(messages(issues, 'error').length).toBeGreaterThanOrEqual(3);
  });

  it('should not require a numeric jersey for an opponent', () => {
    expect(checkRosterRows([row({ jersey: 'A1' })], 'opponent', [])).toEqual([]);
  });
});

describe('row conversion', () => {
  it('should turn a team row into schema input', () => {
    expect(toRosterPlayerInput(row({ firstName: ' Sam ', jersey: '07', position: 'shortstop', graduationYear: '2027' }))).toEqual({
      id: 'r1', firstName: 'Sam', lastName: 'Lee', jerseyNumber: 7, primaryPosition: 'shortstop', bats: null, throws: null, graduationYear: 2027,
    });
  });

  it('should turn an opponent row into schema input with text jersey and no graduation year', () => {
    expect(toOpponentPlayerInput(row({ jersey: ' 00 ', throws: 'left', graduationYear: '2027' }))).toEqual({
      id: 'r1', firstName: 'Sam', lastName: 'Lee', jerseyNumber: '00', primaryPosition: null, bats: null, throws: 'left',
    });
  });
});

describe('add players schemas', () => {
  const uid = (i: number, prefix = 'a') => `${prefix}0000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  const player = (i: number, extra: Record<string, unknown> = {}) => ({
    id: uid(i), firstName: 'A', lastName: `B${i}`, jerseyNumber: i % 100, primaryPosition: null, bats: null, throws: null, graduationYear: null, ...extra,
  });

  it('should accept 100 players and refuse 101 or none', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => player(i));
    expect(MAX_ROSTER_ENTRY_ROWS).toBe(100);
    expect(addRosterPlayersInputSchema.safeParse({ teamId: TEAM, players: many(100) }).success).toBe(true);
    expect(addRosterPlayersInputSchema.safeParse({ teamId: TEAM, players: many(101) }).success).toBe(false);
    expect(addRosterPlayersInputSchema.safeParse({ teamId: TEAM, players: [] }).success).toBe(false);
  });

  it('should refuse repeated ids and repeated team jerseys', () => {
    expect(addRosterPlayersInputSchema.safeParse({ teamId: TEAM, players: [player(1), player(2, { id: uid(1) })] }).success).toBe(false);
    expect(addRosterPlayersInputSchema.safeParse({ teamId: TEAM, players: [player(1), player(2, { jerseyNumber: 1 })] }).success).toBe(false);
  });

  it('should refuse an id that is not a uuid', () => {
    expect(addRosterPlayersInputSchema.safeParse({ teamId: TEAM, players: [player(1, { id: 'p1' })] }).success).toBe(false);
    expect(addOpponentRosterPlayersInputSchema.safeParse({ opponentTeamId: TEAM, players: [{ id: 'o1', firstName: 'A', lastName: 'B', jerseyNumber: null, primaryPosition: null, bats: null, throws: null }] }).success).toBe(false);
  });

  it('should refuse names made only of digits', () => {
    expect(addRosterPlayersInputSchema.safeParse({ teamId: TEAM, players: [player(1, { firstName: '123' })] }).success).toBe(false);
    const opponent = { id: uid(1, 'b'), firstName: 'A', lastName: ' 7 ', jerseyNumber: null, primaryPosition: null, bats: null, throws: null };
    expect(addOpponentRosterPlayersInputSchema.safeParse({ opponentTeamId: TEAM, players: [opponent] }).success).toBe(false);
  });

  it('should reuse the single-player field rules', () => {
    expect(addRosterPlayersInputSchema.safeParse({ teamId: TEAM, players: [player(1, { jerseyNumber: 100 })] }).success).toBe(false);
    expect(addRosterPlayersInputSchema.safeParse({ teamId: TEAM, players: [player(1, { lastName: '' })] }).success).toBe(false);
  });

  it('should allow repeated opponent jerseys but only left or right throws', () => {
    const opp = (i: number, extra: Record<string, unknown> = {}) => ({
      id: uid(i, 'b'), firstName: 'A', lastName: 'B', jerseyNumber: '7', primaryPosition: null, bats: null, throws: null, ...extra,
    });
    const base = { opponentTeamId: TEAM };
    expect(addOpponentRosterPlayersInputSchema.safeParse({ ...base, players: [opp(1), opp(2)] }).success).toBe(true);
    expect(addOpponentRosterPlayersInputSchema.safeParse({ ...base, players: [opp(1, { throws: 'switch' })] }).success).toBe(false);
    expect(addOpponentRosterPlayersInputSchema.safeParse({ ...base, players: [opp(1, { jerseyNumber: '' })] }).success).toBe(true);
  });
});
