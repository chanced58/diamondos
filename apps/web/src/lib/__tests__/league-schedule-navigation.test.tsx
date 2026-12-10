import { renderToStaticMarkup } from 'react-dom/server';
import { Feature, SubscriptionTier } from '@baseball/shared';
import { Sidebar } from '../../components/layout/Sidebar';

jest.mock('next/navigation', () => ({
  usePathname: () => '/games',
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock('@/lib/supabase/client', () => ({ createBrowserClient: jest.fn() }));
jest.mock('@/components/providers/SidebarProvider', () => ({
  useSidebar: () => ({ collapsed: false, toggle: jest.fn() }),
}));

it('names the league schedule builder apart from the team schedule', () => {
  const markup = renderToStaticMarkup(
    <Sidebar
      teamName="Lions"
      teamId="team-1"
      userRole="head_coach"
      leagueId="league-1"
      leagueName="Valley League"
      subscriptionTier={SubscriptionTier.PRO}
      teamFeatures={[Feature.LEAGUE_MANAGEMENT]}
      leagueFeatures={[Feature.LEAGUE_MANAGEMENT]}
      isLeagueAdmin
      leagueSchedulesGames
    />,
  );
  expect(markup).toContain('href="/league/admin/schedule"');
  expect(markup).toContain('aria-label="Schedule Builder"');
  expect(markup.match(/aria-label="Schedule"/g)).toHaveLength(1);
});
