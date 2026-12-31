import { renderToStaticMarkup } from 'react-dom/server';
import { Feature } from '@baseball/shared';
import type { LeagueSeat } from '@baseball/database';
import type { Workspace } from '@/lib/workspace/resolve-workspace';
import { buildSidebarMenu, type SidebarMenuInput } from '@/lib/workspace/sidebar-menu';
import { Sidebar } from '../../components/layout/Sidebar';

jest.mock('next/navigation', () => ({
  usePathname: () => '/games',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock('@/lib/supabase/client', () => ({ createBrowserClient: jest.fn() }));
jest.mock('@/components/providers/SidebarProvider', () => ({
  useSidebar: () => ({ collapsed: false, toggle: jest.fn() }),
}));
jest.mock('@/lib/workspace/switch-workspace-action', () => ({ switchWorkspaceAction: jest.fn() }));

const lions = { id: 'team-1', name: 'Lions', subtitle: null, logoUrl: null };
const valley: LeagueSeat = {
  id: 'league-1',
  name: 'Valley League',
  description: null,
  logo_url: null,
  state_code: null,
  setup_completed_at: '2026-01-01T00:00:00Z',
  slug: 'valley',
  role: 'league_admin',
  organization_id: null,
  organization_name: null,
  league_type: null,
  level: null,
  current_season: null,
};

function renderFor(workspace: Workspace): string {
  const input: SidebarMenuInput = {
    workspace,
    hasTeam: true,
    coachesAnyTeam: true,
    coachesActiveTeam: true,
    teamId: 'team-1',
    teamLeague: { id: 'league-1', name: 'Valley League', slug: 'valley' },
    teamFeatures: [Feature.LEAGUE_MANAGEMENT],
    leagueFeatures: [Feature.LEAGUE_MANAGEMENT],
    leagueSchedulesGames: true,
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
  };
  return renderToStaticMarkup(
    <Sidebar
      teamName="Lions"
      teamId="team-1"
      userRole="head_coach"
      workspace={workspace}
      workspaceOptions={{ teams: [lions], organizations: [], leagueGroups: [{ label: 'Other leagues', leagues: [valley] }] }}
      menu={buildSidebarMenu(input)}
    />,
  );
}

it('names the league schedule builder apart from the team schedule', () => {
  const league = renderFor({ kind: 'league', league: valley, automaticOrganization: null });
  expect(league).toContain('href="/league/admin/schedule?leagueId=league-1"');
  expect(league).toContain('aria-label="Schedule Builder"');
  expect(league).not.toContain('aria-label="Schedule"');

  const team = renderFor({ kind: 'team', team: lions });
  expect(team.match(/aria-label="Schedule"/g)).toHaveLength(1);
  expect(team).not.toContain('aria-label="Schedule Builder"');
});
