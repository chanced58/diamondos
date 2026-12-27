/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { TeamAlertNotice } from '../TeamAlertNotice';
import { withTeamAlert } from '@/lib/team-alert-url';

const mockReplace = jest.fn();
let mockUrl = '/games';
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: (...args: unknown[]) => mockReplace(...args) }),
  usePathname: () => mockUrl.split('?')[0],
  useSearchParams: () => new URLSearchParams(mockUrl.split('?')[1]),
}));

beforeEach(() => jest.clearAllMocks());

it('should warn on the page a change leads to, and go away when dismissed', () => {
  mockUrl = `${withTeamAlert('/games?month=2027-01', { teamAlertProblem: 'no_team_channel' })}`;
  render(<TeamAlertNotice />);
  expect(screen.getByRole('alert').textContent).toContain("there's no announcement channel for the whole team");
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
  expect(mockReplace).toHaveBeenCalledWith('/games?month=2027-01', { scroll: false });
});

it('should not claim the team missed it when that is only possible', () => {
  mockUrl = withTeamAlert('/games', { teamAlertProblem: 'unconfirmed' });
  render(<TeamAlertNotice />);
  expect(screen.getByRole('alert').textContent).toContain('Your team may not have been notified.');
});

it('should show nothing when the team was notified, or for a made-up reason', () => {
  mockUrl = withTeamAlert('/games', {});
  expect(mockUrl).toBe('/games');
  const { container, rerender } = render(<TeamAlertNotice />);
  expect(container.innerHTML).toBe('');
  mockUrl = '/games?team_alert=Call+555-0100';
  rerender(<TeamAlertNotice />);
  expect(container.innerHTML).toBe('');
});
