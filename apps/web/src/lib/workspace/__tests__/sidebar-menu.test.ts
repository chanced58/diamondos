import type { LeagueSeat } from '@baseball/database';
import { Feature } from '@baseball/shared';
import { buildSidebarMenu, type MenuItem } from '../sidebar-menu';
import type { Workspace } from '../resolve-workspace';

type Input = Parameters<typeof buildSidebarMenu>[0];

const seat = (role: LeagueSeat['role'] = 'league_admin'): LeagueSeat =>
  ({ id: 'L1', name: 'MSBL', slug: 'msbl', organization_id: 'o1', role }) as LeagueSeat;

const teamWs: Workspace = {
  kind: 'team',
  team: { id: 't1', name: 'North Star', subtitle: null, logoUrl: null },
};
const leagueWs = (role: LeagueSeat['role'] = 'league_admin'): Workspace => ({
  kind: 'league',
  league: seat(role),
  automaticOrganization: null,
});

function input(over: Partial<Input> = {}): Input {
  return {
    workspace: teamWs,
    hasTeam: true,
    coachesAnyTeam: true,
    coachesActiveTeam: true,
    teamId: 't1',
    teamLeague: null,
    teamFeatures: [],
    leagueFeatures: [],
    leagueSchedulesGames: false,
    organizationLeagues: [],
    heldLeagueIds: [],
    isPlatformAdmin: false,
    showTraining: false,
    isCertified: false,
    hasPlayerProfile: false,
    childProfiles: [],
    showBilling: false,
    showTournaments: true,
    singleWorkspace: false,
    ...over,
  };
}

const hrefs = (items: MenuItem[]): string[] =>
  items.flatMap((i) => (i.type === 'link' ? [i.href] : []));
const labels = (items: MenuItem[]): string[] =>
  items.flatMap((i) => (i.type === 'link' || i.type === 'heading' ? [i.label] : []));
const paid = [Feature.LEAGUE_MANAGEMENT];

describe('buildSidebarMenu', () => {
  it("should give a team workspace today's team items and no league admin items", () => {
    const { context } = buildSidebarMenu(input());
    expect(hrefs(context)).toEqual([
      '/dashboard', '/games', '/compliance', '/messages', '/tournaments', '/teams/t1/roster', '/teams/t1/admin',
    ]);
    expect(hrefs(context).some((h) => h.includes('/league/admin'))).toBe(false);
  });

  it("should leave Tournaments out when none of the user's teams has it", () => {
    const off = { showTournaments: false };
    const noTeam = { ...off, hasTeam: false, teamId: null };
    const menus = [
      input(off),
      input({ ...off, singleWorkspace: true }),
      input({ ...noTeam, workspace: null, singleWorkspace: true }),
      input({ ...noTeam, workspace: leagueWs() }),
    ];
    for (const menu of menus) {
      const items = hrefs(buildSidebarMenu(menu).context);
      expect(items).not.toContain('/tournaments');
      expect(items).toContain('/messages');
    }
  });

  it('should leave Admin out for a member who coaches no team', () => {
    const noCoach = { coachesAnyTeam: false, coachesActiveTeam: false };
    expect(labels(buildSidebarMenu(input(noCoach)).context)).not.toContain('Admin');
    const single = buildSidebarMenu(input({ ...noCoach, singleWorkspace: true }));
    expect(labels(single.context)).not.toContain('Admin');
  });

  it('should send Roster to the team roster, not Team Admin', () => {
    const roster = buildSidebarMenu(input()).context.find((i) => i.type === 'link' && i.label === 'Roster');
    expect(roster).toMatchObject({ href: '/teams/t1/roster' });
  });

  it("should send Admin to the active team's Team Admin page for a coach of that team", () => {
    const admin = buildSidebarMenu(input()).context.find((i) => i.type === 'link' && i.label === 'Admin');
    expect(admin).toMatchObject({ href: '/teams/t1/admin' });
  });

  it("should give a platform admin in a team a Team Admin link to that team's settings", () => {
    const { context } = buildSidebarMenu(input({ isPlatformAdmin: true }));
    const teamAdmin = context.find((i) => i.type === 'link' && i.label === 'Team Admin');
    expect(teamAdmin).toMatchObject({ href: '/teams/t1/admin' });
    expect(labels(context)).not.toContain('Admin');
    const noTeam = buildSidebarMenu(input({ isPlatformAdmin: true, hasTeam: false, teamId: null })).context;
    expect(labels(noTeam)).not.toContain('Team Admin');
  });

  it('should show Admin as the team list to a coach of another team, with a team they play on active', () => {
    const { context } = buildSidebarMenu(input({ coachesAnyTeam: true, coachesActiveTeam: false }));
    expect(hrefs(context)).toContain('/admin');
    expect(hrefs(context)).not.toContain('/teams/t1/admin');
  });

  it('should show Admin to a user with no team, who creates one there', () => {
    const { context } = buildSidebarMenu(
      input({ workspace: null, hasTeam: false, teamId: null, coachesAnyTeam: false, singleWorkspace: true }),
    );
    expect(hrefs(context)).toContain('/admin');
  });

  it('should add Goals & notes after Stats when the plan has goals and notes', () => {
    const withFeature = hrefs(buildSidebarMenu(input({ teamFeatures: [Feature.PLAYER_DEVELOPMENT] })).context);
    expect(withFeature[withFeature.indexOf('/compliance') + 1]).toBe('/goals');
    expect(hrefs(buildSidebarMenu(input()).context)).not.toContain('/goals');
  });

  it('should add Practices when the plan has practice planning', () => {
    const { context } = buildSidebarMenu(input({ teamFeatures: [Feature.PRACTICE_PLANNING] }));
    expect(hrefs(context)).toContain('/practices');
  });

  it("should add the team's League page and League Home only when canShowLeagueNav allows", () => {
    const teamLeague = { id: 'L1', name: 'MSBL', slug: 'msbl' };
    const on = buildSidebarMenu(input({ teamLeague, leagueFeatures: paid })).context;
    expect(hrefs(on)).toEqual(expect.arrayContaining(['/league', '/l/msbl']));
    expect(labels(on)).toContain('MSBL');
    const off = buildSidebarMenu(input({ teamLeague })).context;
    expect(hrefs(off)).not.toContain('/league');
    expect(hrefs(off)).not.toContain('/l/msbl');
  });

  it("should use today's team menu when there is no workspace", () => {
    const { context } = buildSidebarMenu(input({ workspace: null, hasTeam: false, teamId: null }));
    expect(hrefs(context)).toEqual(
      expect.arrayContaining(['/dashboard', '/messages', '/teams', '/admin']),
    );
  });

  it('should give an admin seat every league item with its leagueId', () => {
    const { context } = buildSidebarMenu(
      input({ workspace: leagueWs(), leagueFeatures: paid, leagueSchedulesGames: true }),
    );
    expect(hrefs(context)).toEqual(
      expect.arrayContaining([
        '/league/admin?leagueId=L1',
        '/league/admin/players?leagueId=L1',
        '/league/admin/announcements?leagueId=L1',
        '/league/admin/awards?leagueId=L1',
        '/league/admin/import?leagueId=L1',
        '/l/msbl',
      ]),
    );
    const home = context.find((i) => i.type === 'link' && i.href === '/l/msbl');
    expect(home).toMatchObject({ external: true });
  });

  it('should show Registration right after Awards to league admins on any plan', () => {
    const h = hrefs(buildSidebarMenu(input({ workspace: leagueWs() })).context);
    expect(h[h.indexOf('/league/admin/awards?leagueId=L1') + 1]).toBe('/league/admin/registration?leagueId=L1');
    const item = buildSidebarMenu(input({ workspace: leagueWs() })).context.find(
      (i) => i.type === 'link' && i.href === '/league/admin/registration?leagueId=L1',
    );
    expect(item).toMatchObject({ label: 'Registration', icon: 'team' });
  });

  it('should leave Registration out of a manager seat', () => {
    const h = hrefs(buildSidebarMenu(input({ workspace: leagueWs('league_manager'), leagueFeatures: paid })).context);
    expect(h).not.toContain('/league/admin/registration?leagueId=L1');
  });

  it('should add League Games, Fields and Schedule Builder only when the league schedules games', () => {
    const base = { workspace: leagueWs(), leagueFeatures: paid };
    const off = hrefs(buildSidebarMenu(input(base)).context);
    expect(off).not.toContain('/league/admin/games?leagueId=L1');
    const on = hrefs(buildSidebarMenu(input({ ...base, leagueSchedulesGames: true })).context);
    expect(on).toEqual(
      expect.arrayContaining([
        '/league/admin/games?leagueId=L1',
        '/league/admin/fields?leagueId=L1',
        '/league/admin/schedule?leagueId=L1',
      ]),
    );
  });

  it('should show League Admin, League Players, Awards and Registration on a free plan but hide plan-gated items', () => {
    const h = hrefs(
      buildSidebarMenu(input({ workspace: leagueWs(), leagueSchedulesGames: true })).context,
    );
    expect(h).toEqual([
      '/league/admin?leagueId=L1',
      '/league/admin/players?leagueId=L1',
      '/league/admin/awards?leagueId=L1',
      '/league/admin/registration?leagueId=L1',
    ]);
  });

  it('should give a manager seat League Admin, League Players and League Home on a paid plan', () => {
    const h = hrefs(
      buildSidebarMenu(
        input({
          workspace: leagueWs('league_manager'),
          leagueFeatures: paid,
          leagueSchedulesGames: true,
        }),
      ).context,
    );
    expect(h).toEqual([
      '/league/admin?leagueId=L1',
      '/league/admin/players?leagueId=L1',
      '/l/msbl',
    ]);
  });

  it('should hide League Home from a manager seat on a free plan', () => {
    const h = hrefs(buildSidebarMenu(input({ workspace: leagueWs('league_manager') })).context);
    expect(h).toEqual(['/league/admin?leagueId=L1', '/league/admin/players?leagueId=L1']);
  });

  it("should not unlock a free league's plan-gated items with the user's paid team plan", () => {
    const h = hrefs(
      buildSidebarMenu(
        input({
          workspace: leagueWs(),
          teamFeatures: paid,
          leagueFeatures: [],
          leagueSchedulesGames: true,
        }),
      ).context,
    );
    expect(h).toEqual([
      '/league/admin?leagueId=L1',
      '/league/admin/players?leagueId=L1',
      '/league/admin/awards?leagueId=L1',
      '/league/admin/registration?leagueId=L1',
    ]);
  });

  it('should add an Organization link to a league reached through its automatic organization', () => {
    const ws = {
      ...leagueWs(),
      automaticOrganization: { id: 'o1', name: 'MSBL', slug: 'msbl-org', logoUrl: null, autoCreated: true },
    } as Workspace;
    expect(hrefs(buildSidebarMenu(input({ workspace: ws })).context)).toContain('/organization/msbl-org');
    expect(hrefs(buildSidebarMenu(input({ workspace: leagueWs() })).context)).not.toContain(
      '/organization/msbl-org',
    );
  });

  it('should give an organization Overview, Home page, Registration, Public page and a switch per league', () => {
    const ws: Workspace = {
      kind: 'organization',
      organization: { id: 'o1', name: 'Boise', slug: 'boise', logoUrl: null, autoCreated: false },
    };
    const { context } = buildSidebarMenu(
      input({
        workspace: ws,
        organizationLeagues: [
          { id: 'L1', name: 'A' },
          { id: 'L2', name: 'B' },
        ],
        heldLeagueIds: ['L1', 'L2'],
      }),
    );
    expect(hrefs(context)).toEqual([
      '/organization/boise',
      '/organization/boise/home',
      '/organization/boise/home/announcements',
      '/organization/boise/registration',
      '/o/boise',
    ]);
    expect(context.find((i) => i.type === 'link' && i.href === '/o/boise')).toMatchObject({ external: true });
    expect(context.some((i) => i.type === 'heading' && i.label === 'Leagues')).toBe(true);
    expect(context.filter((i) => i.type === 'switch')).toMatchObject([
      { label: 'A', target: { kind: 'league', id: 'L1' } },
      { label: 'B', target: { kind: 'league', id: 'L2' } },
    ]);
  });

  it('should nest Announcements & sponsors under Home page, then Registration, in the organization menu', () => {
    const ws: Workspace = {
      kind: 'organization',
      organization: { id: 'o1', name: 'Boise', slug: 'boise', logoUrl: null, autoCreated: false },
    };
    const { context } = buildSidebarMenu(input({ workspace: ws }));
    const h = hrefs(context);
    const homeIndex = h.indexOf('/organization/boise/home');
    expect(h.slice(homeIndex + 1, homeIndex + 3)).toEqual(['/organization/boise/home/announcements', '/organization/boise/registration']);
    expect(context.find((i) => i.type === 'link' && i.href === '/organization/boise/home/announcements')).toMatchObject({
      label: 'Announcements & sponsors',
      nested: true,
    });
    expect(context.find((i) => i.type === 'link' && i.href === '/organization/boise/registration')).toMatchObject({
      label: 'Registration',
      icon: 'team',
    });
  });

  it('should put Billing right after Registration in the organization menu only when billing is open', () => {
    const ws: Workspace = {
      kind: 'organization',
      organization: { id: 'o1', name: 'Boise', slug: 'boise', logoUrl: null, autoCreated: false },
    };
    const open = buildSidebarMenu(input({ workspace: ws, showBilling: true })).context;
    const h = hrefs(open);
    expect(h[h.indexOf('/organization/boise/registration') + 1]).toBe('/organization/boise/billing');
    expect(labels(open)).toContain('Billing');
    expect(labels(buildSidebarMenu(input({ workspace: ws })).context)).not.toContain('Billing');
    expect(labels(buildSidebarMenu(input({ showBilling: true })).context)).not.toContain('Billing');
  });

  it('should list only the organization leagues the user holds a seat in', () => {
    const ws: Workspace = {
      kind: 'organization',
      organization: { id: 'o1', name: 'Boise', slug: 'boise', logoUrl: null, autoCreated: false },
    };
    const leagues = [
      { id: 'L1', name: 'A' },
      { id: 'L2', name: 'B' },
    ];
    const some = buildSidebarMenu(
      input({ workspace: ws, organizationLeagues: leagues, heldLeagueIds: ['L2', 'L9'] }),
    ).context;
    expect(some.filter((i) => i.type === 'switch')).toMatchObject([
      { label: 'B', target: { kind: 'league', id: 'L2' } },
    ]);

    const none = buildSidebarMenu(
      input({ workspace: ws, organizationLeagues: leagues, heldLeagueIds: [] }),
    ).context;
    expect(none.some((i) => i.type === 'switch')).toBe(false);
    expect(none.some((i) => i.type === 'heading')).toBe(false);
  });

  it('should keep Messages, Tournaments and Admin in league and organization menus for a user with no team', () => {
    const { context } = buildSidebarMenu(
      input({ workspace: leagueWs(), hasTeam: false, teamId: null }),
    );
    expect(hrefs(context)).toEqual(expect.arrayContaining(['/messages', '/tournaments', '/admin']));
  });

  it('should leave Messages, Tournaments and Admin out of league and organization menus for a user with a team', () => {
    const { context } = buildSidebarMenu(input({ workspace: leagueWs() }));
    expect(hrefs(context)).not.toEqual(expect.arrayContaining(['/messages']));
    expect(hrefs(context)).not.toContain('/tournaments');
    expect(hrefs(context)).not.toContain('/admin');
  });

  it('should put Training, My Profile, Recruiting, Appearance and Password in the always group', () => {
    const { always } = buildSidebarMenu(
      input({
        showTraining: true,
        hasPlayerProfile: true,
        childProfiles: [{ userId: 'u9', firstName: 'Sam' }],
      }),
    );
    expect(hrefs(always)).toEqual([
      '/training', '/players/me', '/players/profile/u9', '/settings/appearance', '/settings/password',
    ]);
    expect(always[0]).toMatchObject({ badge: '!' });
    expect(labels(always)).toContain('Recruiting: Sam');
    const cert = buildSidebarMenu(input({ showTraining: true, isCertified: true })).always[0];
    expect(cert).not.toHaveProperty('badge');
  });

  it('should show Platform Admin only to platform admins', () => {
    expect(hrefs(buildSidebarMenu(input()).always)).not.toContain('/admin');
    expect(hrefs(buildSidebarMenu(input({ isPlatformAdmin: true })).always)).toContain('/admin');
  });

  describe('with a single workspace', () => {
    const teamLeague = { id: 'L1', name: 'MSBL', slug: 'msbl' };
    const kinds = (items: MenuItem[]): string[] => items.map((i) => (i.type === 'link' ? i.href : i.type));

    it("should keep today's one list for a one-team user, in today's order", () => {
      const menu = buildSidebarMenu(
        input({
          singleWorkspace: true,
          teamFeatures: [Feature.PRACTICE_PLANNING],
          teamLeague,
          leagueFeatures: paid,
          showTraining: true,
          hasPlayerProfile: true,
          childProfiles: [{ userId: 'u9', firstName: 'Sam' }],
        }),
      );
      expect(kinds(menu.context)).toEqual([
        '/dashboard',
        '/games',
        '/practices',
        '/compliance',
        '/training',
        '/messages',
        '/tournaments',
        '/teams/t1/roster',
        '/league',
        '/l/msbl',
        '/players/me',
        '/players/profile/u9',
        '/teams/t1/admin',
        '/settings/appearance', '/settings/password',
      ]);
      expect(menu.always).toEqual([]);
    });

    it("should keep today's divider before Platform Admin for a platform admin", () => {
      const menu = buildSidebarMenu(input({ singleWorkspace: true, isPlatformAdmin: true }));
      expect(kinds(menu.context)).toEqual([
        '/dashboard', '/games', '/compliance', '/messages', '/tournaments', '/teams/t1/roster', '/teams/t1/admin',
        'divider', '/admin', '/settings/appearance', '/settings/password',
      ]);
      expect(menu.always).toEqual([]);
    });

    it("should keep today's list with no workspace at all", () => {
      const menu = buildSidebarMenu(
        input({ singleWorkspace: true, workspace: null, hasTeam: false, teamId: null, showTraining: true }),
      );
      expect(kinds(menu.context)).toEqual([
        '/dashboard', '/games', '/compliance', '/training', '/messages', '/tournaments', '/teams', '/admin',
        '/settings/appearance', '/settings/password',
      ]);
      expect(menu.always).toEqual([]);
    });

    it('should keep the always group for a single league or organization workspace', () => {
      const menu = buildSidebarMenu(input({ singleWorkspace: true, workspace: leagueWs(), showTraining: true }));
      expect(hrefs(menu.always)).toEqual(['/training', '/settings/appearance', '/settings/password']);
      expect(kinds(menu.context)).not.toContain('divider');
    });
  });
});
