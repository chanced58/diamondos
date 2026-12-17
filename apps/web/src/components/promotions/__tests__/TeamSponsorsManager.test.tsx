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

function view(noLeague: boolean, overrides: Partial<TeamSponsorsAdminView> = {}): TeamSponsorsAdminView {
  return {
    allowed: !noLeague,
    noLeague,
    announcementsDisplay: 'hidden',
    sponsorAdsDisplay: 'constant',
    announcements: [],
    sponsorAds: [],
    ...overrides,
  };
}

const AD = {
  id: 'ad1',
  sponsorName: 'Acme',
  imageUrl: 'https://example.com/a.png',
  linkUrl: null,
  startsAt: null,
  endsAt: null,
  timeZone: 'UTC',
  sortOrder: 0,
  updatedAt: '2026-01-01T00:00:00Z',
} as unknown as TeamSponsorsAdminView['sponsorAds'][number];
const HINT = /Sponsors won.t show on the team page until you choose Constant or Slideshow/;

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

describe('team sponsors display hint and plan copy', () => {
  const owner = { kind: 'team', id: TEAM_ID } as const;
  it('should hint when the display is hidden and there are ads', () => {
    render(<TeamSponsorsManager owner={owner} initial={view(false, { sponsorAdsDisplay: 'hidden', sponsorAds: [AD] })} />);
    expect(screen.getByText(HINT)).toBeTruthy();
  });
  it('should not hint when the display is constant', () => {
    render(<TeamSponsorsManager owner={owner} initial={view(false, { sponsorAds: [AD] })} />);
    expect(screen.queryByText(HINT)).toBeNull();
  });
  it('should not hint with no ads', () => {
    render(<TeamSponsorsManager owner={owner} initial={view(false, { sponsorAdsDisplay: 'hidden' })} />);
    expect(screen.queryByText(HINT)).toBeNull();
  });
  it('should name the plan needed for an app team', () => {
    render(<TeamSponsorsManager owner={owner} initial={view(false, { allowed: false })} />);
    expect(screen.getByText(/Custom branding on the team's plan, or a league plan with league management/)).toBeTruthy();
  });
  it('should name the league plan for a league-owned team', () => {
    render(<TeamSponsorsManager owner={{ kind: 'opponent_team', id: TEAM_ID }} initial={view(false, { allowed: false })} />);
    expect(screen.getByText(/Sponsors need a league plan with league management/)).toBeTruthy();
  });
});
