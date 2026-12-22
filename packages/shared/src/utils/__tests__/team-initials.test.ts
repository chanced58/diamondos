import { teamInitials } from '../team-initials';

describe('teamInitials', () => {
  it.each([
    ['Northside Huskies', 'NH'],
    ['northside huskies varsity', 'NH'],
    ['Huskies', 'HU'],
    ["St. Mary's", 'SM'],
    ["A's", 'AS'],
    ['Red-Hawks', 'RH'],
    ['Boise & Meridian', 'BM'],
    ['  12U   Tigers ', '1T'],
    ['Élan Ñandú', 'ÉÑ'],
    ['E\u0301lan N\u0303andu\u0301', '\u00c9\u00d1'],
    ['X', 'X'],
    ['--', ''],
  ])('should turn %s into %s', (name, initials) => {
    expect(teamInitials(name)).toBe(initials);
  });
});
