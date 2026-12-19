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
    expect(out[0].playerId).toBe('now');
  });

  it('suggests a former player', () => {
    const out = suggestRosterMatches([row(3, null, 'Jon', 'Smith')], [player('old', 'Jon', 'Smith', null, false)]);
    expect(out[0]).toMatchObject({ playerId: 'old', reason: 'full_name' });
  });

  it('falls back to a similar name', () => {
    const out = suggestRosterMatches([row(3, '7', 'J', 'Smith')], [player('a', 'Jon', 'Smith', 7)]);
    expect(out[0].playerId).toBe('a');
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
  });
});
