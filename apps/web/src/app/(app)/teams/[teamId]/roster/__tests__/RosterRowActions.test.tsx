/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { RosterRowActions } from '../RosterRowActions';

jest.mock('react-dom', () => ({
  ...jest.requireActual('react-dom'),
  // A string action: React 18's DOM warns on a function form action outside Next.
  useFormState: (_action: unknown, initial: unknown) => [initial, '/remove'],
  useFormStatus: () => ({ pending: false }),
}));
jest.mock('../actions', () => ({ removePlayerAction: jest.fn() }));

const TEAM = '11111111-1111-4111-8111-111111111111';
const PLAYER = '22222222-2222-4222-8222-222222222222';

it('should link Notes to the player goals and notes page when given one', () => {
  const notesHref = `/goals/${PLAYER}?teamId=${TEAM}`;
  render(<RosterRowActions teamId={TEAM} playerId={PLAYER} playerName="Ada Lovelace" notesHref={notesHref} />);

  expect(screen.getByRole('link', { name: 'Notes' }).getAttribute('href')).toBe(notesHref);
  expect(screen.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe(`/teams/${TEAM}/roster/${PLAYER}`);
});

it('should show no Notes link when the team plan has no goals and notes', () => {
  render(<RosterRowActions teamId={TEAM} playerId={PLAYER} playerName="Ada Lovelace" />);

  expect(screen.queryByRole('link', { name: 'Notes' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
});

it('should right-align the actions under the right-aligned Actions header', () => {
  const { container } = render(<RosterRowActions teamId={TEAM} playerId={PLAYER} playerName="Ada Lovelace" />);

  expect((container.firstChild as HTMLElement).className).toContain('justify-end');
});
