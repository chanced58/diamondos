import type { LeagueSeat } from '@baseball/database';
import type { Workspace, WorkspaceOptions } from '../resolve-workspace';
import { workspaceMatchesPage } from '../workspace-page-match';

function seat(id: string, organizationId = 'O1'): LeagueSeat {
  return {
    id,
    name: id,
    description: null,
    logo_url: null,
    state_code: null,
    setup_completed_at: '2026-01-01T00:00:00Z',
    slug: id.toLowerCase(),
    role: 'league_admin',
    organization_id: organizationId,
    organization_name: 'Boise',
    league_type: null,
    level: null,
    current_season: null,
  };
}

const lions = { id: 'T1', name: 'Lions', subtitle: null, logoUrl: null };
const tigers = { id: 'T2', name: 'Tigers', subtitle: null, logoUrl: null };
const boise = { id: 'O1', name: 'Boise', slug: 'boise', logoUrl: null, autoCreated: false };
const solo = { id: 'O2', name: 'Solo', slug: 'solo', logoUrl: null, autoCreated: true };
const a = seat('LA');
const b = seat('LB');
const c = seat('LC', 'O2');

const all: WorkspaceOptions = {
  teams: [lions, tigers],
  organizations: [boise],
  leagueGroups: [{ label: 'Boise', leagues: [a, b] }, { label: 'Solo', leagues: [c] }],
};
const none: WorkspaceOptions = { teams: [], organizations: [], leagueGroups: [] };

const team: Workspace = { kind: 'team', team: lions };
const leagueA: Workspace = { kind: 'league', league: a, automaticOrganization: null };
const organization: Workspace = { kind: 'organization', organization: boise };

const automaticOrganizations = [{ id: solo.id, slug: solo.slug }];

function page(pathname: string, leagueId: string | null = null) {
  return { pathname, leagueId, isPlatformAdmin: false, automaticOrganizations };
}

describe('workspaceMatchesPage', () => {
  it('should match any workspace on a context-free page', () => {
    expect(workspaceMatchesPage(leagueA, all, page('/settings/appearance'))).toBe(true);
    expect(workspaceMatchesPage(null, none, page('/training'))).toBe(true);
  });

  it('should not match a league workspace on a team page for a user with a team', () => {
    expect(workspaceMatchesPage(leagueA, all, page('/dashboard'))).toBe(false);
    expect(workspaceMatchesPage(team, all, page('/dashboard'))).toBe(true);
  });

  it('should match on a team page when the user has no team to show', () => {
    expect(workspaceMatchesPage(leagueA, { ...all, teams: [] }, page('/messages'))).toBe(true);
  });

  it('should not match a team workspace on a league page for a user with a seat', () => {
    expect(workspaceMatchesPage(team, all, page('/league/admin'))).toBe(false);
    expect(workspaceMatchesPage(leagueA, all, page('/league/admin'))).toBe(true);
    expect(workspaceMatchesPage(team, { ...all, leagueGroups: [] }, page('/league/admin'))).toBe(true);
  });

  it('should not match another league than the held one the page asks for', () => {
    expect(workspaceMatchesPage(leagueA, all, page('/league/admin/players', 'LB'))).toBe(false);
    expect(workspaceMatchesPage(leagueA, all, page('/league/admin/players', 'LA'))).toBe(true);
    expect(workspaceMatchesPage(leagueA, all, page('/league/admin/players', 'someone-elses'))).toBe(true);
  });

  it('should match an organization page only to that organization', () => {
    expect(workspaceMatchesPage(organization, all, page('/organization/boise/home'))).toBe(true);
    expect(workspaceMatchesPage(team, all, page('/organization/boise'))).toBe(false);
    expect(workspaceMatchesPage(leagueA, all, page('/organization/boise'))).toBe(false);
  });

  it("should match an automatic organization's page only to its league", () => {
    const soloLeague: Workspace = { kind: 'league', league: c, automaticOrganization: solo };
    expect(workspaceMatchesPage(soloLeague, all, page('/organization/solo'))).toBe(true);
    expect(workspaceMatchesPage(team, all, page('/organization/solo'))).toBe(false);
    expect(workspaceMatchesPage(leagueA, all, page('/organization/solo'))).toBe(false);
  });

  it("should match an automatic organization's page when the user holds none of its leagues", () => {
    const noSoloSeat = { ...all, leagueGroups: [{ label: 'Boise', leagues: [a, b] }] };
    expect(workspaceMatchesPage(team, noSoloSeat, page('/organization/solo'))).toBe(true);
  });

  it("should ignore organizations the user doesn't hold", () => {
    expect(workspaceMatchesPage(team, all, page('/organization/elsewhere'))).toBe(true);
    expect(workspaceMatchesPage(organization, all, page('/organization/elsewhere'))).toBe(true);
  });

  it("should match a team's pages only to that team when the user holds it", () => {
    expect(workspaceMatchesPage(team, all, page('/teams/T1/admin'))).toBe(true);
    expect(workspaceMatchesPage(team, all, page('/teams/T2/admin'))).toBe(false);
    expect(workspaceMatchesPage(team, all, page('/teams/someone-elses/admin'))).toBe(true);
    expect(workspaceMatchesPage(team, all, page('/teams'))).toBe(true);
  });

  it('should treat /admin as context-free for platform admins', () => {
    expect(
      workspaceMatchesPage(null, all, { pathname: '/admin', leagueId: null, isPlatformAdmin: true, automaticOrganizations: [] }),
    ).toBe(true);
    expect(workspaceMatchesPage(leagueA, all, page('/admin'))).toBe(false);
  });
});
