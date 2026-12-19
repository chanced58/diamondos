/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PasswordSettingsClient } from '../PasswordSettingsClient';

const fetchMock = jest.fn();
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = fetchMock as unknown as typeof fetch;
});

function respond(status: number, body: unknown) {
  fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body });
}

function fill(password: string, confirmation = password) {
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: password } });
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: confirmation } });
  fireEvent.click(screen.getByRole('button', { name: 'Save password' }));
}

describe('PasswordSettingsClient', () => {
  it('should save a valid password for the account the page was opened for', async () => {
    respond(200, { ok: true });
    render(<PasswordSettingsClient userId="u1" email="coach@example.com" isReset={false} />);
    fill('correct horse');
    expect(await screen.findByText('Password saved')).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/auth/update-password');
    expect(JSON.parse(init.body)).toEqual({ userId: 'u1', password: 'correct horse' });
  });

  it('should refuse mismatched passwords without calling Supabase', () => {
    render(<PasswordSettingsClient userId="u1" email="coach@example.com" isReset={false} />);
    fill('correct horse', 'correct hors');
    expect(screen.getByRole('alert').textContent).toMatch(/don’t match/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should refuse a short password without calling Supabase', () => {
    render(<PasswordSettingsClient userId="u1" email="coach@example.com" isReset={false} />);
    fill('short');
    expect(screen.getByRole('alert').textContent).toMatch(/at least 8/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should show the server’s message when it refuses the password', async () => {
    respond(400, { error: 'That password is too easy to guess. Choose a stronger one.' });
    render(<PasswordSettingsClient userId="u1" email="coach@example.com" isReset={false} />);
    fill('password123');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/stronger/));
  });

  it('should say so when the browser switched accounts, without saving', async () => {
    respond(409, { error: 'This browser is now signed in to a different account.' });
    render(<PasswordSettingsClient userId="u1" email="coach@example.com" isReset={false} />);
    fill('correct horse');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/different account/));
    expect(screen.queryByText('Password saved')).toBeNull();
  });

  it('should offer the dashboard after a reset', async () => {
    respond(200, { ok: true });
    render(<PasswordSettingsClient userId="u1" email="coach@example.com" isReset />);
    fill('correct horse');
    const link = await screen.findByRole('link', { name: 'Go to the dashboard' });
    expect(link.getAttribute('href')).toBe('/dashboard');
  });
});
