/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { RegistrationConfirmation } from '../RegistrationConfirmation';

const result = {
  submissionId: 's',
  duplicate: false,
  registrations: [
    { id: '1', leagueName: 'Minors', playerName: 'A Lee', feeCents: 7500, waitlisted: false },
    { id: '2', leagueName: 'Majors', playerName: 'B Lee', feeCents: 2500, waitlisted: true },
    { id: '3', leagueName: 'Rookies', playerName: 'C Lee', feeCents: null, waitlisted: false },
  ],
};
const leagues = [
  { name: 'Minors', paymentInstructions: 'Venmo @rec' },
  { name: 'Majors', paymentInstructions: null },
  { name: 'Rookies', paymentInstructions: null },
];

it('leaves waitlisted players out of the total due and labels them', () => {
  render(<RegistrationConfirmation seasonName="Spring 2027" leagues={leagues} result={result} contactEmail="rec@example.com" contactPhone={null} />);
  expect(screen.getByText('Total due: $75.00')).toBeTruthy();
  expect(screen.getByText('Waitlist')).toBeTruthy();
  expect(screen.getByText('Fee to be announced')).toBeTruthy();
  expect(screen.getByText('Venmo @rec')).toBeTruthy();
});

it('shows the organization contact, with the phone only when there is one', () => {
  const { unmount } = render(
    <RegistrationConfirmation seasonName="Spring 2027" leagues={leagues} result={result} contactEmail="rec@example.com" contactPhone={null} />,
  );
  expect(screen.getByRole('link', { name: 'rec@example.com' }).getAttribute('href')).toBe('mailto:rec@example.com');
  expect(screen.queryByRole('link', { name: /555/ })).toBeNull();
  unmount();

  render(
    <RegistrationConfirmation seasonName="Spring 2027" leagues={leagues} result={result} contactEmail="rec@example.com" contactPhone="555-0100" />,
  );
  expect(screen.getByRole('link', { name: '555-0100' }).getAttribute('href')).toBe('tel:555-0100');
});

it('moves focus to the heading', () => {
  render(<RegistrationConfirmation seasonName="Spring 2027" leagues={leagues} result={result} contactEmail="rec@example.com" contactPhone={null} />);
  const heading = screen.getByRole('heading', { name: "You're registered for Spring 2027" });
  expect(heading.getAttribute('tabindex')).toBe('-1');
  expect(document.activeElement).toBe(heading);
});
