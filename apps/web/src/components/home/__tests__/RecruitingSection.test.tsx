/** @jest-environment jsdom */
import { render, screen, within } from '@testing-library/react';
import { DEMO_PLAYER } from '@/app/demo/player-profile/mock-data';
import { RecruitingSection } from '../RecruitingSection';

jest.mock('../home-page.module.css', () => ({}));

it('positions the recruiting demo and Player Pro as profile-specific actions', () => {
  render(<RecruitingSection siteName="InningLink" />);
  const section = screen.getByRole('region', { name: /built for recruiting/i });
  expect(section.id).toBe('player-profiles');
  expect(screen.getByRole('link', { name: 'See a sample profile' }).getAttribute('href')).toBe('/demo/player-profile');
  expect(screen.getByRole('link', { name: 'Explore Player Pro' }).getAttribute('href')).toBe('/pricing#player-pro');
  expect(screen.queryByText(/start free/i)).toBeNull();
  expect(screen.getByRole('heading', { name: `${DEMO_PLAYER.firstName} ${DEMO_PLAYER.lastName}` })).toBeTruthy();
  expect(within(screen.getByLabelText('Career statistics')).getByText(DEMO_PLAYER.careerBatting.avg)).toBeTruthy();
});
