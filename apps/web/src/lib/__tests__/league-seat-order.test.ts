import { sortLeagueSeats } from '@baseball/database';

const seat = (id: string, name: string, organization_name: string | null) => ({
  id,
  name,
  organization_name,
});

describe('sortLeagueSeats', () => {
  it('orders by organization name ascending', () => {
    const sorted = sortLeagueSeats([seat('1', 'A', 'Zeta'), seat('2', 'A', 'Alpha')]);
    expect(sorted.map((s) => s.id)).toEqual(['2', '1']);
  });

  it('puts standalone leagues after every organization league', () => {
    const sorted = sortLeagueSeats([seat('1', 'A', null), seat('2', 'Z', 'Zeta'), seat('3', 'B', 'Alpha')]);
    expect(sorted.map((s) => s.id)).toEqual(['3', '2', '1']);
  });

  it('orders leagues in the same organization by league name', () => {
    const sorted = sortLeagueSeats([seat('1', 'Beta', 'Org'), seat('2', 'Alpha', 'Org')]);
    expect(sorted.map((s) => s.id)).toEqual(['2', '1']);
  });

  it('breaks a same-organization same-name tie by id', () => {
    const sorted = sortLeagueSeats([seat('b', 'Same', 'Org'), seat('a', 'Same', 'Org')]);
    expect(sorted.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('orders two standalone leagues by league name', () => {
    const sorted = sortLeagueSeats([seat('1', 'Beta', null), seat('2', 'Alpha', null)]);
    expect(sorted.map((s) => s.id)).toEqual(['2', '1']);
  });

  it('does not mutate its input', () => {
    const input = [seat('1', 'B', null), seat('2', 'A', null)];
    sortLeagueSeats(input);
    expect(input.map((s) => s.id)).toEqual(['1', '2']);
  });
});
