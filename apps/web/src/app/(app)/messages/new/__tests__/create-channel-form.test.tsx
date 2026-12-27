/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { CreateChannelForm } from '../CreateChannelForm';

jest.mock('react-dom', () => ({
  ...jest.requireActual('react-dom'),
  useFormState: () => [null, () => undefined],
  useFormStatus: () => ({ pending: false }),
}));
jest.mock('../actions', () => ({ createChannelAction: jest.fn() }));

const people = [
  { userId: 'ad', firstName: 'Ada', lastName: 'Dean', role: 'athletic_director' },
  { userId: 'kid', firstName: 'Alex', lastName: 'Kim', role: 'player' },
];

it('should pick people only for a chosen channel, leaving out those always included', () => {
  render(<CreateChannelForm teamId="t1" allowTopic allowAnnouncement people={people} />);
  expect(screen.queryByLabelText(/Alex Kim/)).toBeNull();

  fireEvent.click(screen.getByLabelText(/Chosen people/));
  const pick = screen.getByLabelText(/Alex Kim/) as HTMLInputElement;
  expect([pick.name, pick.value]).toEqual(['memberIds', 'kid']);
  expect(screen.queryByLabelText(/Ada Dean/)).toBeNull();
  expect(screen.getByText('Head coaches and athletic directors are always included.')).toBeTruthy();
});
