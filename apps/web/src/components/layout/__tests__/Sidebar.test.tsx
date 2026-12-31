/** @jest-environment jsdom */
import { TextEncoder } from 'util';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Feature } from '@baseball/shared';
import type { LeagueSeat } from '@baseball/database';
import { workspaceCount, type Workspace, type WorkspaceOptions } from '@/lib/workspace/resolve-workspace';
import { buildSidebarMenu, type SidebarMenuInput } from '@/lib/workspace/sidebar-menu';
import { Sidebar } from '../Sidebar';

// react-dom/server needs TextEncoder, which jsdom leaves out.
Object.assign(globalThis, { TextEncoder });
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { renderToStaticMarkup } = require('react-dom/server') as typeof import('react-dom/server');

const mockSwitch = jest.fn();
const mockRefresh = jest.fn();
let mockPathname = '/games';
let mockSearch = '';

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(mockSearch),
  useRouter: () => ({ push: jest.fn(), refresh: mockRefresh }),
}));
jest.mock('@/lib/supabase/client', () => ({ createBrowserClient: jest.fn() }));
jest.mock('@/components/providers/SidebarProvider', () => ({
  useSidebar: () => ({ collapsed: false, toggle: jest.fn() }),
}));
jest.mock('@/lib/workspace/switch-workspace-action', () => ({
  switchWorkspaceAction: (...args: unknown[]) => mockSwitch(...args),
}));

function seat(id: string, name: string, role: LeagueSeat['role'] = 'league_admin'): LeagueSeat {
  return {
    id,
    name,
    description: null,
    logo_url: null,
    state_code: null,
    setup_completed_at: '2026-01-01T00:00:00Z',
    slug: id.toLowerCase(),
    role,
    organization_id: 'O1',
    organization_name: 'Boise Mens Baseball',
    league_type: null,
    level: null,
    current_season: null,
  };
}

const lions = { id: 'team-1', name: 'Lions', subtitle: null, logoUrl: null };
const boise = { id: 'O1', name: 'Boise Mens Baseball', slug: 'boise-mens', logoUrl: null, autoCreated: false };
const valley = seat('L1', 'Valley League');
const river = seat('L2', 'River League');

const teamWorkspace: Workspace = { kind: 'team', team: lions };
const leagueWorkspace: Workspace = { kind: 'league', league: valley, automaticOrganization: null };
const organizationWorkspace: Workspace = { kind: 'organization', organization: boise };

const oneTeam: WorkspaceOptions = { teams: [lions], organizations: [], leagueGroups: [] };
const everything: WorkspaceOptions = {
  teams: [lions],
  organizations: [boise],
  leagueGroups: [{ label: 'Boise Mens Baseball', leagues: [river, valley] }],
};

function menuInput(overrides: Partial<SidebarMenuInput> = {}): SidebarMenuInput {
  return {
    workspace: teamWorkspace,
    hasTeam: true,
    coachesAnyTeam: true,
    coachesActiveTeam: false,
    teamId: 'team-1',
    teamLeague: null,
    teamFeatures: [],
    leagueFeatures: undefined,
    leagueSchedulesGames: false,
    organizationLeagues: [],
    heldLeagueIds: ['L1', 'L2'],
    isPlatformAdmin: false,
    showTraining: false,
    isCertified: false,
    hasPlayerProfile: false,
    childProfiles: [],
    showBilling: false,
    showTournaments: true,
    singleWorkspace: false,
    ...overrides,
  };
}

function sidebarProps(
  workspace: Workspace | null,
  options: WorkspaceOptions,
  input: Partial<SidebarMenuInput> = {},
) {
  return {
    teamName: 'Lions',
    teamId: 'team-1',
    userRole: 'head_coach',
    workspace,
    workspaceOptions: options,
    menu: buildSidebarMenu(menuInput({ workspace, singleWorkspace: workspaceCount(options) < 2, ...input })),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPathname = '/games';
  mockSearch = '';
});

describe('Sidebar feature gating', () => {
  it("should show Practices when the team's features include practice planning, whatever the tier", () => {
    const markup = renderToStaticMarkup(
      <Sidebar {...sidebarProps(teamWorkspace, oneTeam, { teamFeatures: [Feature.PRACTICE_PLANNING] })} />,
    );
    expect(markup).toContain('href="/practices"');
  });

  it('should hide Practices when the team features lack practice planning', () => {
    const markup = renderToStaticMarkup(<Sidebar {...sidebarProps(teamWorkspace, oneTeam, { teamFeatures: [] })} />);
    expect(markup).not.toContain('href="/practices"');
  });

  it('should hide League when neither feature set includes league management', () => {
    const markup = renderToStaticMarkup(
      <Sidebar
        {...sidebarProps(teamWorkspace, oneTeam, {
          teamLeague: { id: 'league-1', name: 'Valley League', slug: 'valley' },
          teamFeatures: [Feature.PRACTICE_PLANNING],
          leagueFeatures: [],
        })}
      />,
    );
    expect(markup).not.toContain('href="/league"');
  });
});

describe('Sidebar workspaces', () => {
  it('should show the Next up card only in a team workspace', () => {
    const team = renderToStaticMarkup(<Sidebar {...sidebarProps(teamWorkspace, everything)} />);
    expect(team).toContain('class="sb-next"');
    expect(team).toContain('Next up');

    const league = renderToStaticMarkup(<Sidebar {...sidebarProps(leagueWorkspace, everything)} />);
    expect(league).not.toContain('sb-next');
    expect(league).not.toContain('Next up');

    const organization = renderToStaticMarkup(<Sidebar {...sidebarProps(organizationWorkspace, everything)} />);
    expect(organization).not.toContain('sb-next');
  });

  it('should render a switch item as a button, not a link', async () => {
    mockSwitch.mockResolvedValue({ ok: true });
    render(
      <Sidebar
        {...sidebarProps(organizationWorkspace, everything, {
          organizationLeagues: [{ id: 'L1', name: 'Valley League' }],
        })}
      />,
    );
    const item = screen.getByRole('button', { name: 'Valley League' });
    expect(item.tagName).toBe('BUTTON');
    expect(item.getAttribute('type')).toBe('button');
    expect(screen.queryByRole('link', { name: 'Valley League' })).toBeNull();

    await act(async () => {
      fireEvent.click(item);
    });
    expect(mockSwitch).toHaveBeenCalledWith({ kind: 'league', id: 'L1' });
  });

  it('should not render the League dropdown', () => {
    const markup = renderToStaticMarkup(<Sidebar {...sidebarProps(leagueWorkspace, everything)} />);
    expect(markup).not.toContain('id="league-switcher"');
  });

  it('should keep team branding colors only in a team workspace', () => {
    const colors = { primaryColor: 'rgb(1 2 3)', secondaryColor: 'rgb(4 5 6)' };
    const team = renderToStaticMarkup(<Sidebar {...sidebarProps(teamWorkspace, everything)} {...colors} />);
    expect(team).toContain('--team-sidebar-bg:rgb(1 2 3)');
    expect(team).toContain('--team-sidebar-active:rgb(4 5 6)');

    const league = renderToStaticMarkup(<Sidebar {...sidebarProps(leagueWorkspace, everything)} {...colors} />);
    expect(league).not.toContain('--team-sidebar-bg');

    const organization = renderToStaticMarkup(
      <Sidebar {...sidebarProps(organizationWorkspace, everything)} {...colors} />,
    );
    expect(organization).not.toContain('--team-sidebar-bg');
  });

  it('should show the selector with two or more workspaces and the plain brand block with one', () => {
    const many = renderToStaticMarkup(<Sidebar {...sidebarProps(teamWorkspace, everything)} />);
    expect(many).toContain('aria-haspopup="menu"');

    const one = renderToStaticMarkup(<Sidebar {...sidebarProps(teamWorkspace, oneTeam)} />);
    expect(one).not.toContain('aria-haspopup="menu"');
    expect(one).toContain('class="sb-team">Lions<');
    expect(one).toContain('aria-label="Collapse sidebar"');
  });

  it('should keep the platform admin brand in the admin panel', () => {
    mockPathname = '/admin/organizations';
    const markup = renderToStaticMarkup(
      <Sidebar {...sidebarProps(null, oneTeam, { isPlatformAdmin: true })} isPlatformAdmin />,
    );
    expect(markup).toContain('Platform Admin');
    expect(markup).toContain('System Administration');
    expect(markup).toContain('href="/admin/organizations"');
    expect(markup).not.toContain('aria-haspopup="menu"');
  });

  it('should highlight the current page in the league menu, ignoring the query string', () => {
    mockPathname = '/league/admin/players';
    const markup = renderToStaticMarkup(<Sidebar {...sidebarProps(leagueWorkspace, everything)} />);
    expect(markup).toMatch(/class="sb-item active"[^>]*aria-label="League Players"/);
    expect(markup).not.toMatch(/class="sb-item active"[^>]*aria-label="League Admin"/);
  });

  it("should refresh once when the page's context differs from the shown workspace", () => {
    mockPathname = '/league/admin/players';
    mockSearch = 'leagueId=L2';
    const props = sidebarProps(leagueWorkspace, everything);
    const { rerender } = render(<Sidebar {...props} />);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    // The layout fell back to the same workspace: no second refresh for this page.
    rerender(<Sidebar {...props} />);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('should refresh again on an earlier page reached while another workspace shows', () => {
    const riverWorkspace: Workspace = { kind: 'league', league: river, automaticOrganization: null };
    // On /league/admin?leagueId=L1 while the team shows: refresh.
    mockPathname = '/league/admin';
    mockSearch = 'leagueId=L1';
    const { rerender } = render(<Sidebar {...sidebarProps(teamWorkspace, everything)} />);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    // The refresh shows L1, which fits.
    rerender(<Sidebar {...sidebarProps(leagueWorkspace, everything)} />);
    // Switch to L2: its page shows L2.
    mockSearch = 'leagueId=L2';
    rerender(<Sidebar {...sidebarProps(riverWorkspace, everything)} />);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    // Back to L1 while L2 still shows: refresh again.
    mockSearch = 'leagueId=L1';
    rerender(<Sidebar {...sidebarProps(riverWorkspace, everything)} />);
    expect(mockRefresh).toHaveBeenCalledTimes(2);
    // The layout fell back to L2 again: no loop.
    rerender(<Sidebar {...sidebarProps(riverWorkspace, everything)} />);
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });

  it('should not refresh when the shown workspace fits the page', () => {
    mockPathname = '/league/admin/players';
    mockSearch = 'leagueId=L1';
    render(<Sidebar {...sidebarProps(leagueWorkspace, everything)} />);
    mockPathname = '/games';
    mockSearch = '';
    render(<Sidebar {...sidebarProps(teamWorkspace, everything)} />);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('should refresh on an automatic organization page while another workspace shows', () => {
    const solo = seat('L3', 'Solo League');
    const withSolo: WorkspaceOptions = {
      ...everything,
      leagueGroups: [...everything.leagueGroups, { label: 'Solo', leagues: [{ ...solo, organization_id: 'O2' }] }],
    };
    mockPathname = '/organization/solo';
    render(
      <Sidebar
        {...sidebarProps(teamWorkspace, withSolo)}
        automaticOrganizations={[{ id: 'O2', slug: 'solo' }]}
      />,
    );
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });
});

describe("Sidebar for a one-team user", () => {
  const DIVIDER = 'height:1px';

  it("should keep today's single list with no divider before the always items", () => {
    const markup = renderToStaticMarkup(
      <Sidebar
        {...sidebarProps(teamWorkspace, oneTeam, {
          showTraining: true,
          hasPlayerProfile: true,
          teamFeatures: [Feature.PRACTICE_PLANNING],
        })}
      />,
    );
    expect(markup).not.toContain(DIVIDER);
    const order = ['/dashboard', '/practices', '/compliance', '/training', '/messages', '/players/me', '"/admin"', '/settings/appearance'];
    let cursor = -1;
    for (const href of order) {
      const at = markup.indexOf(href.startsWith('"') ? `href=${href}` : `href="${href}"`, cursor + 1);
      expect(at).toBeGreaterThan(cursor);
      cursor = at;
    }
  });

  it("should keep today's one divider before Platform Admin for a platform admin", () => {
    const markup = renderToStaticMarkup(
      <Sidebar {...sidebarProps(teamWorkspace, oneTeam, { isPlatformAdmin: true })} isPlatformAdmin />,
    );
    expect(markup.split(DIVIDER)).toHaveLength(2);
    expect(markup.indexOf(DIVIDER)).toBeLessThan(markup.indexOf('aria-label="Platform Admin"'));
    expect(markup.indexOf(DIVIDER)).toBeGreaterThan(markup.indexOf('aria-label="Roster"'));
  });

  it('should keep the divider before the always items with two or more workspaces', () => {
    const markup = renderToStaticMarkup(<Sidebar {...sidebarProps(teamWorkspace, everything, { showTraining: true })} />);
    expect(markup.indexOf(DIVIDER)).toBeGreaterThan(markup.indexOf('aria-label="Admin"'));
    expect(markup.indexOf(DIVIDER)).toBeLessThan(markup.indexOf('aria-label="Training"'));
  });
});
