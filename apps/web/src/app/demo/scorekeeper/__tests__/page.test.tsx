/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createBrowserClient } from '@/lib/supabase/client';
import ScorekeeperDemoPage from '../page';

jest.mock('@/lib/supabase/client', () => ({ createBrowserClient: jest.fn() }));
jest.mock('@/app/(app)/games/[gameId]/actions', () => ({ endGameAction: jest.fn() }));
// Next's React provides these hooks. The Jest version does not.
jest.mock('react-dom', () => ({
  ...jest.requireActual<typeof import('react-dom')>('react-dom'),
  useFormState: () => [null, '/end-game'],
  useFormStatus: () => ({ pending: false }),
}));

it('renders a public practice game, inherits appearance, and records a pitch locally', async () => {
  let id = 0;
  Object.defineProperty(window.crypto, 'randomUUID', { value: () => `event-${++id}`, configurable: true });
  document.documentElement.setAttribute('data-theme', 'dark');
  const { container } = render(<ScorekeeperDemoPage />);
  expect(screen.getByText('Practice Mode')).toBeTruthy();
  expect(container.querySelector('[data-theme="light"]')).toBeNull();
  expect(screen.getAllByRole('link', { name: /exit demo/i }).map((link) => link.getAttribute('href'))).toEqual(['/', '/']);
  expect(createBrowserClient).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'FB' }));
  fireEvent.click(screen.getByRole('button', { name: '5' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ball' })); });
  expect(screen.getByLabelText('B: 1 of 4')).toBeTruthy();
  expect(createBrowserClient).not.toHaveBeenCalled();

  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Reset Game' })[0]); });
  expect(screen.getByLabelText('B: 0 of 4')).toBeTruthy();
  expect(createBrowserClient).not.toHaveBeenCalled();
  document.documentElement.removeAttribute('data-theme');
});
