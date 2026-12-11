import { workspaceDestination } from '../workspace-destination';

describe('workspaceDestination', () => {
  it('should send a team switch to the dashboard', () => {
    expect(workspaceDestination({ kind: 'team' }, '/league/admin', '?leagueId=L1')).toBe('/dashboard');
  });

  it('should keep the path and season of a league list page', () => {
    expect(workspaceDestination({ kind: 'league', id: 'L2' }, '/league/admin/games', '?season=2026')).toBe(
      '/league/admin/games?season=2026&leagueId=L2',
    );
  });

  it('should send a league switch from a team page to League Admin', () => {
    expect(workspaceDestination({ kind: 'league', id: 'L2' }, '/dashboard', '')).toBe('/league/admin?leagueId=L2');
  });

  it('should encode the league id when falling back to League Admin', () => {
    expect(workspaceDestination({ kind: 'league', id: 'a b' }, '/settings', '')).toBe('/league/admin?leagueId=a%20b');
  });

  it('should send an organization switch to its page', () => {
    expect(workspaceDestination({ kind: 'organization', slug: 'boise mens' }, '/dashboard', '')).toBe(
      '/organization/boise%20mens',
    );
  });
});
