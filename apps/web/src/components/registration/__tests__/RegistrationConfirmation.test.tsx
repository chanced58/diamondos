/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { RegistrationConfirmation } from '../RegistrationConfirmation';

it('leaves waitlisted players out of the total due and labels them', () => {
  render(
    <RegistrationConfirmation
      seasonName="Spring 2027"
      leagues={[{ name: 'Minors', paymentInstructions: 'Venmo @rec' }, { name: 'Majors', paymentInstructions: null }]}
      result={{
        submissionId: 's',
        duplicate: false,
        registrations: [
          { id: '1', leagueName: 'Minors', playerName: 'A Lee', feeCents: 7500, waitlisted: false },
          { id: '2', leagueName: 'Majors', playerName: 'B Lee', feeCents: 2500, waitlisted: true },
        ],
      }}
    />,
  );
  expect(screen.getByText('Total due: $75')).toBeTruthy();
  expect(screen.getByText('Waitlist')).toBeTruthy();
  expect(screen.getByText('Venmo @rec')).toBeTruthy();
});
