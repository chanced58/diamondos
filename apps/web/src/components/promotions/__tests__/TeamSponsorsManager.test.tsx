/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import type { TeamSponsorsAdminView } from '@/lib/services/teams/team-sponsors';
import { TEAM_SPONSORS_NO_LEAGUE } from '@/lib/services/teams/team-sponsors-copy';
import { PromotionsManager, type PromotionActions } from '../PromotionsManager';
import { TeamSponsorsManager } from '../TeamSponsorsManager';

const TEAM_ID = '44444444-4444-4444-8444-444444444444';

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock('@/lib/team-sponsors/actions', () => ({
  saveTeamSponsorAdAction: jest.fn(),
  deleteTeamSponsorAdAction: jest.fn(),
  moveTeamSponsorAdAction: jest.fn(),
  setTeamSponsorDisplayAction: jest.fn(),
}));

function view(noLeague: boolean): TeamSponsorsAdminView {
  return {
    allowed: !noLeague,
    noLeague,
    announcementsDisplay: 'hidden',
    sponsorAdsDisplay: 'constant',
    announcements: [],
    sponsorAds: [],
  };
}

describe('TeamSponsorsManager', () => {
  it('should show only the no-league note and no Add button for a team in no league', () => {
    render(<TeamSponsorsManager owner={{ kind: 'team', id: TEAM_ID }} initial={view(true)} />);
    expect(screen.getByText(TEAM_SPONSORS_NO_LEAGUE)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add sponsor ad' })).toBeNull();
  });

  it('should show the sponsor list with no announcements for a team in a league', () => {
    render(<TeamSponsorsManager owner={{ kind: 'team', id: TEAM_ID }} initial={view(false)} />);
    expect(screen.getByRole('heading', { name: 'Sponsor ads' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Announcements' })).toBeNull();
    expect(screen.getByText(/on the team page/)).toBeTruthy();
  });
});

describe('PromotionsManager sponsors-only mode', () => {
  it('should render no announcements heading with kinds sponsorAds', () => {
    const actions = {} as PromotionActions;
    render(
      <PromotionsManager owner={{ kind: 'league', id: TEAM_ID }} initial={view(false)} actions={actions} kinds={['sponsorAds']} />,
    );
    expect(screen.queryByRole('heading', { name: 'Announcements' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Sponsor ads' })).toBeTruthy();
  });
});
