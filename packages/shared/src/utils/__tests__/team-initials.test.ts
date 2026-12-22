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
    ['X', 'X'],
    ['--', ''],
  ])('should turn %s into %s', (name, initials) => {
    expect(teamInitials(name)).toBe(initials);
  });
});
