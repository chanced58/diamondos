import { leagueSwitchDestination } from '../league-switch-destination';

const OLD = 'old-league';
const NEW = 'new-league';
const params = (query: string) => new URLSearchParams(query);

describe('leagueSwitchDestination', () => {
  it.each([
    '/league/admin',
    '/league/admin/players',
    '/league/admin/games',
    '/league/admin/games/unmatched',
    '/league/admin/fields',
    '/league/admin/schedule',
    '/league/admin/import',
    '/league/admin/announcements',
  ])('should keep the list page %s with the new league', (pathname) => {
    expect(leagueSwitchDestination(pathname, params(`leagueId=${OLD}`), NEW)).toBe(`${pathname}?leagueId=${NEW}`);
  });

  it('should add the new league to a list page opened without one', () => {
    expect(leagueSwitchDestination('/league/admin/players', params(''), NEW)).toBe(`/league/admin/players?leagueId=${NEW}`);
    expect(leagueSwitchDestination('/league/admin', null, NEW)).toBe(`/league/admin?leagueId=${NEW}`);
  });

  it('should keep a list page’s other query parameters', () => {
    expect(leagueSwitchDestination('/league/admin/games', params(`leagueId=${OLD}&season=2027`), NEW)).toBe(
      `/league/admin/games?leagueId=${NEW}&season=2027`,
    );
  });

  it('should ignore a trailing slash on a list page', () => {
    expect(leagueSwitchDestination('/league/admin/players/', params(`leagueId=${OLD}`), NEW)).toBe(
      `/league/admin/players?leagueId=${NEW}`,
    );
  });

  it('should send a player page to the new league’s players', () => {
    expect(leagueSwitchDestination('/league/admin/players/p1', params(`leagueId=${OLD}`), NEW)).toBe(
      `/league/admin/players?leagueId=${NEW}`,
    );
  });

  it('should send a league game page to the new league’s games', () => {
    expect(leagueSwitchDestination('/league/admin/games/g1/result', params(`leagueId=${OLD}`), NEW)).toBe(
      `/league/admin/games?leagueId=${NEW}`,
    );
  });

  it('should send an opponent team page to the new league’s admin page', () => {
    expect(leagueSwitchDestination('/league/admin/opponent-teams/o1', params(`leagueId=${OLD}`), NEW)).toBe(
      `/league/admin?leagueId=${NEW}`,
    );
  });

  it('should send the setup wizard to the new league’s admin page', () => {
    expect(leagueSwitchDestination('/league/setup', params(`leagueId=${OLD}`), NEW)).toBe(`/league/admin?leagueId=${NEW}`);
  });

  it('should leave every other page to a refresh', () => {
    expect(leagueSwitchDestination('/dashboard', params(''), NEW)).toBeNull();
    expect(leagueSwitchDestination('/league', params(''), NEW)).toBeNull();
    expect(leagueSwitchDestination('/league/administrator', params(''), NEW)).toBeNull();
  });

  it('should encode the new league id', () => {
    expect(leagueSwitchDestination('/league/admin', null, 'a b&c')).toBe('/league/admin?leagueId=a+b%26c');
  });
});
