import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderWithQuery } from '../../../__tests__/render-with-query';
import { GoalsScreen } from '../GoalsScreen';

jest.mock('../../../lib/supabase', () => ({ getSupabaseClient: jest.fn() }));
jest.mock('expo-router', () => ({ useNavigation: () => ({ addListener: () => () => {} }) }));

const mockGet = jest.fn();
jest.mock('../../../lib/api-client', () => ({
  apiClient: { get: (...args: unknown[]) => mockGet(...args) },
  describeApiError: () => 'error',
}));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const note = (n: number) => ({
  id: id(n), section: 'shared', body: `Note ${n}`, authorName: 'Kim', authorRole: 'head_coach',
  seasonGoalId: null, personalGoalId: null, createdAt: '2027-03-01T15:00:00.000Z',
  updatedAt: '2027-03-01T15:00:00.000Z', canEdit: false, canDelete: false,
});
const notesCalls = () => mockGet.mock.calls.filter(([path]) => String(path).includes('/notes?'));

beforeEach(() => {
  mockGet.mockReset();
  mockGet.mockImplementation(async (path: string) => {
    if (path.includes('/development')) {
      return {
        player: { id: id(1), firstName: 'Sam', lastName: 'Lee', userId: id(2) },
        seasons: [], seasonId: null, seasonGoals: [],
        personalGoals: { state: 'shown', goals: [], canAdd: false, canHide: false, hidden: false },
        sharedNotes: { notes: [note(10)], nextCursor: 'c1' },
        can: { addSeasonGoal: false, addSharedNote: false, isCoach: false },
      };
    }
    if (path.includes('cursor=c1')) return { notes: [note(11)], nextCursor: 'c2' };
    return { notes: [note(12)], nextCursor: null };
  });
});

describe('older notes paging', () => {
  it('should fetch no older page until asked, then one page per tap', async () => {
    renderWithQuery(<GoalsScreen teamId="t1" playerId={id(1)} />);
    fireEvent.press(await screen.findByRole('tab', { name: 'Player section' }));
    await screen.findByText('Note 10');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(notesCalls()).toHaveLength(0);

    fireEvent.press(screen.getByText('Load older notes'));
    await screen.findByText('Note 11');
    expect(notesCalls()).toHaveLength(1);
    expect(screen.queryByText('Note 12')).toBeNull();

    fireEvent.press(screen.getByText('Load older notes'));
    await screen.findByText('Note 12');
    expect(notesCalls()).toHaveLength(2);
    await waitFor(() => expect(screen.queryByText('Load older notes')).toBeNull());
  });
});
