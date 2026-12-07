/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { SignedInOnlyNotice } from '../SignedInOnlyNotice';

describe('SignedInOnlyNotice', () => {
  it('links to sign-in with the given return path', () => {
    render(<SignedInOnlyNotice leagueName="MSBL" loginHref="/login?redirectTo=/l/x" />);
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/login?redirectTo=/l/x');
  });

  it('uses the slate button fill, which stays a visible button in Dark and Dugout', () => {
    // A theme-backed gray-900 fill goes near-black in Dark and Dugout, the same as
    // the page; .slate-btn is #0f172a in Light and brand-600 there.
    render(<SignedInOnlyNotice leagueName="MSBL" loginHref="/login" />);
    const link = screen.getByRole('link', { name: 'Sign in' });
    expect(link.className).toContain('slate-btn');
    expect(link.className).not.toMatch(/\bbg-gray-/);
  });
});
