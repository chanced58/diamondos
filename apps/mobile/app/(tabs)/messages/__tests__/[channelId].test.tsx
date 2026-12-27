import { Alert } from 'react-native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderWithQuery } from '../../../../src/__tests__/render-with-query';
import type { Message } from '../../../../src/db/models/Message';
import type { Channel } from '../../../../src/db/models/Channel';
import { Feature } from '@baseball/shared';
import { ApiError } from '../../../../src/lib/api-client';

/**
 * Covers W9 — empty message channel renders blank void (w9-brief.md)
 *
 * M4: Opening a channel with no messages shows an entirely blank message area.
 * The FlatList at lines 84-85 has no ListEmptyComponent.
 *
 * Required change: Add ListEmptyComponent with "No messages yet." text matching
 * the app's established "No … yet." convention, styled per schedule.tsx:148.
 *
 * Critical check:
 * - FlatList is inverted — empty component must be transformed to counter flip
 *
 * Loading state note: A loading state exists in the withObservables HOC wrapper
 * (via isFetching and shouldComponentUpdate), which prevents MessageThread from
 * rendering until data has emitted. This test file mocks withObservables, which
 * is a reasonable isolation choice but structurally cannot exercise the real
 * loading gate — that is covered by integration tests of the HOC itself.
 */

const mockUser = {
  id: 'test-user-id',
  email: 'test@example.com',
};

const mockChannel = {
  id: 'local-channel-1',
  remoteId: 'channel-123',
  teamId: 'team-1',
  channelType: 'topic',
  name: 'General',
  canPost: true,
} as unknown as Channel;

const mockMessage = {
  id: 'msg-1',
  remoteId: 'msg-remote-1',
  channelId: 'local-channel-1',
  channelRemoteId: 'channel-123',
  senderId: 'other-user-id',
  senderName: 'Alice',
  body: 'Hello world',
  createdAt: Date.now(),
  parentId: undefined,
  isPinned: false,
  syncedAt: undefined,
} as unknown as Message;

const mockBack = jest.fn();
const mockPush = jest.fn();
let mockInsertError: { code: string; message: string } | null = null;
jest.mock('expo-router', () => ({
  __esModule: true,
  router: { back: () => mockBack(), push: (to: unknown) => mockPush(to) },
  // Render the header's right button so tests can press it.
  Stack: { Screen: ({ options }: { options?: { headerRight?: () => import('react').JSX.Element } }) => options?.headerRight?.() ?? null },
  useLocalSearchParams: () => ({ channelId: 'channel-123' }),
}));

const mockUseChannelDetail = jest.fn();
const mockDeleteMessage = jest.fn();
const mockDeleteChannel = jest.fn();
jest.mock('../../../../src/features/messaging/messaging-api', () => ({
  useChannelDetail: (id: string) => mockUseChannelDetail(id),
  deleteMessage: (id: string) => mockDeleteMessage(id),
  deleteChannel: (id: string) => mockDeleteChannel(id),
}));
const mockRemoveChannelLocally = jest.fn().mockResolvedValue(undefined);
jest.mock('../../../../src/features/messaging/local-channel', () => ({
  removeChannelLocally: (id: string) => mockRemoveChannelLocally(id),
}));
const mockRequestSync = jest.fn();
jest.mock('../../../../src/features/messaging/use-channel-realtime', () => ({
  useChannelRealtime: () => ({ requestSync: mockRequestSync }),
}));

const mockUseChannelOpen = jest.fn();
jest.mock('../../../../src/features/messaging/use-unread', () => ({
  useChannelOpen: (...args: unknown[]) => mockUseChannelOpen(...args),
}));

let mockMemberships: { teamId: string; tier: string | null; features: string[] }[] = [];
jest.mock('../../../../src/providers/RoleProvider', () => ({
  useRole: () => ({ memberships: mockMemberships }),
}));

jest.mock('expo-crypto', () => ({
  randomUUID: () => 'uuid-1234',
}));

jest.mock('../../../../src/providers/AuthProvider', () => ({
  useAuth: () => ({
    user: mockUser,
  }),
}));

jest.mock('../../../../src/lib/supabase', () => ({
  getSupabaseClient: () => ({
    from: () => ({
      insert: async () => ({ error: mockInsertError }),
    }),
  }),
}));

jest.mock('../../../../src/db', () => ({
  database: {
    write: jest.fn().mockResolvedValue(undefined),
    get: jest.fn(() => ({
      create: jest.fn().mockResolvedValue(undefined),
      query: jest.fn(() => ({
        observe: jest.fn(() => ({
          pipe: jest.fn((_fn) => ({
            subscribe: jest.fn(),
          })),
        })),
      })),
    })),
  },
}));

// We need to track whether the observables are emitting messages
let mockMessages: Message[] = [];
let mockChannelData: Channel | undefined = mockChannel;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
jest.mock('@nozbe/with-observables', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (_observableKeys: string[], _observableProducer: (props: any) => any) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (Component: React.ComponentType<any>) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (_props: any) => {
        // Provide mock observables so EnhancedMessageThread passes props to MessageThread
        // Use the current mockMessages and mockChannelData values
        const observables = {
          messages: mockMessages,
          channel: mockChannelData,
        };
        return <Component {..._props} {...observables} />;
      };
    };
});

// Require must come after jest.mock() calls to ensure mocks are set up before the module loads
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ChannelScreen = require('../[channelId]').default;

function renderScreen() {
  return renderWithQuery(<ChannelScreen />);
}

describe('MessageThread — ListEmptyComponent (W9)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMessages = [];
    mockChannelData = mockChannel;
    mockUseChannelDetail.mockReturnValue({ data: undefined });
  });

  it('should render "No messages yet." when channel is empty', async () => {
    mockMessages = [];
    renderScreen();

    await waitFor(
      () => {
        expect(screen.queryByText('No messages yet.')).toBeTruthy();
      },
      { timeout: 1000 },
    );
  });

  it('should not render "No messages yet." when channel has messages', async () => {
    mockMessages = [mockMessage];
    renderScreen();

    // The message should be rendered
    await waitFor(() => {
      expect(screen.queryByText('Hello world')).toBeTruthy();
    });

    // Empty state should not appear
    expect(screen.queryByText('No messages yet.')).toBeFalsy();
  });
});

describe('MessageThread — managing messages', () => {
  const sent = { ...mockMessage, syncedAt: Date.now() } as unknown as Message;
  const detail = (isCoach: boolean, channelType = 'topic') => ({
    data: {
      channel: { id: 'channel-123', teamId: 'team-1', channelType, displayName: 'Pitchers', description: null },
      canPost: true,
      isCoach,
      canDeleteChannel: isCoach && channelType !== 'direct',
      memberRoles: { 'other-user-id': 'head_coach' },
    },
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockChannelData = mockChannel;
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find((b) => b.style === 'destructive')?.onPress?.();
    });
  });

  it("should show the sender's role badge", () => {
    mockMessages = [sent];
    mockUseChannelDetail.mockReturnValue(detail(false));
    renderScreen();
    expect(screen.getByText('Coach')).toBeTruthy();
  });

  it("should let a coach delete someone else's message, then sync", async () => {
    mockMessages = [sent];
    mockUseChannelDetail.mockReturnValue(detail(true));
    mockDeleteMessage.mockResolvedValue({ messageId: 'msg-remote-1' });
    renderScreen();

    await act(async () => {
      fireEvent(screen.getByText('Hello world'), 'longPress');
    });
    await waitFor(() => expect(mockDeleteMessage).toHaveBeenCalledWith('msg-remote-1'));
    expect(mockRequestSync).toHaveBeenCalled();
  });

  it("should not delete someone else's message for a player, or one still queued offline", () => {
    mockMessages = [sent];
    mockUseChannelDetail.mockReturnValue(detail(false));
    const { unmount } = renderScreen();
    fireEvent(screen.getByText('Hello world'), 'longPress');
    expect(mockDeleteMessage).not.toHaveBeenCalled();
    unmount();

    mockMessages = [{ ...mockMessage, senderId: 'test-user-id' } as unknown as Message];
    mockUseChannelDetail.mockReturnValue(detail(true));
    renderScreen();
    fireEvent(screen.getByText('Hello world'), 'longPress');
    expect(mockDeleteMessage).not.toHaveBeenCalled();
  });

  it('should let a coach delete a topic channel, but not a DM', async () => {
    mockMessages = [];
    mockUseChannelDetail.mockReturnValue(detail(true));
    mockDeleteChannel.mockResolvedValue({ channelId: 'channel-123' });
    const { unmount } = renderScreen();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Delete channel'));
    });
    await waitFor(() => expect(mockDeleteChannel).toHaveBeenCalledWith('channel-123'));
    // Off this device at once, not at the next deletion check.
    await waitFor(() => expect(mockRemoveChannelLocally).toHaveBeenCalledWith('channel-123'));
    expect(mockBack).toHaveBeenCalled();
    unmount();

    mockUseChannelDetail.mockReturnValue(detail(true, 'direct'));
    renderScreen();
    expect(screen.queryByLabelText('Delete channel')).toBeNull();
  });

  it('should send one delete however often a coach taps while it is in flight', async () => {
    mockMessages = [sent];
    mockUseChannelDetail.mockReturnValue(detail(true));
    mockDeleteMessage.mockReturnValue(new Promise(() => {}));
    mockDeleteChannel.mockReturnValue(new Promise(() => {}));
    renderScreen();
    // react-query publishes isPending on a setTimeout(0) tick.
    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    fireEvent(screen.getByText('Hello world'), 'longPress');
    await settle();
    fireEvent(screen.getByText('Hello world'), 'longPress');
    expect(mockDeleteMessage).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByLabelText('Delete channel'));
    await settle();
    fireEvent.press(screen.getByLabelText('Delete channel'));
    expect(mockDeleteChannel).toHaveBeenCalledTimes(1);
  });
});

describe('MessageThread — channels the user may not open', () => {
  const sent = { ...mockMessage, syncedAt: Date.now() } as unknown as Message;
  const announcement = { ...mockChannel, channelType: 'announcement', name: 'Announcements' } as unknown as Channel;
  const starterPlan = {
    teamId: 'team-1',
    tier: 'starter',
    features: [Feature.ANNOUNCEMENT_CHANNELS, Feature.TOPIC_CHANNELS, Feature.DIRECT_MESSAGES],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockMessages = [sent];
    mockChannelData = mockChannel;
    mockMemberships = [starterPlan];
  });

  it.each(['not_found', 'forbidden'] as const)(
    'should hide a cached channel and its composer when the server answers %s',
    (kind) => {
      mockChannelData = announcement;
      mockUseChannelDetail.mockReturnValue({ data: undefined, error: new ApiError(kind, 'No') });
      renderScreen();
      expect(screen.getByText('Channel unavailable')).toBeTruthy();
      expect(screen.queryByText('Hello world')).toBeNull();
      expect(screen.queryByLabelText('Send message')).toBeNull();
      expect(screen.queryByLabelText('Delete channel')).toBeNull();
    },
  );

  it.each([
    ['announcement', 'announcement', Feature.ANNOUNCEMENT_CHANNELS],
    ['topic', 'topic', Feature.TOPIC_CHANNELS],
    ['direct', 'direct', Feature.DIRECT_MESSAGES],
  ] as const)('should hide a %s channel the team plan known on the device excludes', (_label, channelType, feature) => {
    mockChannelData = { ...mockChannel, channelType } as unknown as Channel;
    mockMemberships = [{ ...starterPlan, features: starterPlan.features.filter((f) => f !== feature) }];
    mockUseChannelDetail.mockReturnValue({ data: undefined, error: new ApiError('offline', 'Offline') });
    renderScreen();
    expect(screen.getByText('Channel unavailable')).toBeTruthy();
    expect(screen.queryByLabelText('Send message')).toBeNull();
  });

  it.each(['offline', 'timeout'] as const)(
    'should keep an entitled channel readable and postable when the detail fetch fails %s',
    (kind) => {
      mockUseChannelDetail.mockReturnValue({ data: undefined, error: new ApiError(kind, 'Unreachable') });
      renderScreen();
      expect(screen.queryByText('Channel unavailable')).toBeNull();
      expect(screen.getByText('Hello world')).toBeTruthy();
      expect(screen.getByLabelText('Send message')).toBeTruthy();
    },
  );

  it('should keep the channel open while the team plan is unknown on the device', () => {
    mockMemberships = [{ teamId: 'team-1', tier: null, features: [] }];
    mockUseChannelDetail.mockReturnValue({ data: undefined, error: new ApiError('offline', 'Offline') });
    renderScreen();
    expect(screen.queryByText('Channel unavailable')).toBeNull();
    expect(screen.getByLabelText('Send message')).toBeTruthy();
  });

  it("should trust the server's answer over an older plan on the device", () => {
    mockMemberships = [{ ...starterPlan, features: [] }];
    mockUseChannelDetail.mockReturnValue({
      data: {
        channel: { id: 'channel-123', teamId: 'team-1', channelType: 'topic', displayName: 'Pitchers', description: null },
        canPost: true,
        isCoach: false,
        canDeleteChannel: false,
        memberRoles: {},
      },
    });
    renderScreen();
    expect(screen.queryByText('Channel unavailable')).toBeNull();
    expect(screen.getByLabelText('Send message')).toBeTruthy();
  });
});

describe('MessageThread — members', () => {
  const answer = (extra: object) => mockUseChannelDetail.mockReturnValue({
    data: {
      channel: { id: 'channel-123', teamId: 'team-1', channelType: 'topic', displayName: 'Pitchers', description: null },
      canPost: true, isCoach: true, canDeleteChannel: true, memberRoles: {}, ...extra,
    },
    refetch: jest.fn(),
  });
  beforeEach(() => {
    jest.clearAllMocks();
    mockMemberships = [];
    mockMessages = [];
    mockChannelData = mockChannel;
  });

  it('should open the member list for someone who manages the channel', () => {
    answer({ canManageMembers: true });
    renderScreen();
    expect(screen.queryByLabelText('Delete channel')).toBeNull();
    fireEvent.press(screen.getByLabelText('Members'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(tabs)/messages/manage/[channelId]/members', params: { channelId: 'channel-123' } });
  });

  it('should keep Delete with a web that has no member list', () => {
    answer({});
    renderScreen();
    expect(screen.queryByLabelText('Members')).toBeNull();
    expect(screen.getByLabelText('Delete channel')).toBeTruthy();
  });

  it("should follow the server's answer on posting over the phone's older copy", () => {
    answer({ canPost: false });
    renderScreen();
    expect(screen.getByText('Read-only channel')).toBeTruthy();
    expect(screen.queryByLabelText('Send message')).toBeNull();
  });

  it('should say a refused message was not sent, not that it will send later', async () => {
    mockInsertError = { code: '42501', message: 'new row violates row-level security policy' };
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    answer({ canPost: true });
    renderScreen();
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Hello');
    fireEvent.press(screen.getByLabelText('Send message'));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('Message not sent', "You can't post in this channel any more."));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(screen.getByDisplayValue('Hello')).toBeTruthy();
    mockInsertError = null;
  });

  it('should offer neither to a player', () => {
    answer({ isCoach: false, canDeleteChannel: false, canManageMembers: false });
    renderScreen();
    expect(screen.queryByLabelText('Members')).toBeNull();
    expect(screen.queryByLabelText('Delete channel')).toBeNull();
  });
});

describe('MessageThread — reading', () => {
  it('reads up to the newest message that is on the server', () => {
    mockUseChannelDetail.mockReturnValue({ data: undefined, error: null });
    mockChannelData = mockChannel;
    mockMessages = [
      { ...mockMessage, id: 'q', remoteId: 'queued', syncedAt: undefined },
      { ...mockMessage, id: 'n', remoteId: 'newest', syncedAt: 1 },
      { ...mockMessage, id: 'o', remoteId: 'older', syncedAt: 1 },
    ] as unknown as Message[];

    renderScreen();

    expect(mockUseChannelOpen).toHaveBeenCalledWith('channel-123', 'newest');
  });
});
