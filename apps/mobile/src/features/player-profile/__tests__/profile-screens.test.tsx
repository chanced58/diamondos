import { Alert, Share } from 'react-native';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderWithQuery } from '../../../__tests__/render-with-query';
import { ApiError } from '../../../lib/api-client';

const mockPush = jest.fn();
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  __esModule: true,
  router: { push: (...args: unknown[]) => mockPush(...args), back: () => mockBack() },
  Stack: { Screen: ({ options }: { options?: { headerRight?: () => import('react').JSX.Element } }) => options?.headerRight?.() ?? null },
  useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn() }),
}));
jest.mock('../../../providers/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
jest.mock('../../../lib/web-links', () => ({ webUrl: () => 'https://app.test/', openOnWeb: jest.fn() }));
const mockClient = { get: jest.fn(), request: jest.fn(), post: jest.fn(), patch: jest.fn(), put: jest.fn() };
jest.mock('../../../lib/api-client', () => ({
  ...jest.requireActual('../../../lib/api-client'),
  apiClient: {
    get: (...args: unknown[]) => mockClient.get(...args),
    request: (...args: unknown[]) => mockClient.request(...args),
    post: (...args: unknown[]) => mockClient.post(...args),
    patch: (...args: unknown[]) => mockClient.patch(...args),
    put: (...args: unknown[]) => mockClient.put(...args),
  },
}));
jest.mock('../../../lib/supabase', () => ({ getSupabaseClient: jest.fn() }));

/* eslint-disable @typescript-eslint/no-var-requires */
const MyProfileScreen = require('../../../../app/(tabs)/more/profile/index').default;
const EditProfileScreen = require('../../../../app/(tabs)/more/profile/edit').default;
/* eslint-enable @typescript-eslint/no-var-requires */

const profile = {
  userId: 'u1', handle: 'sam', isPublic: false, visibility: 'private', headline: 'SS · 2027', bio: null, profilePhotoUrl: null,
  heightInches: 73, weightLbs: null, gpa: null, satScore: null, actScore: null, targetMajors: [], sixtyYardDashSeconds: null,
  exitVelocityMph: null, pitchVelocityMph: null, popTimeSeconds: null, achievements: ['Captain'], updatedAt: 'v1',
};
const response = {
  profile,
  highlights: [{ id: 'h1', title: 'Walk-off', url: 'https://youtu.be/x' }],
  photos: [],
  pro: { isPro: true, label: 'Player Pro · Included with Hawks', note: null },
  firstName: 'Sam', lastName: 'Rivera', suggestedHandle: 'samrivera', publicUrl: 'https://app.test/p/sam', lastEditedBy: null,
};
const free = { isPro: false, label: 'Free', note: null };
const pressAlertButton = (label: string) => {
  const buttons = (Alert.alert as jest.Mock).mock.calls.at(-1)[2] as Array<{ text: string; onPress?: () => void }>;
  buttons.find((b) => b.text === label)?.onPress?.();
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
  mockClient.get.mockResolvedValue(response);
  mockClient.request.mockResolvedValue({ career: null, seasons: [], imported: [] });
  for (const write of [mockClient.post, mockClient.patch, mockClient.put]) write.mockResolvedValue({ userId: 'u1' });
});

describe('My Profile', () => {
  it('should show the profile, saying which sections are empty', async () => {
    renderWithQuery(<MyProfileScreen />);
    expect(await screen.findByText('Sam Rivera')).toBeTruthy();
    expect(screen.getByText('Player Pro · Included with Hawks')).toBeTruthy();
    expect(screen.getByText('6\'1"')).toBeTruthy();
    expect(screen.getByText('• Captain')).toBeTruthy();
    // About, Academics, Photos.
    expect(screen.getAllByText('Not added yet')).toHaveLength(3);
    expect(await screen.findByText(/No career stats yet/)).toBeTruthy();
    fireEvent.press(screen.getByText('Edit'));
    expect(mockPush).toHaveBeenCalledWith('/(tabs)/more/profile/edit');
  });

  it('should keep the profile on screen when only the career stats fail', async () => {
    mockClient.request.mockRejectedValueOnce(new ApiError('timeout', 'slow'));
    renderWithQuery(<MyProfileScreen />);
    fireEvent.press(await screen.findByText('Load stats again'));
    expect(await screen.findByText(/No career stats yet/)).toBeTruthy();
    expect(screen.getByText('Sam Rivera')).toBeTruthy();
  });

  it('should show imported seasons when no game was scored', async () => {
    const imported = [{ key: 'i', title: 'Sam Rivera (2024)', subtitle: 'Fall · Imported', batting: [{ label: 'AVG', value: '.300' }], pitching: null }];
    mockClient.request.mockResolvedValue({ career: null, seasons: [], imported });
    renderWithQuery(<MyProfileScreen />);
    expect(await screen.findByText('.300')).toBeTruthy();
    expect(screen.queryByText(/No career stats yet/)).toBeNull();
    expect(screen.queryByText('Career')).toBeNull();
  });

  it('should publish only after confirming', async () => {
    renderWithQuery(<MyProfileScreen />);
    fireEvent.press(await screen.findByText('Publish'));
    expect(mockClient.put).not.toHaveBeenCalled();
    pressAlertButton('Publish');
    await waitFor(() => expect(mockClient.put).toHaveBeenCalledWith('/players/u1/profile/visibility', { isPublic: true }));
  });

  it('should share a public profile’s link and make it private', async () => {
    mockClient.get.mockResolvedValue({ ...response, profile: { ...profile, visibility: 'public', isPublic: true } });
    renderWithQuery(<MyProfileScreen />);
    fireEvent.press(await screen.findByText('Share link'));
    expect(Share.share).toHaveBeenCalledWith({ url: 'https://app.test/p/sam' });
    fireEvent.press(screen.getByText('Make private'));
    await waitFor(() => expect(mockClient.put).toHaveBeenCalledWith('/players/u1/profile/visibility', { isPublic: false }));
  });

  it('should let a Pro player without a profile create one', async () => {
    mockClient.get.mockResolvedValue({ ...response, profile: null });
    renderWithQuery(<MyProfileScreen />);
    expect((await screen.findByLabelText('Handle')).props.value).toBe('samrivera');
    fireEvent.press(screen.getByText('Create profile'));
    await waitFor(() => expect(mockClient.post).toHaveBeenCalledWith('/players/u1/profile', { handle: 'samrivera' }));
  });

  it('should tell a player without Pro or a profile why there is none', async () => {
    mockClient.get.mockResolvedValue({ ...response, profile: null, pro: free });
    renderWithQuery(<MyProfileScreen />);
    expect(await screen.findByText(/comes with Player Pro, which your team's plan doesn't include/)).toBeTruthy();
    expect(screen.queryByText('Create profile')).toBeNull();
  });

  it('should offer another try when loading fails, not say there is no profile', async () => {
    mockClient.get.mockRejectedValueOnce(new ApiError('offline', 'offline'));
    renderWithQuery(<MyProfileScreen />);
    fireEvent.press(await screen.findByText('Try again'));
    expect(await screen.findByText('Sam Rivera')).toBeTruthy();
  });
});

describe('Edit profile', () => {
  it('should save against the version it opened, then go back', async () => {
    const { client } = renderWithQuery(<EditProfileScreen />);
    fireEvent.changeText(await screen.findByLabelText('Bio'), 'Lefty');
    // A parent saves on the web and the app refetches while the player types.
    client.setQueryData(['player-profile', 'u1'], { ...response, profile: { ...profile, bio: 'Parent', updatedAt: 'v2' } });
    fireEvent.press(screen.getByText('Save profile'));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(mockClient.patch).toHaveBeenCalledWith('/players/u1/profile', expect.objectContaining({ bio: 'Lefty', expectedUpdatedAt: 'v1' }));
  });

  it('should recover from a stale save by loading the latest without losing the draft', async () => {
    const stale = new ApiError('conflict', 'This changed since you opened it. Reload and try again.');
    mockClient.patch.mockRejectedValueOnce(stale);
    renderWithQuery(<EditProfileScreen />);
    fireEvent.changeText(await screen.findByLabelText('Bio'), 'Lefty');
    mockClient.get.mockResolvedValue({ ...response, profile: { ...profile, bio: 'Parent', weightLbs: 185, updatedAt: 'v2' } });
    fireEvent.press(screen.getByText('Save profile'));

    fireEvent.press(await screen.findByText('Load the latest, keep my edits'));
    expect(await screen.findByText(/saving replaces their version: Bio\./)).toBeTruthy();
    expect(screen.getByLabelText('Bio').props.value).toBe('Lefty');
    expect(screen.getByLabelText('Weight (lb)').props.value).toBe('185');
    expect(screen.queryByText(/This changed since you opened it/)).toBeNull();

    fireEvent.press(screen.getByText('Save profile'));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(mockClient.patch).toHaveBeenLastCalledWith(
      '/players/u1/profile',
      expect.objectContaining({ bio: 'Lefty', weightLbs: 185, expectedUpdatedAt: 'v2' }),
    );
  });

  it('should keep the draft when the latest can’t be loaded', async () => {
    mockClient.patch.mockRejectedValueOnce(new ApiError('conflict', 'changed'));
    renderWithQuery(<EditProfileScreen />);
    fireEvent.changeText(await screen.findByLabelText('Bio'), 'Lefty');
    mockClient.get.mockRejectedValue(new ApiError('offline', 'offline'));
    fireEvent.press(screen.getByText('Save profile'));
    fireEvent.press(await screen.findByText('Load the latest, keep my edits'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Couldn't load the latest profile", expect.any(String)));
    expect(screen.getByLabelText('Bio').props.value).toBe('Lefty');
  });

  it('should lock the fields while saving, so nothing typed meanwhile is lost', async () => {
    mockClient.patch.mockReturnValue(new Promise(() => undefined));
    renderWithQuery(<EditProfileScreen />);
    fireEvent.changeText(await screen.findByLabelText('Bio'), 'Lefty');
    fireEvent.press(screen.getByText('Save profile'));
    await waitFor(() => expect(screen.getByLabelText('Bio').props.editable).toBe(false));
  });

  it('should show a bad number or the server’s refusal and stay', async () => {
    mockClient.patch.mockRejectedValue(new ApiError('conflict', 'That handle is already taken.'));
    renderWithQuery(<EditProfileScreen />);
    fireEvent.changeText(await screen.findByLabelText('SAT'), '1700');
    fireEvent.press(screen.getByText('Save profile'));
    expect(screen.getByText('SAT scores run 400–1600.')).toBeTruthy();
    expect(mockClient.patch).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('SAT'), '1200');
    fireEvent.press(screen.getByText('Save profile'));
    expect(await screen.findByText('That handle is already taken.')).toBeTruthy();
    expect(screen.queryByText('Load the latest, keep my edits')).toBeNull();
    expect(mockBack).not.toHaveBeenCalled();
  });
});
