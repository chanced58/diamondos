import type { GameChangerPlayerLine } from '../game-export';
import { suggestRosterMatches, type RosterMatchCandidate } from '../roster-match';

function row(line: number, jerseyNumber: string | null, firstName: string, lastName: string): GameChangerPlayerLine {
  return { line, jerseyNumber, firstName, lastName, batting: null, pitching: null, fielding: null };
}
function player(
  playerId: string,
  firstName: string,
  lastName: string,
  jerseyNumber: number | null,
  isActive = true,
): RosterMatchCandidate {
  return { playerId, firstName, lastName, jerseyNumber, isActive };
}

describe('suggestRosterMatches', () => {
  it('matches on jersey number and last name', () => {
    const out = suggestRosterMatches([row(3, '12', 'Jon', 'Smith')], [player('a', 'Jonathan', 'Smith', 12)]);
    expect(out).toEqual([{ line: 3, playerId: 'a', reason: 'jersey_and_last_name' }]);
  });

  it('matches on full name when the jersey differs', () => {
    const out = suggestRosterMatches([row(3, '99', 'Jon', 'Smith')], [player('a', 'Jon', 'Smith', 12)]);
    expect(out[0]).toMatchObject({ playerId: 'a', reason: 'full_name' });
  });

  it('matches a blank jersey with a unique full name', () => {
    const out = suggestRosterMatches([row(3, null, 'Jon', 'Smith')], [player('a', 'Jon', 'Smith', null)]);
    expect(out[0]).toMatchObject({ playerId: 'a', reason: 'full_name' });
  });

  it('suggests no one when two roster players share the name', () => {
    const out = suggestRosterMatches(
      [row(3, null, 'Jon', 'Smith')],
      [player('a', 'Jon', 'Smith', 1), player('b', 'Jon', 'Smith', 2)],
    );
    expect(out).toEqual([{ line: 3, playerId: null, reason: null }]);
  });

  it('prefers the one active player when a former player shares the name', () => {
    const out = suggestRosterMatches(
      [row(3, null, 'Jon', 'Smith')],
      [player('old', 'Jon', 'Smith', 1, false), player('now', 'Jon', 'Smith', 2, true)],
    );
    expect(out[0]).toMatchObject({ playerId: 'now', reason: 'full_name' });
  });

  it('suggests a former player', () => {
    const out = suggestRosterMatches([row(3, null, 'Jon', 'Smith')], [player('old', 'Jon', 'Smith', null, false)]);
    expect(out[0]).toMatchObject({ playerId: 'old', reason: 'full_name' });
  });

  it('labels a jersey and last name match even when the first name is abbreviated', () => {
    const out = suggestRosterMatches([row(3, '7', 'J', 'Smith')], [player('a', 'Jon', 'Smith', 7)]);
    expect(out[0]).toMatchObject({ playerId: 'a', reason: 'jersey_and_last_name' });
  });

  it('suggests no one when nothing is close', () => {
    const out = suggestRosterMatches([row(3, '7', 'Al', 'Jones')], [player('a', 'Jon', 'Smith', 7)]);
    expect(out[0]).toEqual({ line: 3, playerId: null, reason: null });
  });

  it('never suggests the same player for two rows', () => {
    const out = suggestRosterMatches(
      [row(3, null, 'Jon', 'Smith'), row(4, null, 'Jon', 'Smith'), row(5, null, 'Al', 'Lee')],
      [player('a', 'Jon', 'Smith', 1), player('b', 'Al', 'Lee', 2)],
    );
    expect(out.map((s) => s.playerId)).toEqual([null, null, 'b']);
    expect(out.map((s) => s.reason)).toEqual([null, null, 'full_name']);
  });

  it('matches names ignoring case and accents', () => {
    const out = suggestRosterMatches([row(3, null, 'JOSE', 'garcía')], [player('a', 'José', 'Garcia', null)]);
    expect(out[0]).toEqual({ line: 3, playerId: 'a', reason: 'full_name' });
  });

  it('treats a non-digit jersey as blank', () => {
    const out = suggestRosterMatches([row(3, '#7', 'Jon', 'Smith')], [player('a', 'Jonathan', 'Smith', 7)]);
    expect(out[0].reason).not.toBe('jersey_and_last_name');
  });

  it('picks the active player when two share jersey and last name and one is former', () => {
    const out = suggestRosterMatches(
      [row(3, '7', 'Jon', 'Smith')],
      [player('old', 'Al', 'Smith', 7, false), player('now', 'Bo', 'Smith', 7, true)],
    );
    expect(out[0]).toEqual({ line: 3, playerId: 'now', reason: 'jersey_and_last_name' });
  });

  it('suggests no one when two active players share jersey and last name', () => {
    const out = suggestRosterMatches(
      [row(3, '7', 'Jon', 'Smith')],
      [player('a', 'Al', 'Smith', 7), player('b', 'Bo', 'Smith', 7)],
    );
    expect(out[0]).toEqual({ line: 3, playerId: null, reason: null });
  });

  it('suggests no one for a last name plus first initial alone (scores 0.55, under the 0.6 threshold)', () => {
    const out = suggestRosterMatches([row(3, '9', 'Jon', 'Smith')], [player('a', 'Jonny', 'Smith', 7)]);
    expect(out[0]).toEqual({ line: 3, playerId: null, reason: null });
  });

  it('suggests no one when the similar-name score is below the threshold', () => {
    const out = suggestRosterMatches([row(3, '9', 'Pat', 'Smith')], [player('a', 'Jon', 'Smith', 7)]);
    expect(out[0]).toEqual({ line: 3, playerId: null, reason: null });
  });
});
