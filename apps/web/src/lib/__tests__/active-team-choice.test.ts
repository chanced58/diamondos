import { chooseActiveTeam, sidebarRoleLabel } from '../active-team-choice';

const admirals = { id: 'team-admirals', name: 'Admirals' };
const bombers = { id: 'team-bombers', name: 'Bombers' };

describe('chooseActiveTeam', () => {
  it('should use the first team the user is on when no team was picked', () => {
    const choice = chooseActiveTeam({
      memberTeams: [
        { role: 'head_coach', team: admirals },
        { role: 'assistant_coach', team: bombers },
      ],
      cookieTeamId: undefined,
      isPlatformAdmin: false,
    });
    expect(choice).toEqual({ kind: 'member', team: admirals, role: 'head_coach' });
  });

  it('should switch to another team the user is on when the cookie names it', () => {
    const choice = chooseActiveTeam({
      memberTeams: [
        { role: 'head_coach', team: admirals },
        { role: 'assistant_coach', team: bombers },
      ],
      cookieTeamId: bombers.id,
      isPlatformAdmin: false,
    });
    expect(choice).toEqual({ kind: 'member', team: bombers, role: 'assistant_coach' });
  });

  it('should ignore a cookie naming a team a league admin with no team is not on', () => {
    const choice = chooseActiveTeam({
      memberTeams: [],
      cookieTeamId: admirals.id,
      isPlatformAdmin: false,
    });
    expect(choice).toBeNull();
  });

  it('should keep the user on their own team when the cookie names a team they are not on', () => {
    const choice = chooseActiveTeam({
      memberTeams: [{ role: 'head_coach', team: bombers }],
      cookieTeamId: admirals.id,
      isPlatformAdmin: false,
    });
    expect(choice).toEqual({ kind: 'member', team: bombers, role: 'head_coach' });
  });

  it('should let a platform admin enter any team through the cookie', () => {
    const choice = chooseActiveTeam({
      memberTeams: [],
      cookieTeamId: admirals.id,
      isPlatformAdmin: true,
    });
    expect(choice).toEqual({ kind: 'entered', teamId: admirals.id });
  });

  it('should skip membership rows whose team could not be read', () => {
    const choice = chooseActiveTeam({
      memberTeams: [
        { role: 'head_coach', team: null },
        { role: 'parent', team: bombers },
      ],
      cookieTeamId: undefined,
      isPlatformAdmin: false,
    });
    expect(choice).toEqual({ kind: 'member', team: bombers, role: 'parent' });
  });
});

describe('sidebarRoleLabel', () => {
  it('should name the role the user holds on the team shown', () => {
    expect(
      sidebarRoleLabel({ teamRole: 'parent', isPlatformAdmin: false, isOrganizationAdmin: true, leagueRole: 'league_admin' }),
    ).toBe('Parent');
  });

  it('should name an organization admin with no team', () => {
    expect(
      sidebarRoleLabel({ teamRole: null, isPlatformAdmin: false, isOrganizationAdmin: true, leagueRole: 'league_admin' }),
    ).toBe('Organization Admin');
  });

  it('should name a league admin or manager with no team', () => {
    expect(
      sidebarRoleLabel({ teamRole: null, isPlatformAdmin: false, isOrganizationAdmin: false, leagueRole: 'league_admin' }),
    ).toBe('League Admin');
    expect(
      sidebarRoleLabel({ teamRole: null, isPlatformAdmin: false, isOrganizationAdmin: false, leagueRole: 'league_manager' }),
    ).toBe('League Manager');
  });

  it('should name a platform admin who entered a team as an admin', () => {
    expect(
      sidebarRoleLabel({ teamRole: null, isPlatformAdmin: true, isOrganizationAdmin: false, leagueRole: null }),
    ).toBe('Admin');
  });

  it('should never call a user with no role a head coach', () => {
    expect(
      sidebarRoleLabel({ teamRole: null, isPlatformAdmin: false, isOrganizationAdmin: false, leagueRole: null }),
    ).toBeUndefined();
  });
});
