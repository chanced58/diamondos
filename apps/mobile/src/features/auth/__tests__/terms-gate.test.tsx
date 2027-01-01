import { Text } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { TERMS_VERSION } from '@baseball/shared/src/terms';
import { TermsGate } from '../TermsGate';

const mockAuth = { user: { id: 'a', email: 'a@example.test' } as { id: string; email: string } | null, signOut: jest.fn() };
const mockRead = jest.fn();
const mockWrite = jest.fn();
const mockCacheRead = jest.fn();
const mockCacheWrite = jest.fn();
jest.mock('../../../providers/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('../../../lib/supabase', () => ({ getSupabaseClient: () => ({}) }));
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
  expect(mockWrite).toHaveBeenCalledWith({}, 'a', 'mobile');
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
  expect(mockRead).toHaveBeenLastCalledWith({}, 'b');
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
