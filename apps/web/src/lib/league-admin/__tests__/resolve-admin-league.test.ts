import type { LeagueSeat } from '@baseball/database';
import { pickLeagueSeat, shouldRedirectToSetup } from '../resolve-admin-league';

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

  it('does not redirect someone with no seats', () => {
    expect(shouldRedirectToSetup({ hasActiveTeam: false, seats: [] })).toBeNull();
  });
});
