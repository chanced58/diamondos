/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LoginForm } from '../LoginForm';

const fetchMock = jest.fn();
const assignMock = jest.fn();

const originalLocation = Object.getOwnPropertyDescriptor(window, 'location');

beforeAll(() => {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, assign: assignMock },
  });
});

afterAll(() => {
  if (originalLocation) Object.defineProperty(window, 'location', originalLocation);
});

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = fetchMock as unknown as typeof fetch;
});

function respond(status: number, body: unknown) {
  fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body });
}

function lastCall() {
  const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
  return { url, body: JSON.parse(init.body) };
}

describe('LoginForm', () => {
  it('should sign in with a password and go to the returned page', async () => {
    render(<LoginForm redirectTo="/teams/t1/roster" />);
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'Coach@Example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret123' } });
    respond(200, { ok: true, next: '/teams/t1/roster' });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(assignMock).toHaveBeenCalledWith('/teams/t1/roster'));
    expect(lastCall()).toEqual({
      url: '/api/auth/sign-in-with-password',
      body: { email: 'coach@example.com', password: 'secret123', next: '/teams/t1/roster' },
    });
  });

  it('should show the server’s message when the password is wrong', async () => {
    render(<LoginForm />);
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'a@b.co' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'nope' } });
    respond(401, { error: 'Incorrect email or password.' });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Incorrect email or password.');
    expect(assignMock).not.toHaveBeenCalled();
  });

  it('should still send a magic link', async () => {
    render(<LoginForm />);
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link instead' }));
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'a@b.co' } });
    respond(200, { sent: true });
    fireEvent.click(screen.getByRole('button', { name: 'Send sign-in link' }));

    expect(await screen.findByText(/We sent a sign-in link/)).toBeTruthy();
    expect(lastCall().url).toBe('/api/auth/send-magic-link');
  });

  it('should send a reset link from Forgot password', async () => {
    render(<LoginForm />);
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'a@b.co' } });
    respond(200, { sent: true });
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));

    expect(await screen.findByText(/link to choose a new/)).toBeTruthy();
    expect(lastCall()).toEqual({ url: '/api/auth/send-password-reset', body: { email: 'a@b.co' } });
  });

  it('should keep Sign in disabled until both fields are filled', () => {
    render(<LoginForm />);
    const button = screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'a@b.co' } });
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'x' } });
    expect(button.disabled).toBe(false);
  });
});
