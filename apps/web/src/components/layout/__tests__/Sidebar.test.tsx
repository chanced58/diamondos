import { renderToStaticMarkup } from 'react-dom/server';
import { Feature } from '@baseball/shared';
import { Sidebar } from '../Sidebar';

jest.mock('next/navigation', () => ({
  usePathname: () => '/games',
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock('@/lib/supabase/client', () => ({ createBrowserClient: jest.fn() }));
jest.mock('@/components/providers/SidebarProvider', () => ({
  useSidebar: () => ({ collapsed: false, toggle: jest.fn() }),
}));

describe('Sidebar feature gating', () => {
  it("should show Practices when the team's features include practice planning, whatever the tier", () => {
    const markup = renderToStaticMarkup(
      <Sidebar teamName="Lions" teamId="team-1" userRole="head_coach" teamFeatures={[Feature.PRACTICE_PLANNING]} />,
    );
    expect(markup).toContain('href="/practices"');
  });

  it('should hide Practices when the team features lack practice planning', () => {
    const markup = renderToStaticMarkup(
      <Sidebar teamName="Lions" teamId="team-1" userRole="head_coach" teamFeatures={[]} />,
    );
    expect(markup).not.toContain('href="/practices"');
  });

  it('should hide League when neither feature set includes league management', () => {
    const markup = renderToStaticMarkup(
      <Sidebar
        teamName="Lions"
        teamId="team-1"
        userRole="head_coach"
        leagueId="league-1"
        leagueName="Valley League"
        teamFeatures={[Feature.PRACTICE_PLANNING]}
        leagueFeatures={[]}
      />,
    );
    expect(markup).not.toContain('href="/league"');
  });
});
