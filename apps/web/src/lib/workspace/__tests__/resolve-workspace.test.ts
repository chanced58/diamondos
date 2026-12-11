import type { LeagueSeat } from '@baseball/database';
import {
  buildWorkspaceOptions,
  resolveWorkspace,
  workspaceCount,
  workspaceKey,
  type WorkspaceOrganization,
  type WorkspaceTeam,
} from '../resolve-workspace';

const team: WorkspaceTeam = { id: 't1', name: 'North Star', subtitle: null, logoUrl: null };
const boise: WorkspaceOrganization = {
  id: 'o1', name: 'Boise Mens', slug: 'boise-mens', logoUrl: null, autoCreated: false,
};
const solo: WorkspaceOrganization = {
  id: 'o2', name: 'Solo League', slug: 'solo-league-org', logoUrl: null, autoCreated: true,
};

function seat(id: string, name: string, orgId: string | null, orgName: string | null, role: LeagueSeat['role'] = 'league_admin'): LeagueSeat {
  return {
    id, name, description: null, logo_url: null, state_code: null,
    setup_completed_at: '2026-01-01', slug: id, league_type: null, level: null,
    current_season: null, organization_id: orgId, organization_name: orgName, role,
  } as LeagueSeat;
}
const msbl18 = seat('l1', 'MSBL 18+', 'o1', 'Boise Mens');
const msbl33 = seat('l2', 'MSBL 33+', 'o1', 'Boise Mens');
const soloSeat = seat('l3', 'Solo League', 'o2', 'Solo League');
const seats = [msbl18, msbl33, soloSeat];
const orgs = [boise, solo];

const base = {
  pathKind: null, pathOrganizationSlug: null, requestedLeagueId: null,
  adminOnlyLeaguePage: false, remembered: null, rememberedLeagueId: null,
  activeTeam: team, activeTeamLeagueId: null, seats, organizations: orgs,
} as const;

describe('resolveWorkspace', () => {
  it("should show the organization named in the path when the user admins it", () => {
    const w = resolveWorkspace({ ...base, pathKind: 'organization', pathOrganizationSlug: 'boise-mens' });
    expect(w).toEqual({ kind: 'organization', organization: boise });
  });

  it("should show the automatic organization's league, marked via that organization, on its page", () => {
    const w = resolveWorkspace({ ...base, pathKind: 'organization', pathOrganizationSlug: 'solo-league-org' });
    expect(w).toEqual({ kind: 'league', league: soloSeat, automaticOrganization: solo });
  });

  it('should mark a league of an automatic organization on any league page, and a real-organization league not', () => {
    const a = resolveWorkspace({ ...base, pathKind: 'league', requestedLeagueId: 'l3' });
    expect(a).toEqual({ kind: 'league', league: soloSeat, automaticOrganization: solo });
    const b = resolveWorkspace({ ...base, pathKind: 'league', requestedLeagueId: 'l1' });
    expect(b).toEqual({ kind: 'league', league: msbl18, automaticOrganization: null });
  });

  it("should fall back to the remembered workspace when the path names an organization the user doesn't admin", () => {
    const w = resolveWorkspace({ ...base, pathKind: 'organization', pathOrganizationSlug: 'nope', remembered: { kind: 'league' } });
    expect(w?.kind).toBe('league');
  });

  it('should show the requested league on a league page when the user holds that seat', () => {
    const w = resolveWorkspace({ ...base, pathKind: 'league', requestedLeagueId: 'l2' });
    expect(w).toMatchObject({ kind: 'league', league: msbl33 });
  });

  it('should ignore a requested league the user holds no seat in and use the remembered league', () => {
    const w = resolveWorkspace({ ...base, pathKind: 'league', requestedLeagueId: 'zzz', rememberedLeagueId: 'l2' });
    expect(w).toMatchObject({ kind: 'league', league: msbl33 });
  });

  it('should use the first admin seat on an admin-only league page when the remembered seat is a manager seat', () => {
    const mgr = seat('l0', 'Aaa', 'o1', 'Boise Mens', 'league_manager');
    const w = resolveWorkspace({
      ...base, pathKind: 'league', adminOnlyLeaguePage: true, rememberedLeagueId: 'l0',
      seats: [mgr, msbl18, msbl33, soloSeat],
    });
    expect(w).toMatchObject({ kind: 'league', league: msbl18 });
  });

  it('should show the active team on a team page', () => {
    expect(resolveWorkspace({ ...base, pathKind: 'team' })).toEqual({ kind: 'team', team });
  });

  it('should fall back to the remembered workspace on a team page when the user has no team', () => {
    const w = resolveWorkspace({ ...base, pathKind: 'team', activeTeam: null, remembered: { kind: 'organization', slug: 'boise-mens' } });
    expect(w).toEqual({ kind: 'organization', organization: boise });
  });

  it('should use the remembered organization on a context-free page', () => {
    const w = resolveWorkspace({ ...base, remembered: { kind: 'organization', slug: 'boise-mens' } });
    expect(w).toEqual({ kind: 'organization', organization: boise });
  });

  it('should resolve a remembered automatic organization to its league', () => {
    const w = resolveWorkspace({ ...base, remembered: { kind: 'organization', slug: 'solo-league-org' } });
    expect(w).toEqual({ kind: 'league', league: soloSeat, automaticOrganization: solo });
  });

  it('should ignore a stale remembered organization and show the active team', () => {
    const w = resolveWorkspace({ ...base, remembered: { kind: 'organization', slug: 'gone' } });
    expect(w).toEqual({ kind: 'team', team });
  });

  it('should fall back to team, then first seat, then first organization when nothing is remembered', () => {
    expect(resolveWorkspace(base)).toEqual({ kind: 'team', team });
    expect(resolveWorkspace({ ...base, activeTeam: null })).toMatchObject({ kind: 'league', league: msbl18 });
    expect(resolveWorkspace({ ...base, activeTeam: null, seats: [] })).toEqual({ kind: 'organization', organization: boise });
  });

  it('should fall back on a league page when the user holds no seat', () => {
    expect(resolveWorkspace({ ...base, pathKind: 'league', requestedLeagueId: 'l1', seats: [] })).toEqual({
      kind: 'team',
      team,
    });
    const remembered = resolveWorkspace({
      ...base,
      pathKind: 'league',
      seats: [],
      activeTeam: null,
      remembered: { kind: 'organization', slug: 'boise-mens' },
    });
    expect(remembered).toEqual({ kind: 'organization', organization: boise });
  });

  it('should resolve a remembered league through the remembered league id on a context-free page', () => {
    const w = resolveWorkspace({ ...base, remembered: { kind: 'league' }, rememberedLeagueId: 'l2' });
    expect(w).toEqual({ kind: 'league', league: msbl33, automaticOrganization: null });
  });

  it('should fall through a remembered team when the user has no active team', () => {
    const w = resolveWorkspace({ ...base, activeTeam: null, remembered: { kind: 'team' } });
    expect(w).toMatchObject({ kind: 'league', league: msbl18 });
  });

  it('should return null when the only organization is automatic and the user holds no seat', () => {
    expect(resolveWorkspace({ ...base, activeTeam: null, seats: [], organizations: [solo] })).toBeNull();
  });

  it('should return null for a user with no team, seat or organization', () => {
    expect(resolveWorkspace({ ...base, activeTeam: null, seats: [], organizations: [] })).toBeNull();
  });
});

describe('buildWorkspaceOptions', () => {
  it('should leave automatic organizations out of the selector options and group leagues by organization', () => {
    const standalone = seat('l4', 'Free League', null, null);
    const o = buildWorkspaceOptions([team], [soloSeat, standalone, msbl33, msbl18], orgs);
    expect(o.teams).toEqual([team]);
    expect(o.organizations).toEqual([boise]);
    expect(o.leagueGroups.map((g) => g.label)).toEqual(['Boise Mens', 'Solo League', 'Other leagues']);
    expect(o.leagueGroups[0].leagues.map((l) => l.id)).toEqual(['l1', 'l2']);
  });

  it('should count teams, real organizations and seats', () => {
    expect(workspaceCount(buildWorkspaceOptions([team], [msbl18, msbl33], orgs))).toBe(4);
  });
});

describe('workspaceKey', () => {
  it('should key by kind and id', () => {
    expect(workspaceKey({ kind: 'team', team })).toBe('team:t1');
    expect(workspaceKey({ kind: 'league', league: msbl18, automaticOrganization: null })).toBe('league:l1');
    expect(workspaceKey({ kind: 'organization', organization: boise })).toBe('organization:o1');
  });
});
