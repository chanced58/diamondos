/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { TERMS_VERSION } from '@baseball/shared/src/terms';
import { ReminderList } from '../ReminderList';

const mockEmail = jest.fn();
jest.mock('../actions', () => ({ emailTermsReminder: (input: unknown) => mockEmail(input) }));

const one = { id: 'one', email: 'one@example.test' };
const two = { id: 'two', email: 'two@example.test' };
beforeEach(() => { jest.clearAllMocks(); });

it('requires selection and confirmation and queues only the chosen account', async () => {
  mockEmail.mockResolvedValue('queued');
  render(<ReminderList recipients={[one, two]} configured />);
  fireEvent.click(screen.getByText(one.email));
  fireEvent.click(screen.getByText('Review selection (1)'));
  fireEvent.click(screen.getByText('Cancel'));
  expect(mockEmail).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Review selection (1)'));
  fireEvent.click(screen.getByText('Confirm and send'));
  expect(await screen.findByText('Email queued')).toBeTruthy();
  expect(mockEmail).toHaveBeenCalledTimes(1);
  expect(mockEmail).toHaveBeenCalledWith({ ...one, version: TERMS_VERSION });
  expect((screen.getByLabelText(/one@example/) as HTMLInputElement).disabled).toBe(true);
});

it('never offers to send when email is unconfigured', () => {
  render(<ReminderList recipients={[one]} configured={false} />);
  expect(screen.getByRole('alert')).toBeTruthy();
  expect((screen.getByText('Review selection (0)') as HTMLButtonElement).disabled).toBe(true);
  expect(mockEmail).not.toHaveBeenCalled();
});
