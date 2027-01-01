/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import TermsPage from '../page';

const mockUser = jest.fn();
const mockAccepted = jest.fn();
jest.mock('@/lib/supabase/server', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: mockUser() } }) } }),
}));
jest.mock('@baseball/database/src/terms', () => ({
  hasAcceptedTerms: () => mockAccepted(),
}));
jest.mock('../../privacy/privacy.module.css', () => ({}));
// Jest renders plain React 18 without Next's server action transform.
jest.mock('../actions', () => ({ acceptTerms: '/terms', declineTerms: '/terms' }));

beforeEach(() => {
  mockUser.mockReturnValue({ id: 'one', email: 'coach@example.test' });
  mockAccepted.mockResolvedValue(false);
});

it('offers a sign-in path on a phone without a browser session', async () => {
  mockUser.mockReturnValue(null);
  render(await TermsPage({ searchParams: {} }));
  expect(screen.getByText('Sign in to review and accept').getAttribute('href')).toBe('/login?redirectTo=%2Fterms');
  expect(screen.queryByRole('checkbox')).toBeNull();
});

it('identifies the account and requires an explicit choice after following a reminder', async () => {
  render(await TermsPage({ searchParams: { next: '//example.test' } }));
  expect(screen.getByText('coach@example.test')).toBeTruthy();
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect(screen.getByText('Check again').getAttribute('href')).toBe('/terms');
});

it('confirms acceptance and explains how to resume without asking twice', async () => {
  mockAccepted.mockResolvedValue(true);
  render(await TermsPage({ searchParams: {} }));
  expect(screen.getByRole('status').textContent).toContain('Return to InningLink');
  expect(screen.queryByRole('checkbox')).toBeNull();
});
