import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const mockPush = jest.fn();
let mockListener: ((resp: unknown) => void) | null = null;
const mockGetLastResponse = jest.fn();
const mockDeleteEq = jest.fn();
const mockCalls: string[] = [];
const mockRequestPermissions = jest.fn();
type ForegroundHandler = { handleNotification: (notification: unknown) => Promise<unknown> };
let mockForegroundHandler: ForegroundHandler | null = null;

jest.mock('expo-notifications', () => ({
  setNotificationHandler: (handler: ForegroundHandler) => {
    mockForegroundHandler = handler;
  },
  addNotificationResponseReceivedListener: (listener: (resp: unknown) => void) => {
    mockListener = listener;
    return { remove: jest.fn() };
  },
  getLastNotificationResponseAsync: () => mockGetLastResponse(),
  getPermissionsAsync: async () => ({ status: 'undetermined' }),
  requestPermissionsAsync: () => {
    mockCalls.push('permission');
    return mockRequestPermissions();
  },
  setNotificationChannelAsync: async (id: string) => {
    mockCalls.push(`channel:${id}`);
  },
  AndroidImportance: { MAX: 5 },
}));
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock('expo-constants', () => ({}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock('../supabase', () => ({
  getSupabaseClient: () => ({
    from: () => ({ delete: () => ({ eq: (column: string, value: string) => mockDeleteEq(column, value) }) }),
  }),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { setOpenChannel } = require('../../features/messaging/open-channel');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { notificationHref, registerForPushNotifications, setupNotificationDeepLinks, unregisterPushToken } = require('../notifications');

const notification = (data: Record<string, string>) => ({ request: { content: { data } } });

describe('foreground notification handler', () => {
  afterEach(() => setOpenChannel(null));

  it('should stay quiet about the conversation on screen', async () => {
    setOpenChannel('c1');
    await expect(
      mockForegroundHandler!.handleNotification(notification({ kind: 'message', channelId: 'c1' })),
    ).resolves.toMatchObject({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false });
    await expect(
      mockForegroundHandler!.handleNotification(notification({ kind: 'message', channelId: 'c2' })),
    ).resolves.toMatchObject({ shouldShowBanner: true, shouldPlaySound: true });
  });

  it('should show a foreground notification as a banner and in the list, with sound and no badge', async () => {
    await expect(mockForegroundHandler!.handleNotification(notification({ kind: 'game', gameId: 'g1' }))).resolves.toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    });
  });
});

function response(id: string, data: Record<string, string>) {
  return {
    actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
    notification: { request: { identifier: id, content: { data } } },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  jest.clearAllMocks();
  mockGetLastResponse.mockResolvedValue(null);
});

describe('notificationHref', () => {
  it('should route each kind to its screen', () => {
    expect(notificationHref({ kind: 'game', gameId: 'g1' })).toEqual({
      pathname: '/(tabs)/schedule/games/[gameId]/score',
      params: { gameId: 'g1' },
    });
    expect(notificationHref({ kind: 'message', channelId: 'c1' })).toEqual({
      pathname: '/(tabs)/messages/[channelId]',
      params: { channelId: 'c1' },
    });
    expect(notificationHref({ kind: 'pre_practice', practiceId: 'p1' })).toEqual({
      pathname: '/(tabs)/more/practices/[practiceId]/card',
      params: { practiceId: 'p1' },
    });
  });

  it('should open nothing for an unknown kind or a missing id', () => {
    expect(notificationHref({ kind: 'game' })).toBeNull();
    expect(notificationHref({ type: 'pitch_count_alert', gameId: 'g1' } as never)).toBeNull();
    expect(notificationHref(undefined)).toBeNull();
  });
});

describe('setupNotificationDeepLinks', () => {
  it('should route the tap that launched the app from cold', async () => {
    mockGetLastResponse.mockResolvedValue(response('launch', { kind: 'game', gameId: 'g1' }));

    setupNotificationDeepLinks();
    await flush();

    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(tabs)/schedule/games/[gameId]/score', params: { gameId: 'g1' } }, { withAnchor: true });
  });

  it('should route a tap while running, and never open the same response twice', async () => {
    const launch = response('warm-launch', { kind: 'message', channelId: 'c1' });
    mockGetLastResponse.mockResolvedValue(launch);

    setupNotificationDeepLinks();
    await flush();
    mockListener!(launch);
    mockListener!(response('later', { kind: 'pre_practice', practiceId: 'p1' }));

    expect(mockPush).toHaveBeenCalledTimes(2);
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/(tabs)/more/practices/[practiceId]/card',
      params: { practiceId: 'p1' },
    }, { withAnchor: true });
  });
});

describe('registerForPushNotifications', () => {
  const originalOS = Platform.OS;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    mockCalls.length = 0;
    mockRequestPermissions.mockResolvedValue({ status: 'denied' });
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    Platform.OS = originalOS;
    warn.mockRestore();
  });

  it('should create the Android channel before asking for permission', async () => {
    Platform.OS = 'android';

    await registerForPushNotifications();

    expect(mockCalls).toEqual(['channel:default', 'permission']);
  });

  it('should ask for permission without a channel on iOS', async () => {
    Platform.OS = 'ios';

    await registerForPushNotifications();

    expect(mockCalls).toEqual(['permission']);
  });
});

describe('unregisterPushToken', () => {
  it('should delete the stored token and forget it', async () => {
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('ExponentPushToken[abc]');
    mockDeleteEq.mockResolvedValue({ error: null });

    await unregisterPushToken();

    expect(mockDeleteEq).toHaveBeenCalledWith('token', 'ExponentPushToken[abc]');
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('diamondos.pushToken');
  });

  it('should do nothing without a stored token', async () => {
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);

    await unregisterPushToken();

    expect(mockDeleteEq).not.toHaveBeenCalled();
  });

  it('should keep the token for a retry and not throw when the delete fails', async () => {
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('ExponentPushToken[abc]');
    mockDeleteEq.mockResolvedValue({ error: { message: 'offline' } });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(unregisterPushToken()).resolves.toBeUndefined();

    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
