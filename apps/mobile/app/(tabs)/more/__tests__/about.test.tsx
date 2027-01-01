import { Alert, Linking, Share } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

const mockGetDeviceId = jest.fn();
const mockSync = jest.fn();
jest.mock('../../../../src/lib/device-id', () => ({ getDeviceId: () => mockGetDeviceId() }));
jest.mock('../../../../src/lib/app-version', () => ({ UPDATE_ID: null, versionLabel: () => '1.3.9 (build 57)' }));
jest.mock('../../../../src/providers/AuthProvider', () => ({ useAuth: () => ({ user: { email: 'sam@example.com' } }) }));
jest.mock('../../../../src/providers/RoleProvider', () => ({ useRole: () => ({ activeTeam: { teamName: 'Hawks', role: 'parent' } }) }));
jest.mock('../../../../src/providers/SyncProvider', () => ({ useSyncContext: () => mockSync() }));

/* eslint-disable @typescript-eslint/no-var-requires */
const AboutScreen = require('../about').default;
/* eslint-enable @typescript-eslint/no-var-requires */

beforeEach(() => {
  jest.restoreAllMocks();
  mockGetDeviceId.mockResolvedValue('device-1');
  mockSync.mockReturnValue({ lastSyncedAt: null, lastSyncError: null, isOffline: false, pendingEventsCount: 2 });
});

describe('About screen', () => {
  it('should give the public policy address if the device cannot open the link', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<AboutScreen />);
    await screen.findByText('device-1');
    fireEvent.press(screen.getByRole('link', { name: 'Privacy Policy' }));
    await waitFor(() => expect(alert).toHaveBeenCalledWith(
      expect.any(String), expect.stringContaining('https://www.inninglink.com/privacy'),
    ));
    expect(warn).toHaveBeenCalledWith(expect.any(String), 'https://www.inninglink.com/privacy', expect.any(Error));
  });

  it('should show the version, device, account and waiting plays', async () => {
    render(<AboutScreen />);
    expect(await screen.findByText('device-1')).toBeTruthy();
    for (const text of ['1.3.9 (build 57)', 'Original build', 'sam@example.com', 'Hawks · Parent', '2 plays']) {
      expect(screen.getByText(text)).toBeTruthy();
    }
  });

  it('should share the details as text', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    render(<AboutScreen />);
    await screen.findByText('device-1');
    fireEvent.press(screen.getByText('Share details'));
    expect(share).toHaveBeenCalledWith({ message: expect.stringContaining('Device ID: device-1') });
  });

  it('should open an email to support with the details', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    render(<AboutScreen />);
    await screen.findByText('device-1');
    fireEvent.press(screen.getByText('Email support'));
    expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/^mailto:support@diamondos\.app\?.*device-1/));
  });

  it('should give the address when the phone has no mail app', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no handler'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    render(<AboutScreen />);
    await screen.findByText('device-1');
    fireEvent.press(screen.getByText('Email support'));
    await waitFor(() => expect(alert).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('support@diamondos.app')));
  });

  it('should still open when the device ID cannot be read', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockGetDeviceId.mockRejectedValue(new Error('keychain locked'));
    render(<AboutScreen />);
    await waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(screen.getByText('Unknown')).toBeTruthy();
  });
});
