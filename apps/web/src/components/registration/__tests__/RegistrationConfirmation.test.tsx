/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import type { SubmittedRegistrationLine } from '@/lib/services/registration/public-registration';
import { RegistrationConfirmation } from '../RegistrationConfirmation';

const line = (over: Partial<SubmittedRegistrationLine>): SubmittedRegistrationLine => ({
  id: '1',
  periodLeagueId: 'pl-1',
  leagueName: 'Minors',
  playerName: 'A Lee',
  feeCents: 7500,
  paymentInstructions: null,
  waitlisted: false,
  ...over,
});

const result = {
  submissionId: 's',
  duplicate: false,
  registrations: [
    line({ id: '1', periodLeagueId: 'pl-1', leagueName: 'Minors', playerName: 'A Lee', feeCents: 7500, paymentInstructions: 'Venmo @rec' }),
    line({ id: '2', periodLeagueId: 'pl-2', leagueName: 'Majors', playerName: 'B Lee', feeCents: 2500, waitlisted: true }),
    line({ id: '3', periodLeagueId: 'pl-3', leagueName: 'Rookies', playerName: 'C Lee', feeCents: null }),
  ],
};

it('leaves waitlisted players out of the total due and labels them', () => {
  render(<RegistrationConfirmation seasonName="Spring 2027" result={result} contactEmail="rec@example.com" contactPhone={null} />);
  expect(screen.getByText('Total due: $75.00')).toBeTruthy();
  expect(screen.getByText('Waitlist')).toBeTruthy();
  expect(screen.getByText('Fee to be announced')).toBeTruthy();
  expect(screen.getByText('Venmo @rec')).toBeTruthy();
});

it('shows the organization contact, with the phone only when there is one', () => {
  const { unmount } = render(
    <RegistrationConfirmation seasonName="Spring 2027" result={result} contactEmail="rec@example.com" contactPhone={null} />,
  );
  expect(screen.getByRole('link', { name: 'rec@example.com' }).getAttribute('href')).toBe('mailto:rec@example.com');
  expect(screen.queryByRole('link', { name: /555/ })).toBeNull();
  unmount();

  render(
    <RegistrationConfirmation seasonName="Spring 2027" result={result} contactEmail="rec@example.com" contactPhone="555-0100" />,
  );
  expect(screen.getByRole('link', { name: '555-0100' }).getAttribute('href')).toBe('tel:555-0100');
});

it('moves focus to the heading', () => {
  render(<RegistrationConfirmation seasonName="Spring 2027" result={result} contactEmail="rec@example.com" contactPhone={null} />);
  const heading = screen.getByRole('heading', { name: "You're registered for Spring 2027" });
  expect(heading.getAttribute('tabindex')).toBe('-1');
  expect(document.activeElement).toBe(heading);
});

it('shows each registration\'s own payment instructions when two leagues share a name', () => {
  const sameName = {
    submissionId: 's',
    duplicate: false,
    registrations: [
      line({ id: '1', periodLeagueId: 'pl-north', leagueName: 'Minors', feeCents: 5000, paymentInstructions: 'Pay North at the field' }),
      line({ id: '2', periodLeagueId: 'pl-south', leagueName: 'Minors', playerName: 'B Lee', feeCents: 6000, paymentInstructions: 'Pay South by check' }),
    ],
  };
  render(<RegistrationConfirmation seasonName="Spring 2027" result={sameName} contactEmail="rec@example.com" contactPhone={null} />);
  expect(screen.getByText('Pay North at the field')).toBeTruthy();
  expect(screen.getByText('Pay South by check')).toBeTruthy();
  expect(screen.getByText('Total due: $110.00')).toBeTruthy();
});
