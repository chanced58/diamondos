import { renderToStaticMarkup } from 'react-dom/server';
import { buildSidebarMenu } from '@/lib/workspace/sidebar-menu';
import { Sidebar } from '../../components/layout/Sidebar';

jest.mock('next/navigation', () => ({ usePathname: () => '/games', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }) }));
jest.mock('@/lib/supabase/client', () => ({ createBrowserClient: jest.fn() }));
jest.mock('@/components/providers/SidebarProvider', () => ({ useSidebar: () => ({ collapsed: false, toggle: jest.fn() }) }));
jest.mock('@/lib/workspace/switch-workspace-action', () => ({ switchWorkspaceAction: jest.fn() }));

it('shows tournament navigation to a member of a team that has tournaments', () => {
  const lions = { id: 'team-1', name: 'Lions', subtitle: null, logoUrl: null };
  const workspace = { kind: 'team' as const, team: lions };
  const menu = buildSidebarMenu({
    workspace,
    hasTeam: true,
    coachesAnyTeam: true,
    coachesActiveTeam: true,
    teamId: 'team-1',
    teamLeague: null,
    teamFeatures: [],
    leagueFeatures: undefined,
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
    singleWorkspace: true,
  });
  const markup = renderToStaticMarkup(
    <Sidebar
      teamName="Lions"
      userRole="assistant_coach"
      workspace={workspace}
      workspaceOptions={{ teams: [lions], organizations: [], leagueGroups: [] }}
      menu={menu}
    />,
  );
  expect(markup).toContain('href="/tournaments"');
  expect(markup).toContain('Tournaments');
});
