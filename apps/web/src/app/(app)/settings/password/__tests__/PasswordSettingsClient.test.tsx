/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PasswordSettingsClient } from '../PasswordSettingsClient';

const mockUpdateUser = jest.fn();

jest.mock('@/lib/supabase/client', () => ({
  createBrowserClient: () => ({ auth: { updateUser: mockUpdateUser } }),
}));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

beforeEach(() => jest.clearAllMocks());

function fill(password: string, confirmation = password) {
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: password } });
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: confirmation } });
  fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
}

describe('PasswordSettingsClient', () => {
  it('should save a valid password through Supabase', async () => {
    mockUpdateUser.mockResolvedValue({ error: null });
    render(<PasswordSettingsClient email="coach@example.com" isReset={false} />);
    fill('correct horse');
    expect(await screen.findByText('Password saved')).toBeTruthy();
    expect(mockUpdateUser).toHaveBeenCalledWith({ password: 'correct horse' });
  });

  it('should refuse mismatched passwords without calling Supabase', () => {
    render(<PasswordSettingsClient email="coach@example.com" isReset={false} />);
    fill('correct horse', 'correct hors');
    expect(screen.getByRole('alert').textContent).toMatch(/don’t match/);
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('should refuse a short password without calling Supabase', () => {
    render(<PasswordSettingsClient email="coach@example.com" isReset={false} />);
    fill('short');
    expect(screen.getByRole('alert').textContent).toMatch(/at least 8/);
    expect(mockUpdateUser).not.toHaveBeenCalled();
  });

  it('should explain a password Supabase calls weak', async () => {
    mockUpdateUser.mockResolvedValue({ error: { code: 'weak_password', status: 422, message: 'weak' } });
    render(<PasswordSettingsClient email="coach@example.com" isReset={false} />);
    fill('password123');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/stronger/));
  });

  it('should offer the dashboard after a reset', async () => {
    mockUpdateUser.mockResolvedValue({ error: null });
    render(<PasswordSettingsClient email="coach@example.com" isReset />);
    fill('correct horse');
    const link = await screen.findByRole('link', { name: 'Go to the dashboard' });
    expect(link.getAttribute('href')).toBe('/dashboard');
  });
});
