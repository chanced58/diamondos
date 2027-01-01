import { AppState, Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { notifyTermsRequired } from '../../../lib/terms-required';
import { TERMS_VERSION } from '@baseball/shared/src/terms';
import { TermsGate } from '../TermsGate';

const mockAuth = { user: { id: 'a', email: 'a@example.test' } as { id: string; email: string } | null, signOut: jest.fn() };
const mockRead = jest.fn();
const mockWrite = jest.fn();
const mockCacheRead = jest.fn();
const mockCacheWrite = jest.fn();
const mockClient = { auth: { getSession: jest.fn() } };
jest.mock('../../../providers/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('../../../lib/supabase', () => ({ getSupabaseClient: () => mockClient }));
jest.mock('expo-splash-screen', () => ({ hideAsync: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: jest.requireActual('react-native').View }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: (...args: unknown[]) => mockCacheRead(...args),
  setItemAsync: (...args: unknown[]) => mockCacheWrite(...args),
}));
jest.mock('@baseball/database/src/terms', () => ({
  hasAcceptedTerms: (...args: unknown[]) => mockRead(...args),
  recordTermsAcceptance: (...args: unknown[]) => mockWrite(...args),
}));

function app() {
  return <TermsGate><Text>Team data</Text></TermsGate>;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.user = { id: 'a', email: 'a@example.test' };
  mockCacheRead.mockResolvedValue(null);
  mockCacheWrite.mockResolvedValue(undefined);
  mockClient.auth.getSession.mockResolvedValue({ data: { session: { access_token: 'current', user: { id: 'a' } } } });
  mockRead.mockResolvedValue(false);
  mockWrite.mockResolvedValue(undefined);
});

afterEach(() => { jest.restoreAllMocks(); });

it('keeps sign-in accessible before authentication', () => {
  mockAuth.user = null;
  render(app());
  expect(screen.getByText('Team data')).toBeTruthy();
  expect(mockRead).not.toHaveBeenCalled();
});

it('requires an explicit decision and waits for a saved receipt', async () => {
  render(app());
  expect(screen.queryByText('Team data')).toBeNull();
  const button = await screen.findByText('Accept and continue');
  fireEvent.press(button);
  expect(mockWrite).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole('checkbox'));
  fireEvent.press(button);
  expect(await screen.findByText('Team data')).toBeTruthy();
  expect(mockWrite).toHaveBeenCalledWith(mockClient, 'a', 'mobile');
  expect(mockCacheWrite).toHaveBeenCalledWith('inninglink.terms.a', TERMS_VERSION);
});

it('honors web acceptance but never carries it into a second account', async () => {
  mockRead.mockResolvedValueOnce(true);
  const view = render(app());
  await screen.findByText('Team data');
  mockAuth.user = { id: 'b', email: 'b@example.test' };
  view.rerender(app());
  expect(screen.queryByText('Team data')).toBeNull();
  await screen.findByText('Terms of Use');
  expect(mockRead).toHaveBeenLastCalledWith(mockClient, 'b', TERMS_VERSION);
  fireEvent.press(screen.getByText('Decline and sign out'));
  expect(mockAuth.signOut).toHaveBeenCalledWith('local');
  expect(mockWrite).not.toHaveBeenCalled();
});

it('keeps offline scoring available with a matching cached version', async () => {
  mockCacheRead.mockResolvedValueOnce(TERMS_VERSION);
  render(app());
  await screen.findByText('Team data');
  expect(mockRead).not.toHaveBeenCalled();
});

it('resumes after a browser acceptance without requiring a second signature', async () => {
  let activate: () => void;
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, fn: (s: string) => void) => {
    activate = () => fn('active');
    return { remove };
  }) as typeof AppState.addEventListener);
  render(app());
  await screen.findByRole('checkbox');
  mockRead.mockResolvedValueOnce(true);
  await act(async () => activate());
  await screen.findByText('Team data');
  expect(mockCacheWrite).toHaveBeenCalledWith('inninglink.terms.a', TERMS_VERSION);
  expect(mockWrite).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalled();
});

it('lets someone who used a different device recheck without signing out', async () => {
  render(app());
  await screen.findByText('Terms of Use');
  mockRead.mockResolvedValueOnce(true);
  fireEvent.press(screen.getByText(/Already accepted/));
  await screen.findByText('Team data');
  expect(mockWrite).not.toHaveBeenCalled();
  expect(mockAuth.signOut).not.toHaveBeenCalled();
});

it('ignores stale sessions and requires current web terms when the API requests a newer version', async () => {
  mockCacheRead.mockResolvedValue(TERMS_VERSION);
  render(app());
  await screen.findByText('Team data');
  await act(async () => notifyTermsRequired('previous', '2028-01-01'));
  expect(mockRead).not.toHaveBeenCalled();
  await act(async () => notifyTermsRequired('current', '2028-01-01'));
  await screen.findByText(/A newer version/);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(mockCacheWrite).toHaveBeenCalledWith('inninglink.terms.a', 'pending:2028-01-01');
  expect(mockRead).toHaveBeenCalledWith(mockClient, 'a', '2028-01-01');
  mockRead.mockResolvedValueOnce(true);
  fireEvent.press(screen.getByText(/Already accepted/));
  await screen.findByText('Team data');
  expect(mockWrite).not.toHaveBeenCalled();
});

it('remembers a newer pending edition without treating it as a receipt on restart', async () => {
  mockCacheRead.mockResolvedValue('pending:2028-01-01');
  render(app());
  await screen.findByText(/A newer version/);
  expect(mockRead).toHaveBeenCalledWith(mockClient, 'a', '2028-01-01');
  expect(screen.queryByText('Team data')).toBeNull();
});

it('blocks stale versions and failed saves and allows retrying', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockCacheRead.mockResolvedValue('previous');
  mockRead.mockRejectedValueOnce(new Error('Offline'));
  mockWrite.mockRejectedValueOnce(new Error('Offline'));
  render(app());
  fireEvent.press(await screen.findByText('Try again'));
  fireEvent.press(await screen.findByRole('checkbox'));
  fireEvent.press(screen.getByText('Accept and continue'));
  await waitFor(() => expect(screen.getByText(/couldn’t save/)).toBeTruthy());
  expect(mockCacheWrite).not.toHaveBeenCalled();
  expect(screen.queryByText('Team data')).toBeNull();
});
