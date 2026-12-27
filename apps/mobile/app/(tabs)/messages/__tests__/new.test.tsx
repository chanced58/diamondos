import { act, fireEvent, screen } from '@testing-library/react-native';
import { renderWithQuery } from '../../../../src/__tests__/render-with-query';

jest.mock('expo-router', () => ({
  __esModule: true,
  router: { replace: jest.fn() },
  Stack: { Screen: () => null },
}));
const mockUseCan = jest.fn((_capability: string) => false);
jest.mock('../../../../src/providers/RoleProvider', () => ({
  useRole: () => ({ activeTeam: { teamId: '11111111-1111-4111-8111-111111111111' } }),
  useCan: (capability: string) => mockUseCan(capability),
}));
jest.mock('../../../../src/providers/SyncProvider', () => ({ useSyncContext: () => ({ triggerSync: jest.fn() }) }));
const mockCreate = jest.fn();
const PEOPLE = [
  { userId: 'ad', firstName: 'Ada', lastName: 'Dean', role: 'athletic_director' },
  { userId: 'kid', firstName: 'Alex', lastName: 'Kim', role: 'player' },
];
let mockPeople = PEOPLE;
jest.mock('../../../../src/features/messaging/messaging-api', () => ({
  createChannel: (...args: unknown[]) => mockCreate(...args),
  useChannelCandidates: () => ({ data: { people: mockPeople } }),
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const NewChannelScreen = require('../new').default;

const allow = (...capabilities: string[]) => mockUseCan.mockImplementation((c: string) => capabilities.includes(c));

beforeEach(() => {
  jest.clearAllMocks();
  mockPeople = PEOPLE;
});

describe('NewChannelScreen', () => {
  it('should create a topic channel when announcements are not on the plan', async () => {
    allow('team.coach', 'topic_channels');
    mockCreate.mockResolvedValue({ channelId: 'c1' });
    renderWithQuery(<NewChannelScreen />);

    expect(screen.queryByText('Announcement')).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Channel name'), 'Pitchers');
    await act(async () => {
      fireEvent.press(screen.getByText('Create channel'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mockCreate).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ channelType: 'topic', name: 'Pitchers' }));
  });

  it('should create an announcement channel when topics are not on the plan', async () => {
    allow('team.coach', 'announcement_channels');
    mockCreate.mockResolvedValue({ channelId: 'c1' });
    renderWithQuery(<NewChannelScreen />);

    expect(screen.getByText('Coaches post; everyone else in it reads.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Channel name'), 'News');
    await act(async () => {
      fireEvent.press(screen.getByText('Create channel'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mockCreate).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ channelType: 'announcement' }));
  });

  it('should create a channel for the people picked', async () => {
    allow('team.coach', 'topic_channels');
    mockCreate.mockResolvedValue({ channelId: 'c1' });
    renderWithQuery(<NewChannelScreen />);
    expect(screen.queryByLabelText('Alex Kim, Player')).toBeNull();

    fireEvent.press(screen.getByText('Chosen people'));
    expect(screen.queryByLabelText(/Ada Dean/)).toBeNull();
    expect(screen.getByText('Head coaches and athletic directors are always included.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Alex Kim, Player'));
    fireEvent.changeText(screen.getByLabelText('Channel name'), 'Pitchers');
    await act(async () => {
      fireEvent.press(screen.getByText('Create channel'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mockCreate).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ membership: 'chosen', memberIds: ['kid'] }));
  });

  it('should leave out someone picked who is no longer on the list, as after a team switch', async () => {
    allow('team.coach', 'topic_channels');
    mockCreate.mockResolvedValue({ channelId: 'c1' });
    renderWithQuery(<NewChannelScreen />);
    fireEvent.press(screen.getByText('Chosen people'));
    fireEvent.press(screen.getByLabelText('Alex Kim, Player'));
    mockPeople = [];
    fireEvent.changeText(screen.getByLabelText('Channel name'), 'Pitchers');
    await act(async () => {
      fireEvent.press(screen.getByText('Create channel'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mockCreate).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ memberIds: [] }));
  });

  it('should offer nothing to create on a plan with neither', () => {
    allow('team.coach');
    renderWithQuery(<NewChannelScreen />);
    expect(screen.getByText("This team's plan doesn't include new channels.")).toBeTruthy();
    expect(screen.queryByText('Create channel')).toBeNull();
  });
});
