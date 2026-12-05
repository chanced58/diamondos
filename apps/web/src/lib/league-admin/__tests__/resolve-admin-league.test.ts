import type { LeagueSeat } from '@baseball/database';
import { leagueStaffLanding, pickAdminSeat, pickLeagueSeat, pickSidebarLeague, shouldRedirectToSetup } from '../resolve-admin-league';

function seat(id: string, overrides: Partial<LeagueSeat> = {}): LeagueSeat {
  return {
    id,
    name: `League ${id}`,
    description: null,
    logo_url: null,
    state_code: null,
    setup_completed_at: '2026-11-01T00:00:00.000Z',
    slug: id,
    role: 'league_admin',
    organization_id: null,
    organization_name: null,
    league_type: null,
    level: null,
    current_season: null,
    ...overrides,
  };
}

const A = seat('league-a');
const B = seat('league-b');
const C = seat('league-c');
const SET = seat('league-set');
const UNSET = seat('league-unset', { setup_completed_at: null });

describe('pickLeagueSeat', () => {
  it('prefers the requested league over the remembered one', () => {
    expect(pickLeagueSeat([A, B, C], { requestedLeagueId: C.id, rememberedLeagueId: B.id })).toBe(C);
  });

  it('skips a requested league the user has no seat in', () => {
    expect(pickLeagueSeat([A, B], { requestedLeagueId: 'someone-elses' })).toBe(A);
  });

  it('skips a remembered league the user has lost', () => {
    expect(pickLeagueSeat([B], { rememberedLeagueId: A.id })).toBe(B);
  });

  it('uses the remembered league before the active team\'s league', () => {
    expect(pickLeagueSeat([A, B, C], { rememberedLeagueId: B.id, activeTeamLeagueId: C.id })).toBe(B);
  });

  it("uses the active team's league before the first seat", () => {
    expect(pickLeagueSeat([A, B], { activeTeamLeagueId: B.id })).toBe(B);
  });

  it('returns null with no seats', () => {
    expect(pickLeagueSeat([], { requestedLeagueId: A.id, rememberedLeagueId: A.id })).toBeNull();
  });
});

describe('shouldRedirectToSetup', () => {
  it('sends a sole un-set-up league to the wizard', () => {
    expect(shouldRedirectToSetup({ hasActiveTeam: false, seats: [UNSET] })).toBe(
      `/league/setup?leagueId=${UNSET.id}`,
    );
  });

  it('does not redirect someone with several leagues, one not set up', () => {
    expect(shouldRedirectToSetup({ hasActiveTeam: false, seats: [SET, UNSET] })).toBeNull();
  });

  it('does not redirect someone with a team', () => {
    expect(shouldRedirectToSetup({ hasActiveTeam: true, seats: [UNSET] })).toBeNull();
  });

  it('does not redirect a sole league that is set up', () => {
    expect(shouldRedirectToSetup({ hasActiveTeam: false, seats: [SET] })).toBeNull();
  });

  it('does not redirect when already on the setup page', () => {
    expect(
      shouldRedirectToSetup({ hasActiveTeam: false, seats: [UNSET], currentPath: '/league/setup' }),
    ).toBeNull();
  });

  it('ignores the path on other routes', () => {
    expect(
      shouldRedirectToSetup({ hasActiveTeam: false, seats: [UNSET], currentPath: '/league/admin' }),
    ).toBe(`/league/setup?leagueId=${UNSET.id}`);
    expect(
      shouldRedirectToSetup({ hasActiveTeam: false, seats: [UNSET], currentPath: '/league/setupx' }),
    ).toBe(`/league/setup?leagueId=${UNSET.id}`);
  });

  it('does not redirect someone with no seats', () => {
    expect(shouldRedirectToSetup({ hasActiveTeam: false, seats: [] })).toBeNull();
  });
});

describe('pickAdminSeat', () => {
  const MANAGER = seat('league-manager', { role: 'league_manager' });
  const ADMIN_1 = seat('league-admin-1');
  const ADMIN_2 = seat('league-admin-2');

  it('falls back to the first admin seat when the default pick is a manager seat', () => {
    expect(pickAdminSeat([MANAGER, ADMIN_1, ADMIN_2], {})).toBe(ADMIN_1);
  });

  it('falls back to the first admin seat when the remembered league is a manager seat', () => {
    expect(pickAdminSeat([ADMIN_1, MANAGER], { rememberedLeagueId: MANAGER.id })).toBe(ADMIN_1);
  });

  it('keeps an explicit ?leagueId= even when it is a manager seat', () => {
    expect(pickAdminSeat([MANAGER, ADMIN_1], { requestedLeagueId: MANAGER.id })).toBe(MANAGER);
  });

  it('keeps the default pick when it is an admin seat', () => {
    expect(pickAdminSeat([ADMIN_2, ADMIN_1], { activeTeamLeagueId: ADMIN_1.id })).toBe(ADMIN_1);
  });

  it('returns the manager seat when the user admins no league', () => {
    expect(pickAdminSeat([MANAGER], {})).toBe(MANAGER);
  });
});

describe('pickSidebarLeague', () => {
  const TEAM_LEAGUE = seat('team-league');

  it('uses the remembered seat over the team\'s league', () => {
    expect(pickSidebarLeague({ seats: [A, B], rememberedLeagueId: B.id, teamLeague: A })?.id).toBe(B.id);
  });

  it('ignores a remembered league the user has no seat in', () => {
    expect(
      pickSidebarLeague({ seats: [A, B], rememberedLeagueId: 'someone-elses', teamLeague: TEAM_LEAGUE })?.id,
    ).toBe(TEAM_LEAGUE.id);
  });

  it("falls back to the team's league, then the first seat", () => {
    expect(pickSidebarLeague({ seats: [A, B], rememberedLeagueId: null, teamLeague: TEAM_LEAGUE })?.id).toBe(
      TEAM_LEAGUE.id,
    );
    expect(pickSidebarLeague({ seats: [A, B], rememberedLeagueId: null, teamLeague: null })?.id).toBe(A.id);
  });

  it('keeps a seat that is not set up', () => {
    expect(pickSidebarLeague({ seats: [A, UNSET], rememberedLeagueId: UNSET.id, teamLeague: null })?.id).toBe(
      UNSET.id,
    );
    expect(pickSidebarLeague({ seats: [UNSET], rememberedLeagueId: null, teamLeague: null })?.id).toBe(UNSET.id);
  });

  it('team-only member gets the team league', () => {
    expect(pickSidebarLeague({ seats: [], rememberedLeagueId: A.id, teamLeague: TEAM_LEAGUE })?.id).toBe(
      TEAM_LEAGUE.id,
    );
    expect(pickSidebarLeague({ seats: [], rememberedLeagueId: null, teamLeague: null })).toBeNull();
  });
});

describe('leagueStaffLanding', () => {
  it('sends league staff with no team to League Admin', () => {
    expect(leagueStaffLanding({ hasActiveTeam: false, seats: [SET] })).toBe('/league/admin');
    expect(leagueStaffLanding({ hasActiveTeam: false, seats: [SET, UNSET] })).toBe('/league/admin');
  });

  it('leaves league staff who have a team on the dashboard', () => {
    expect(leagueStaffLanding({ hasActiveTeam: true, seats: [SET] })).toBeNull();
  });

  it('never redirects someone with no league seat', () => {
    expect(leagueStaffLanding({ hasActiveTeam: false, seats: [] })).toBeNull();
  });
});
