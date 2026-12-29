/** @jest-environment jsdom */
import { TextEncoder } from 'util';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { LeagueSeat } from '@baseball/database';
import type { Workspace, WorkspaceOptions } from '@/lib/workspace/resolve-workspace';
import { WorkspaceSelector } from '../WorkspaceSelector';

// react-dom/server needs TextEncoder, which jsdom leaves out.
Object.assign(globalThis, { TextEncoder });
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { renderToStaticMarkup } = require('react-dom/server') as typeof import('react-dom/server');

const mockPush = jest.fn();
const mockSwitch = jest.fn();
let mockPathname = '/dashboard';

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: mockPush, refresh: jest.fn() }),
}));
jest.mock('@/lib/workspace/switch-workspace-action', () => ({
  switchWorkspaceAction: (...args: unknown[]) => mockSwitch(...args),
}));

function seat(id: string, name: string, orgName: string | null, logoUrl: string | null = null): LeagueSeat {
  return {
    id,
    name,
    description: null,
    logo_url: logoUrl,
    state_code: null,
    setup_completed_at: '2026-01-01T00:00:00Z',
    slug: id.toLowerCase(),
    role: 'league_admin',
    organization_id: orgName ? 'O1' : null,
    organization_name: orgName,
    league_type: null,
    level: null,
    current_season: null,
  };
}

const lions = { id: 'T1', name: 'Lions', subtitle: 'Boise High', logoUrl: '/lions.png' };
const tigers = { id: 'T2', name: 'Tigers', subtitle: null, logoUrl: null };
const boise = { id: 'O1', name: 'Boise Mens Baseball', slug: 'boise-mens', logoUrl: null, autoCreated: false };
const valley = seat('L1', 'Valley League', 'Boise Mens Baseball');
const river = seat('L2', 'River League', null);

const options: WorkspaceOptions = {
  teams: [lions, tigers],
  organizations: [boise],
  leagueGroups: [
    { label: 'Boise Mens Baseball', leagues: [valley] },
    { label: 'Other leagues', leagues: [river] },
  ],
};

const teamWorkspace: Workspace = { kind: 'team', team: lions };
const leagueWorkspace: Workspace = { kind: 'league', league: valley, automaticOrganization: null };

function renderSelector(props: Partial<Parameters<typeof WorkspaceSelector>[0]> = {}) {
  return render(
    <WorkspaceSelector workspace={teamWorkspace} options={options} collapsed={false} fallbackName="InningLink" {...props} />,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPathname = '/dashboard';
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  (console.error as jest.Mock).mockRestore();
});

describe('WorkspaceSelector markup', () => {
  it('should render a plain brand block with one workspace', () => {
    const markup = renderToStaticMarkup(
      <WorkspaceSelector
        workspace={teamWorkspace}
        options={{ teams: [lions], organizations: [], leagueGroups: [] }}
        collapsed={false}
        fallbackName="InningLink"
      />,
    );
    expect(markup).not.toContain('<button');
    expect(markup).toContain('class="sb-team"');
    expect(markup).toContain('Lions');
    expect(markup).toContain('class="sb-team-sub"');
    expect(markup).toContain('Boise High');
    expect(markup).toContain('lions.png');
  });

  it('should put an uploaded logo on .logo-chip with the wrapper keeping a transparent sb-logo', () => {
    const markup = renderToStaticMarkup(
      <WorkspaceSelector
        workspace={teamWorkspace}
        options={{ teams: [lions], organizations: [], leagueGroups: [] }}
        collapsed={false}
        fallbackName="InningLink"
      />,
    );
    expect(markup).toMatch(/<img[^>]*class="logo-chip rounded-\[10px\] object-contain"/);
    expect(markup).toContain('class="sb-logo" style="padding:0;background:transparent;box-shadow:none"');
  });

  it('should put league and organization logos on .logo-chip too', () => {
    const league = renderToStaticMarkup(
      <WorkspaceSelector
        workspace={{
          kind: 'league',
          league: seat('L3', 'Hill League', null, '/hill.png'),
          automaticOrganization: null,
        }}
        options={options}
        collapsed={false}
        fallbackName="InningLink"
      />,
    );
    expect(league).toMatch(/<img[^>]*alt="League logo"[^>]*class="logo-chip /);
    const organization = renderToStaticMarkup(
      <WorkspaceSelector
        workspace={{ kind: 'organization', organization: { ...boise, logoUrl: '/boise.png' } }}
        options={options}
        collapsed={false}
        fallbackName="InningLink"
      />,
    );
    expect(organization).toMatch(/<img[^>]*alt="Organization logo"[^>]*class="logo-chip /);
  });

  it('should show the initials of a team with no uploaded logo', () => {
    const markup = renderToStaticMarkup(
      <WorkspaceSelector
        workspace={{ kind: 'team', team: tigers }}
        options={{ teams: [tigers], organizations: [], leagueGroups: [] }}
        collapsed={false}
        fallbackName="InningLink"
      />,
    );
    expect(markup).toMatch(/data-team-initials=""[^>]*>TI</);
    expect(markup).not.toContain('logo-chip');
    expect(markup).not.toContain('<img');
  });

  it('should keep the brand mark for a league with no uploaded logo', () => {
    const markup = renderToStaticMarkup(
      <WorkspaceSelector
        workspace={{ kind: 'league', league: seat('L3', 'Hill League', null, null), automaticOrganization: null }}
        options={options}
        collapsed={false}
        fallbackName="InningLink"
      />,
    );
    expect(markup).toContain('src="/icons/brand-mark.png"');
    expect(markup).not.toContain('logo-chip');
    expect(markup.match(/<img/g)).toHaveLength(1);
  });

  it("should keep today's Coach dashboard sub-line for a sole team with no subtitle", () => {
    const markup = renderToStaticMarkup(
      <WorkspaceSelector
        workspace={{ kind: 'team', team: tigers }}
        options={{ teams: [tigers], organizations: [], leagueGroups: [] }}
        collapsed={false}
        fallbackName="InningLink"
      />,
    );
    expect(markup).toMatch(/class="sb-team-sub">Coach dashboard</);
  });

  it('should render the fallback name with no workspace', () => {
    const markup = renderToStaticMarkup(
      <WorkspaceSelector
        workspace={null}
        options={{ teams: [], organizations: [], leagueGroups: [] }}
        collapsed={false}
        fallbackName="InningLink"
      />,
    );
    expect(markup).not.toContain('<button');
    expect(markup).toContain('InningLink');
    expect(markup).toContain('src="/icons/brand-mark.png"');
  });

  it('should render Teams, Organizations and Leagues sections with the current one checked', () => {
    renderSelector();
    fireEvent.click(screen.getByRole('button', { name: /Lions/ }));
    const menu = screen.getByRole('menu');
    const text = menu.textContent ?? '';
    const order = ['Teams', 'Lions', 'Tigers', 'Organizations', 'Boise Mens Baseball', 'Valley League', 'Other leagues', 'River League'];
    let cursor = -1;
    for (const label of order) {
      const at = text.indexOf(label, cursor + 1);
      expect(at).toBeGreaterThan(cursor);
      cursor = at;
    }
    const items = screen.getAllByRole('menuitemradio');
    expect(items).toHaveLength(5);
    const checked = items.filter((item) => item.getAttribute('aria-checked') === 'true');
    expect(checked).toHaveLength(1);
    expect(checked[0].textContent).toContain('Lions');
  });

  it('should name each league group with its section for screen readers', () => {
    renderSelector();
    fireEvent.click(screen.getByRole('button', { name: /Lions/ }));
    expect(screen.getByRole('group', { name: 'Leagues · Boise Mens Baseball' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Leagues · Other leagues' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Organizations' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Teams' })).toBeTruthy();
  });

  it('should leave out empty sections', () => {
    renderSelector({ options: { teams: [lions, tigers], organizations: [], leagueGroups: [] } });
    fireEvent.click(screen.getByRole('button', { name: /Lions/ }));
    const text = screen.getByRole('menu').textContent ?? '';
    expect(text).toContain('Teams');
    expect(text).not.toContain('Organizations');
    expect(text).not.toContain('Leagues');
  });

  it('should show League · Boise Mens Baseball under a league', () => {
    const markup = renderToStaticMarkup(
      <WorkspaceSelector workspace={leagueWorkspace} options={options} collapsed={false} fallbackName="InningLink" />,
    );
    expect(markup).toContain('League · Boise Mens Baseball');
  });

  it('should show League alone under a league with no organization name, Team and Organization for the others', () => {
    const riverMarkup = renderToStaticMarkup(
      <WorkspaceSelector
        workspace={{ kind: 'league', league: river, automaticOrganization: null }}
        options={options}
        collapsed={false}
        fallbackName="InningLink"
      />,
    );
    expect(riverMarkup).toMatch(/class="sb-team-sub">League</);
    expect(riverMarkup).not.toContain('League ·');
    const tigersMarkup = renderToStaticMarkup(
      <WorkspaceSelector workspace={{ kind: 'team', team: tigers }} options={options} collapsed={false} fallbackName="InningLink" />,
    );
    expect(tigersMarkup).toMatch(/class="sb-team-sub">Team</);
    const orgMarkup = renderToStaticMarkup(
      <WorkspaceSelector
        workspace={{ kind: 'organization', organization: boise }}
        options={options}
        collapsed={false}
        fallbackName="InningLink"
      />,
    );
    expect(orgMarkup).toMatch(/class="sb-team-sub">Organization</);
  });
});

describe('WorkspaceSelector behavior', () => {
  it('should move focus with the arrow keys and close on Escape, returning focus to the button', () => {
    renderSelector();
    const button = screen.getByRole('button', { name: /Lions/ });
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const items = screen.getAllByRole('menuitemradio');
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[items.length - 1]);
    fireEvent.keyDown(items[items.length - 1], { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it('should push the destination after a held switch', async () => {
    mockSwitch.mockResolvedValue({ ok: true });
    renderSelector();
    fireEvent.click(screen.getByRole('button', { name: /Lions/ }));
    const river = screen.getByRole('menuitemradio', { name: /River League/ });
    river.focus();
    fireEvent.keyDown(river, { key: 'Enter' });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/league/admin?leagueId=L2'));
    expect(mockSwitch).toHaveBeenCalledWith({ kind: 'league', id: 'L2' });
  });

  it('should open the organization page with the returned slug', async () => {
    mockSwitch.mockResolvedValue({ ok: true, slug: 'boise-mens' });
    renderSelector();
    fireEvent.click(screen.getByRole('button', { name: /Lions/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Boise Mens Baseball/ }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/organization/boise-mens'));
    expect(mockSwitch).toHaveBeenCalledWith({ kind: 'organization', id: 'O1' });
  });

  it('should show "Could not switch to that workspace." and stay put when the switch is refused', async () => {
    mockSwitch.mockResolvedValue({ ok: false });
    renderSelector();
    fireEvent.click(screen.getByRole('button', { name: /Lions/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Tigers/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not switch to that workspace.');
    expect(mockPush).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('[workspace-switch]'), 'team', 'T2');
  });

  it('should show "Could not switch. Please try again." when the switch throws', async () => {
    mockSwitch.mockRejectedValue(new Error('network'));
    renderSelector();
    fireEvent.click(screen.getByRole('button', { name: /Lions/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitemradio', { name: /Tigers/ }));
    });
    expect((await screen.findByRole('alert')).textContent).toBe('Could not switch. Please try again.');
    expect(mockPush).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('[workspace-switch]'),
      'team',
      'T2',
      expect.any(Error),
    );
  });

  it('should clear the error when another switch starts', async () => {
    mockSwitch.mockResolvedValueOnce({ ok: false });
    renderSelector();
    fireEvent.click(screen.getByRole('button', { name: /Lions/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Tigers/ }));
    await screen.findByRole('alert');

    mockSwitch.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: /Lions/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitemradio', { name: /River League/ }));
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('should clear the error when the page changes', async () => {
    mockSwitch.mockResolvedValue({ ok: false });
    const { rerender } = renderSelector();
    fireEvent.click(screen.getByRole('button', { name: /Lions/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Tigers/ }));
    await screen.findByRole('alert');

    const selector = () => (
      <WorkspaceSelector
        workspace={teamWorkspace}
        options={options}
        collapsed={false}
        fallbackName="InningLink"
      />
    );
    mockPathname = '/games';
    rerender(selector());
    expect(screen.queryByRole('alert')).toBeNull();
    // Coming back to the page it happened on doesn't bring it back.
    mockPathname = '/dashboard';
    rerender(selector());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('should close the menu without switching when the current workspace is chosen', () => {
    renderSelector();
    fireEvent.click(screen.getByRole('button', { name: /Lions/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Lions/ }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(mockSwitch).not.toHaveBeenCalled();
  });

  it('should keep the error off the collapsed rail, in the button title and for screen readers only', async () => {
    mockSwitch.mockResolvedValue({ ok: false });
    renderSelector({ collapsed: true });
    const button = screen.getByRole('button');
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Tigers/ }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Could not switch to that workspace.');
    expect(alert.className).toBe('sr-only');
    expect(button.getAttribute('title')).toBe('Could not switch to that workspace.');
  });

  it('should keep the menu rows out of the collapsed rail rule that hides .sb-item labels', () => {
    renderSelector({ collapsed: true });
    fireEvent.click(screen.getByRole('button'));
    const items = screen.getAllByRole('menuitemradio');
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.classList.contains('sb-item')).toBe(false);
      expect(item.classList.contains('sb-menu-item')).toBe(true);
    }
    expect(screen.getByRole('menuitemradio', { name: /Tigers/ }).textContent).toContain('Tigers');
  });

  it('should show only the logo button when collapsed', () => {
    const { container } = renderSelector({ collapsed: true });
    const button = screen.getByRole('button');
    expect(button.getAttribute('title')).toBe('Lions');
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(container.querySelector('.sb-team')).toBeNull();
    expect(container.querySelector('.sb-team-sub')).toBeNull();
    expect(button.querySelector('img')).not.toBeNull();
  });
});
