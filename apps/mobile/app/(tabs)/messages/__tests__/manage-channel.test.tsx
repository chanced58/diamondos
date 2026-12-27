import { Alert, type AlertButton } from 'react-native';
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ChannelMembersResponse } from '@baseball/shared';
import { renderWithQuery } from '../../../../src/__tests__/render-with-query';
import { ApiError } from '../../../../src/lib/api-client';

const mockRouter = { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({
  __esModule: true,
  get router() { return mockRouter; },
  Stack: { Screen: ({ options }: { options?: { headerRight?: () => import('react').JSX.Element } }) => options?.headerRight?.() ?? null },
  useLocalSearchParams: () => ({ channelId: 'c1' }),
}));
const mockSync = jest.fn();
jest.mock('../../../../src/providers/SyncProvider', () => ({ useSyncContext: () => ({ triggerSync: mockSync }) }));
const mockRemoveLocally = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock('../../../../src/features/messaging/local-channel', () => ({ removeChannelLocally: (...args: unknown[]) => mockRemoveLocally(...args) }));
const mockMembers = jest.fn();
const mockApi = { add: jest.fn(), remove: jest.fn(), update: jest.fn(), delete: jest.fn() };
jest.mock('../../../../src/features/messaging/messaging-api', () => ({
  channelDetailQueryKey: (id: string) => ['channels', id],
  useChannelMembers: () => mockMembers(),
  addChannelMembers: (...args: unknown[]) => mockApi.add(...args),
  removeChannelMember: (...args: unknown[]) => mockApi.remove(...args),
  updateChannel: (...args: unknown[]) => mockApi.update(...args),
  deleteChannel: (...args: unknown[]) => mockApi.delete(...args),
}));

/* eslint-disable @typescript-eslint/no-var-requires */
const MembersScreen = require('../manage/[channelId]/members').default;
const AddScreen = require('../manage/[channelId]/add').default;
const EditScreen = require('../manage/[channelId]/edit').default;
/* eslint-enable @typescript-eslint/no-var-requires */

const data: ChannelMembersResponse = {
  channelId: 'c1', teamId: 't1', channelType: 'topic', name: 'Pitchers', description: 'Arms', membership: 'chosen',
  members: [
    { userId: 'hc', firstName: 'Dana', lastName: 'Reyes', role: 'head_coach', isPlatformAdmin: false, canRemove: false },
    { userId: 'kid', firstName: 'Alex', lastName: 'Kim', role: 'player', isPlatformAdmin: false, canRemove: true },
  ],
  candidates: [
    { userId: 'a', firstName: 'Jo', lastName: 'Abel', role: 'parent' },
    { userId: 'b', firstName: 'Bo', lastName: 'Bell', role: 'player' },
  ],
};
let alert: jest.SpyInstance;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
/** Presses a button of the alert on screen. */
async function answer(label: string) {
  const buttons = alert.mock.calls.at(-1)?.[2] as AlertButton[];
  await act(async () => { buttons.find((button) => button.text === label)?.onPress?.(); });
  await settle();
}

beforeEach(() => {
  jest.clearAllMocks();
  for (const call of Object.values(mockApi)) call.mockResolvedValue({ channelId: 'c1' });
  mockMembers.mockReturnValue({ data, isPending: false, error: null, refetch: jest.fn() });
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

describe('Members', () => {
  it('should remove someone only once confirmed, and never someone always included', async () => {
    renderWithQuery(<MembersScreen />);
    expect(screen.getByText('Always included')).toBeTruthy();
    expect(screen.queryByLabelText('Remove Dana Reyes')).toBeNull();

    fireEvent.press(screen.getByLabelText('Remove Alex Kim'));
    expect(alert.mock.calls[0][1]).toBe("Remove Alex Kim from Pitchers? They won't be able to read or post here.");
    expect(mockApi.remove).not.toHaveBeenCalled();
    await answer('Remove');
    expect(mockApi.remove).toHaveBeenCalledWith('c1', 'kid');
  });

  it('should say why the list could not be opened', () => {
    mockMembers.mockReturnValue({ data: undefined, isPending: false, error: new ApiError('forbidden', 'Only coaches can manage channels.'), refetch: jest.fn() });
    renderWithQuery(<MembersScreen />);
    expect(screen.getByText('Only coaches can manage channels.')).toBeTruthy();
  });

  it('should close a list it had once the server refuses it, but not when offline', () => {
    mockMembers.mockReturnValue({ data, isPending: false, error: new ApiError('not_found', 'Channel not found.'), refetch: jest.fn() });
    renderWithQuery(<MembersScreen />);
    expect(screen.queryByText('Alex Kim')).toBeNull();
    screen.unmount();

    mockMembers.mockReturnValue({ data, isPending: false, error: new ApiError('offline', 'You are offline.'), refetch: jest.fn() });
    renderWithQuery(<MembersScreen />);
    expect(screen.getByText('Alex Kim')).toBeTruthy();
  });
});

describe('Add people', () => {
  it('should add everyone ticked and go back to the list', async () => {
    renderWithQuery(<AddScreen />);
    expect(screen.getByText("They'll be able to read this channel's earlier messages.")).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Jo Abel, Parent'));
    fireEvent.press(screen.getByLabelText('Bo Bell, Player'));
    fireEvent.press(screen.getByText('Add 2 people'));
    await settle();
    expect(mockApi.add).toHaveBeenCalledWith('c1', ['a', 'b']);
    expect(mockRouter.back).toHaveBeenCalled();
  });
});

describe('Edit channel', () => {
  it('should send only what changed', async () => {
    renderWithQuery(<EditScreen />);
    fireEvent.changeText(screen.getByLabelText('Description'), 'Bullpen');
    fireEvent.press(screen.getByText('Save'));
    await settle();
    expect(alert).not.toHaveBeenCalled();
    expect(mockApi.update).toHaveBeenCalledWith('c1', { description: 'Bullpen' });
  });

  it('should ask before opening the channel to the whole team', async () => {
    renderWithQuery(<EditScreen />);
    fireEvent.press(screen.getByText('Whole team'));
    fireEvent.press(screen.getByText('Save'));
    expect(mockApi.update).not.toHaveBeenCalled();
    await answer('Add everyone');
    expect(mockApi.update).toHaveBeenCalledWith('c1', { membership: 'everyone' });
  });

  it('should delete the channel once confirmed, off the phone too', async () => {
    renderWithQuery(<EditScreen />);
    fireEvent.press(screen.getByText('Delete channel'));
    expect(mockApi.delete).not.toHaveBeenCalled();
    await answer('Delete');
    expect(mockApi.delete).toHaveBeenCalledWith('c1');
    expect(mockRemoveLocally).toHaveBeenCalledWith('c1');
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/(tabs)/messages');
  });
});
