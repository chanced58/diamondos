/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { PlayerSignupForm } from '../PlayerSignupForm';

it('checks age before asking for personal information', () => {
  render(<PlayerSignupForm />);
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'under13' } });
  expect(screen.getByRole('alert').textContent).toContain('parent or guardian');
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it.each(['teen', 'adult'])('shows the policy and terms beside signup for %s', (value) => {
  render(<PlayerSignupForm />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value } });
  expect(screen.getByRole('button', { name: 'Create my profile' })).toBeTruthy();
  expect(screen.getByText('Privacy Policy').getAttribute('href')).toBe('/privacy');
  expect(screen.getByText('Terms of Use').getAttribute('href')).toBe('/terms');
});
